package public

import (
	"html"
	"regexp"
	"strings"
	"unicode"
)

// What the server does to the look of an article's text. Not one letter changes,
// and none moves: only classes and spans are added.

// measured finds a number and its unit in running text.
var measured = regexp.MustCompile(`\d[\d.,]*\s(?:[KMGT]i?B/s|[KMGT]b/s|[KMGT]iB|[KMGT]B|Gi|Mi|ms|µs|us|QP|B|W|卡|秒|毫秒|分钟|小时|次|个|台|节点|tok/s)`)

// units keeps a number and its unit on one line, everywhere but in code.
func units(body string) string {
	var out strings.Builder
	out.Grow(len(body) + len(body)/16)
	quiet := 0 // inside code, a drawing or a formula
	for body != "" {
		start := strings.IndexByte(body, '<')
		if start < 0 {
			start = len(body)
		}
		text := body[:start]
		if quiet > 0 || !strings.ContainsAny(text, "0123456789") {
			out.WriteString(text)
		} else {
			last := 0
			for _, at := range measured.FindAllStringIndex(text, -1) {
				if at[1] < len(text) && (text[at[1]] >= 'a' && text[at[1]] <= 'z' || text[at[1]] >= 'A' && text[at[1]] <= 'Z') {
					continue // the beginning of a longer word
				}
				out.WriteString(text[last:at[0]] + `<span class="nb">` + text[at[0]:at[1]] + `</span>`)
				last = at[1]
			}
			out.WriteString(text[last:])
		}
		body = body[start:]
		end := strings.IndexByte(body, '>')
		if end < 0 {
			break
		}
		tag := body[:end+1]
		out.WriteString(tag)
		body = body[end+1:]
		for _, name := range []string{"code", "svg", "title"} {
			if strings.HasPrefix(tag, "<"+name) && (tag[len(name)+1] == '>' || tag[len(name)+1] == ' ') {
				quiet++
			} else if tag == "</"+name+">" {
				quiet--
			}
		}
	}
	return out.String() + body
}

var callout = regexp.MustCompile(`<blockquote>\n<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*([^\n<]*)(?:<br ?/?>)?\n?`)
var calloutNames = map[string]string{"NOTE": "笔记", "TIP": "提示", "IMPORTANT": "重要", "WARNING": "注意", "CAUTION": "警告"}

// callouts says in words what a quotation marked [!NOTE] is.
func callouts(body string) string {
	if !strings.Contains(body, "<p>[!") {
		return body
	}
	body = callout.ReplaceAllStringFunc(body, func(at string) string {
		m := callout.FindStringSubmatch(at)
		name := strings.TrimSpace(m[2])
		if name == "" {
			name = calloutNames[m[1]]
		}
		return `<blockquote class="callout is-` + strings.ToLower(m[1]) + `"><p class="callout-t">` + name + "</p>\n<p>"
	})
	return strings.ReplaceAll(body, "</p>\n<p></p>", "</p>")
}

const (
	columnRoom = 86 // characters of code that fit the ordinary column
	longOutput = 30 // lines of output shown at once
)

var (
	dressedCode = regexp.MustCompile(`(?s)<div class="code-container([^"]*)">(<div class="code-bar">.*?</div>)<pre><code(?: class="language-([^"]*)")?>(.*?)</code></pre>`)
	drawnLines  = regexp.MustCompile(`[\x{2500}-\x{257f}]`)
)

// shape says beforehand what a block of code needs, so that it takes its place
// at once: more width, a grid for drawings made of characters, or a limit.
func shape(body string) string {
	return dressedCode.ReplaceAllStringFunc(body, func(block string) string {
		m := dressedCode.FindStringSubmatchIndex(block)
		part := func(i int) string {
			if m[2*i] < 0 {
				return ""
			}
			return block[m[2*i]:m[2*i+1]]
		}
		code := strings.TrimRight(html.UnescapeString(untagged(part(4))), "\n")
		grid, classes := drawnLines.MatchString(code), part(1)
		if grid {
			classes += " is-grid"
		}
		lines, widest := 0, 0.0
		for line := range strings.Lines(code) {
			lines++
			width := 0.0
			for _, r := range strings.TrimRight(line, "\n") {
				switch {
				case r == '\t':
					width += 4
				case unicode.Is(unicode.Han, r) || r >= 0x3000 && r <= 0x303f || r >= 0xff00 && r <= 0xffef:
					if grid {
						width += 2
					} else {
						width += 1.67
					}
				default:
					width++
				}
			}
			widest = max(widest, width)
		}
		if widest > columnRoom {
			classes += " wide"
		}
		switch part(3) {
		case "text", "json", "log", "plaintext", "console":
			if lines > longOutput {
				classes += " is-long"
			}
		}
		return block[:m[2]] + classes + block[m[3]:]
	})
}
