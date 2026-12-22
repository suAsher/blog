package public

import (
	"html"
	"regexp"
	"strings"
)

// Code on public pages is coloured here because those pages carry no scripts.
// This is a small tokenizer, not a parser: comments, strings, numbers, keywords
// and configuration keys. Unknown languages stay plain.

const maxHighlightBytes = 64 << 10

type grammar struct {
	tokens   *regexp.Regexp
	kinds    []string // class of each capture group, by group number
	keywords map[string]bool
	fold     bool // keywords ignore case
}

const (
	doubleQuoted = `"(?:\\.|[^"\\\n])*"`
	singleQuoted = `'(?:\\.|[^'\\\n])*'`
	numberToken  = `\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?`
	wordToken    = `[A-Za-z_]\w*`
	hashComment  = `(?:^|[ \t;])(?P<c>#[^\n]*)`
	slashComment = `(?P<c>//[^\n]*|(?s:/\*.*?\*/))`
)

func newGrammar(keywords string, fold bool, parts ...string) *grammar {
	g := &grammar{tokens: regexp.MustCompile(`(?m)` + strings.Join(parts, "|")), keywords: map[string]bool{}, fold: fold}
	g.kinds = g.tokens.SubexpNames()
	for _, word := range strings.Fields(keywords) {
		g.keywords[word] = true
	}
	return g
}

var grammars = func() map[string]*grammar {
	str := func(patterns ...string) string { return `(?P<s>` + strings.Join(patterns, "|") + `)` }
	num, word := `(?P<n>`+numberToken+`)`, `(?P<w>`+wordToken+`)`
	python := newGrammar("False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield", false,
		`(?P<c>#[^\n]*)`, str(`[rbfuRBFU]{0,2}(?s:""".*?"""|'''.*?''')`, `[rbfuRBFU]{0,2}(?:`+doubleQuoted+`|`+singleQuoted+`)`), num, word)
	shell := newGrammar("if then else elif fi for in do done while until case esac function return exit export local readonly source set trap", false,
		hashComment, str(`"(?s:\\.|[^"\\])*"`, `'[^']*'`), `(?P<a>\$(?:\{[^}\s]*\}|\w+))`, `(?P<w>[A-Za-z_][\w.-]*)`)
	yaml := newGrammar("true false null yes no", false,
		hashComment, `^[ \t]*(?:- +)*(?P<a>[\w./-]+|`+doubleQuoted+`|`+singleQuoted+`)[ \t]*:(?:[ \t]|$)`, str(doubleQuoted, singleQuoted), num, word)
	json := newGrammar("true false null", false, slashComment, `(?P<a>`+doubleQuoted+`)\s*:`, str(doubleQuoted), num, word)
	golang := newGrammar("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false", false,
		slashComment, str(doubleQuoted, singleQuoted, "`[^`]*`"), num, word)
	script := newGrammar("async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof interface let new null of return static super switch this throw true try type typeof undefined var void while yield", false,
		slashComment, str(doubleQuoted, singleQuoted, "`(?s:\\\\.|[^`\\\\])*`"), num, word)
	c := newGrammar("auto bool break case char class const continue default delete do double else enum extern false float for goto if inline int long namespace new nullptr private public return short signed sizeof static struct switch template this true typedef union unsigned using virtual void volatile while NULL fn let mut impl match pub use", false,
		slashComment, `(?P<k>^[ \t]*#[ \t]*\w+)`, str(doubleQuoted, singleQuoted), num, word)
	sql := newGrammar("add all alter and as asc begin between by case column commit constraint create cross database default delete desc distinct drop else end exists explain for foreign from full group having if in index inner insert into is join key left like limit lock not null offset on or order outer primary references replace right rollback select set show start table then transaction union unique update use using values view when where with", true,
		`(?P<c>--[^\n]*|(?s:/\*.*?\*/))`, str(singleQuoted, doubleQuoted), num, word)
	promql := newGrammar("and avg bottomk bool by count group group_left group_right histogram_quantile ignoring increase irate max min offset on or quantile rate resets stddev sum topk unless without", false,
		`(?P<c>#[^\n]*)`, str(doubleQuoted, singleQuoted), `(?P<n>`+numberToken+`(?:ms|[smhdwy])?)`, word)
	docker := newGrammar("", false, hashComment,
		`^[ \t]*(?P<k>(?:FROM|RUN|CMD|LABEL|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|ONBUILD|STOPSIGNAL|HEALTHCHECK|SHELL)\b)`, str(doubleQuoted, singleQuoted))
	ini := newGrammar("true false", false, `(?:^|[ \t])(?P<c>[#;][^\n]*)`, `(?P<k>^[ \t]*\[[^\]\n]+\])`,
		`^[ \t]*(?P<a>[\w.-]+)[ \t]*=`, str(doubleQuoted, singleQuoted), num, word)
	return map[string]*grammar{
		"python": python, "py": python, "python3": python,
		"bash": shell, "sh": shell, "shell": shell, "zsh": shell, "console": shell,
		"yaml": yaml, "yml": yaml, "json": json, "jsonc": json, "go": golang, "golang": golang,
		"javascript": script, "js": script, "typescript": script, "ts": script, "tsx": script, "jsx": script,
		"c": c, "cpp": c, "c++": c, "java": c, "rust": c, "sql": sql, "mysql": sql, "promql": promql,
		"dockerfile": docker, "docker": docker, "ini": ini, "toml": ini, "conf": ini, "properties": ini, "hcl": ini, "terraform": ini,
	}
}()

// highlight returns escaped HTML. The text it shows is always exactly the input.
func highlight(language, code string) string {
	g := grammars[strings.ToLower(language)]
	if g == nil || len(code) > maxHighlightBytes {
		return html.EscapeString(code)
	}
	var out strings.Builder
	last := 0
	for _, match := range g.tokens.FindAllStringSubmatchIndex(code, -1) {
		for i := 1; i < len(g.kinds); i++ {
			start, end := match[2*i], match[2*i+1]
			if start < 0 {
				continue
			}
			class := g.kinds[i]
			switch class {
			case "w":
				word := code[start:end]
				if g.fold {
					word = strings.ToLower(word)
				}
				if !g.keywords[word] {
					continue
				}
				class = "k"
			case "n":
				if partOfName(code, start-1) || partOfName(code, end) {
					continue
				}
			}
			out.WriteString(html.EscapeString(code[last:start]))
			out.WriteString(`<span class="hl-` + class + `">` + html.EscapeString(code[start:end]) + `</span>`)
			last = end
		}
	}
	out.WriteString(html.EscapeString(code[last:]))
	return out.String()
}

// partOfName keeps versions, addresses and names such as gpu-01 in one colour.
func partOfName(code string, at int) bool {
	if at < 0 || at >= len(code) {
		return false
	}
	b := code[at]
	return b == '.' || b == '-' || b == '_' || b >= '0' && b <= '9' || b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z'
}
