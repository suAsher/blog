package content

import (
	"bytes"
	"html"
	"math"
	"net/url"
	"strings"
	"unicode"

	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
)

type Preview struct {
	HTML           string    `json:"html"`
	Headings       []Heading `json:"headings"`
	ReadingMinutes int       `json:"readingMinutes"`
}

// readingMinutes counts what a reader goes through: 350 Chinese characters or
// 200 other words a minute, and 30 lines of code, which are scanned rather than
// spelled out. src/lib/content.ts applies the same rule.
func readingMinutes(source string) int {
	characters, words, lines := 0, 0, 0
	fence := ""
	for line := range strings.Lines(plainLinks(source)) {
		text := strings.TrimSpace(line)
		if mark := fenceMark(text); fence == "" && mark != "" {
			fence = mark
			continue
		} else if fence != "" && strings.HasPrefix(mark, fence) && strings.Trim(text, mark[:1]) == "" {
			fence = ""
			continue
		}
		if fence != "" {
			if text != "" {
				lines++
			}
			continue
		}
		inWord := false
		for _, r := range text {
			ideograph := unicode.In(r, unicode.Han, unicode.Hiragana, unicode.Katakana, unicode.Hangul)
			letter := !ideograph && (unicode.IsLetter(r) || unicode.IsDigit(r))
			if ideograph {
				characters++
			} else if letter && !inWord {
				words++
			}
			inWord = letter
		}
	}
	return max(1, int(math.Ceil(float64(characters)/350+float64(words)/200+float64(lines)/30)))
}

// fenceMark returns the run of backticks or tildes that opens or closes a code block.
func fenceMark(text string) string {
	for _, mark := range []string{"`", "~"} {
		if run := len(text) - len(strings.TrimLeft(text, mark)); run >= 3 {
			return text[:run]
		}
	}
	return ""
}
func safeLink(destination string) bool {
	decoded := html.UnescapeString(destination)
	if value, err := url.PathUnescape(decoded); err == nil {
		decoded = value
	}
	if strings.HasPrefix(decoded, "//") || strings.Contains(decoded, "\\") || strings.IndexFunc(decoded, func(r rune) bool { return unicode.IsControl(r) }) >= 0 {
		return false
	}
	parsed, err := url.Parse(decoded)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(parsed.Scheme)
	return scheme == "" || scheme == "https" || scheme == "http" || scheme == "mailto"
}

func renderMarkdown(source string, aliases map[string]string) (Preview, error) {
	return renderMarkdownResolved(source, aliases, nil)
}

func renderMarkdownResolved(source string, aliases map[string]string, resolve wikiResolver) (Preview, error) {
	if err := validateSource(source); err != nil {
		return Preview{}, err
	}
	renderer := knowledgeMarkdown(resolve)
	data := []byte(source)
	document := renderer.Parser().Parse(text.NewReader(data))
	resolveAnchors(document, data)
	passageBlocks(document, data, true)
	headings := []Heading{}
	_ = ast.Walk(document, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		switch current := node.(type) {
		case *ast.Image:
			destination := string(current.Destination)
			if mapped, ok := aliases[destination]; ok {
				destination = mapped
			}
			if !assetURL.MatchString(destination) && !(strings.HasPrefix(destination, "/images/") && safeLink(destination) && !strings.Contains(destination, "..")) {
				destination = ""
			}
			current.Destination = []byte(destination)
		case *ast.Link:
			if !safeLink(string(current.Destination)) {
				current.Destination = []byte("#")
			}
		case *ast.AutoLink:
			// Goldmark's renderer additionally rejects dangerous schemes by default.
		case *ast.Heading:
			if current.Level == 2 || current.Level == 3 {
				value, _ := current.AttributeString("id")
				slug := ""
				if raw, ok := value.([]byte); ok {
					slug = string(raw)
				}
				headings = append(headings, Heading{Depth: current.Level, Slug: slug, Text: string(current.Text(data))})
			}
		}
		return ast.WalkContinue, nil
	})
	var output bytes.Buffer
	if err := renderer.Renderer().Render(&output, data, document); err != nil {
		return Preview{}, bad(500, "正文暂时无法渲染，请检查 Markdown。")
	}
	return Preview{HTML: output.String(), Headings: headings, ReadingMinutes: readingMinutes(source)}, nil
}
