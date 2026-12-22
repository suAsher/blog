package content

import (
	"bytes"
	"html"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/renderer"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

// Formulas are recognized here because Markdown would otherwise consume the
// backslashes and underscores. The page receives escaped TeX as plain text and
// may typeset it; without scripts the source stays readable.
const maxInlineMathBytes = 1024

type mathNode struct {
	ast.BaseInline
	tex     string
	display bool
}

type mathBlock struct {
	ast.BaseBlock
	tex string
}

var kindMath = ast.NewNodeKind("KnowledgeMath")
var kindMathBlock = ast.NewNodeKind("KnowledgeMathBlock")

func (n *mathNode) Kind() ast.NodeKind             { return kindMath }
func (n *mathNode) Dump(source []byte, level int)  { ast.DumpHelper(n, source, level, nil, nil) }
func (n *mathBlock) Kind() ast.NodeKind            { return kindMathBlock }
func (n *mathBlock) IsRaw() bool                   { return true }
func (n *mathBlock) Dump(source []byte, level int) { ast.DumpHelper(n, source, level, nil, nil) }

type mathInlineParser struct{}

func (mathInlineParser) Trigger() []byte { return []byte{'$', '\\'} }

func (mathInlineParser) Parse(_ ast.Node, reader text.Reader, _ parser.Context) ast.Node {
	line, _ := reader.PeekLine()
	if len(line) > maxInlineMathBytes {
		line = line[:maxInlineMathBytes]
	}
	open, end, display := 0, -1, false
	switch {
	case bytes.HasPrefix(line, []byte(`\(`)):
		open, end = 2, bytes.Index(line[2:], []byte(`\)`))
	case bytes.HasPrefix(line, []byte("$$")):
		open, end, display = 2, bytes.Index(line[2:], []byte("$$")), true
	case bytes.HasPrefix(line, []byte("$")):
		open, end = 1, dollarMathEnd(line[1:], reader.PrecendingCharacter())
	}
	if end <= 0 {
		return nil
	}
	tex := strings.TrimSpace(string(line[open : open+end]))
	if tex == "" {
		return nil
	}
	reader.Advance(end + 2*open)
	return &mathNode{tex: tex, display: display}
}

// A technical note is full of prices, prompts and shell variables. A single
// dollar pair is a formula only when it hugs its content, is not part of a word
// and contains an operator, or is a single variable.
func dollarMathEnd(line []byte, before rune) int {
	if before == '$' || before == '\\' || unicode.IsLetter(before) && before < utf8.RuneSelf || unicode.IsDigit(before) {
		return -1
	}
	end := bytes.IndexByte(line, '$')
	if end <= 0 || line[end-1] == '\\' || util.IsSpace(line[0]) || util.IsSpace(line[end-1]) {
		return -1
	}
	if end+1 < len(line) {
		if next := line[end+1]; next == '$' || next == '_' || next == '{' || next == '(' || util.IsAlphaNumeric(next) {
			return -1
		}
	}
	body := line[:end]
	if len(body) == 1 && util.IsAlphaNumeric(body[0]) && (body[0] < '0' || body[0] > '9') {
		return end
	}
	if !bytes.ContainsAny(body, `\^_=+<>`) || bytes.ContainsAny(body, "`\"';") {
		return -1
	}
	return end
}

type mathBlockParser struct{}

func (mathBlockParser) Trigger() []byte { return []byte{'$', '\\'} }

func mathFence(line []byte) (open, end string) {
	switch {
	case bytes.HasPrefix(line, []byte("$$")):
		return "$$", "$$"
	case bytes.HasPrefix(line, []byte(`\[`)):
		return `\[`, `\]`
	}
	return "", ""
}

func (mathBlockParser) Open(_ ast.Node, reader text.Reader, pc parser.Context) (ast.Node, parser.State) {
	line, segment := reader.PeekLine()
	if pos := pc.BlockOffset(); pos < 0 || pc.BlockIndent() > 3 {
		return nil, parser.NoChildren
	}
	trimmed := bytes.TrimSpace(line)
	open, end := mathFence(trimmed)
	if open == "" {
		return nil, parser.NoChildren
	}
	rest := trimmed[len(open):]
	if len(rest) > 0 {
		// A formula on its own line. Anything else is ordinary paragraph text.
		if !bytes.HasSuffix(rest, []byte(end)) || bytes.Count(rest, []byte(end)) != 1 || len(bytes.TrimSpace(rest)) == len(end) {
			return nil, parser.NoChildren
		}
		reader.Advance(segment.Len() - 1)
		return &mathBlock{tex: strings.TrimSpace(string(rest[:len(rest)-len(end)]))}, parser.NoChildren
	}
	// Never let an unclosed marker swallow the rest of the document.
	if !mathCloses(reader.Source()[segment.Stop:], end) {
		return nil, parser.NoChildren
	}
	reader.Advance(segment.Len() - 1)
	node := &mathBlock{}
	pc.Set(mathBlockEnd, end)
	return node, parser.NoChildren
}

var mathBlockEnd = parser.NewContextKey()

func mathCloses(source []byte, end string) bool {
	for len(source) > 0 {
		line, rest, _ := bytes.Cut(source, []byte("\n"))
		value := bytes.TrimSpace(bytes.TrimLeft(line, " \t>"))
		if len(value) == 0 {
			return false
		}
		if bytes.HasSuffix(value, []byte(end)) {
			return true
		}
		source = rest
	}
	return false
}

func (mathBlockParser) Continue(node ast.Node, reader text.Reader, pc parser.Context) parser.State {
	block := node.(*mathBlock)
	end, open := pc.Get(mathBlockEnd).(string)
	if !open || end == "" {
		return parser.Close
	}
	line, segment := reader.PeekLine()
	value := bytes.TrimSpace(line)
	closed := bytes.HasSuffix(value, []byte(end))
	block.tex += "\n" + strings.TrimSpace(strings.TrimSuffix(string(value), end))
	reader.Advance(segment.Len() - 1)
	if closed {
		pc.Set(mathBlockEnd, "")
		block.tex = strings.TrimSpace(block.tex)
		return parser.Close
	}
	return parser.Continue | parser.NoChildren
}

func (mathBlockParser) Close(node ast.Node, _ text.Reader, pc parser.Context) {
	pc.Set(mathBlockEnd, "")
	node.(*mathBlock).tex = strings.TrimSpace(node.(*mathBlock).tex)
}
func (mathBlockParser) CanInterruptParagraph() bool { return true }
func (mathBlockParser) CanAcceptIndentedLine() bool { return false }

type mathRenderer struct{}

func (mathRenderer) RegisterFuncs(register renderer.NodeRendererFuncRegisterer) {
	register.Register(kindMath, func(w util.BufWriter, _ []byte, node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		value := node.(*mathNode)
		return ast.WalkSkipChildren, writeMath(w, value.tex, value.display)
	})
	register.Register(kindMathBlock, func(w util.BufWriter, _ []byte, node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		_, _ = w.WriteString("<p>")
		if err := writeMath(w, node.(*mathBlock).tex, true); err != nil {
			return ast.WalkStop, err
		}
		_, err := w.WriteString("</p>\n")
		return ast.WalkSkipChildren, err
	})
}

func writeMath(w util.BufWriter, tex string, display bool) error {
	class := "math"
	if display {
		class = "math math-display"
	}
	_, err := w.WriteString(`<span class="` + class + `">` + html.EscapeString(tex) + `</span>`)
	return err
}
