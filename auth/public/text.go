package public

import (
	"html"
	"html/template"
	"regexp"
	"strings"
)

var (
	quantity = regexp.MustCompile(`\d[\d.,]*\s(?:[KMGT]i?B/s|[KMGT]b/s|[KMGT]iB|[KMGT]B|ms|µs|QP|W|卡|秒|毫秒|分钟|个|台|tok/s|篇|项)`)
	breaks   = regexp.MustCompile(`[^，：；？]*[，：；？]?`)
)

// together keeps a number and its unit on one line.
func together(text string) template.HTML {
	text = html.EscapeString(text)
	var out strings.Builder
	last := 0
	for _, at := range quantity.FindAllStringIndex(text, -1) {
		if at[1] < len(text) && (text[at[1]] >= 'a' && text[at[1]] <= 'z' || text[at[1]] >= 'A' && text[at[1]] <= 'Z') {
			continue // the beginning of a longer word
		}
		out.WriteString(text[last:at[0]] + `<span class="nb">` + text[at[0]:at[1]] + `</span>`)
		last = at[1]
	}
	return template.HTML(out.String() + text[last:])
}

// headline sets a title in phrases that break as a whole where they can. A
// series name before "｜" stands apart; the sign stays for copying and for
// screen readers, so the two never run together.
func headline(title string) template.HTML {
	out := ""
	if series, rest, ok := strings.Cut(title, "｜"); ok && series != "" {
		out, title = `<span class="kick">`+html.EscapeString(series)+`</span><span class="vh">｜</span>`, rest
	}
	for _, phrase := range breaks.FindAllString(title, -1) {
		if phrase != "" {
			out += `<span class="ph">` + string(together(phrase)) + `</span>`
		}
	}
	return template.HTML(out)
}
