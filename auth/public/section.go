package public

import (
	"fmt"
	"html"
	"html/template"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"

	"asher.space/auth/content"
)

// The section of an article is a drawing of its whole length: text, code, tables
// and pictures where they stand, a line for every heading, and a way to each.
type section struct {
	Drawing              template.HTML
	Code, Tables, Images int
}

type block struct {
	kind   string // text, code, table, figure, heading or gap
	height int    // roughly, on a wide window
}

const sectionWidth = 1280.0

// section draws an article's rendered text. It stays empty when the headings of
// the text and of the contents differ, for then its links would mislead.
func sectionOf(body string, headings []content.Heading) section {
	var titles []content.Heading
	for _, h := range headings {
		if h.Depth == 2 {
			titles = append(titles, h)
		}
	}
	blocks, all, found := measure(body), 0, 0
	for _, b := range blocks {
		all += b.height
		if b.kind == "heading" {
			found++
		}
	}
	if found == 0 || found != len(titles) {
		return section{}
	}
	var out section
	var shapes, links strings.Builder
	scale, x, next := sectionWidth/float64(all), 0.0, 0
	var marks []float64
	for _, b := range blocks {
		width := float64(b.height) * scale
		switch b.kind {
		case "heading":
			marks = append(marks, x)
		case "code":
			out.Code++
			fmt.Fprintf(&shapes, `<rect x="%s" y="4" width="%s" height="28" class="s-code"/>`, short(x+0.5), short(max(width-1, 1.5)))
		case "table":
			out.Tables++
			shapes.WriteString(`<path d="`)
			for y := 6; y <= 30; y += 8 {
				fmt.Fprintf(&shapes, "M%s %dh%s", short(x+0.5), y, short(max(width-1, 1.5)))
			}
			shapes.WriteString(`" class="s-table"/>`)
		case "figure":
			out.Images++
			fmt.Fprintf(&shapes, `<rect x="%s" y="4.75" width="%s" height="26.5" class="s-fig"/>`, short(x+1.25), short(max(width-2.5, 1.5)))
		case "text":
			fmt.Fprintf(&shapes, `<rect x="%s" y="14" width="%s" height="8" class="s-text"/>`, short(x), short(width))
		}
		x += width
	}
	for i, from := range marks {
		to := sectionWidth
		if i+1 < len(marks) {
			to = marks[i+1]
		}
		title := html.EscapeString(titles[next].Text)
		fmt.Fprintf(&links, `<a href="#%s" class="s-a" data-title="%s"><title>%s</title><rect x="%s" y="0" width="%s" height="40" class="s-hit"/><path d="M%s 0V40" class="s-tick"/></a>`,
			html.EscapeString(titles[next].Slug), title, title, short(from), short(to-from), short(from))
		next++
	}
	out.Drawing = template.HTML(`<svg class="section" viewBox="0 0 1280 40" preserveAspectRatio="none" role="group" aria-label="文章剖面，点一段跳到对应小节">` + shapes.String() + links.String() + `</svg>`)
	return out
}

func short(value float64) string {
	return strconv.FormatFloat(math.Round(value*100)/100, 'f', -1, 64)
}

// measure walks the outermost elements and guesses the height of each. Text that
// follows text is one block. It is one pass over the bytes: the longest article
// takes a fraction of a millisecond, so nothing is kept.
func measure(body string) []block {
	var blocks []block
	depth, from, name := 0, 0, ""
	add := func(tag, part string) {
		b, ok := guess(tag, part)
		if !ok {
			return
		}
		if n := len(blocks); b.kind == "text" && n > 0 && blocks[n-1].kind == "text" {
			blocks[n-1].height += b.height
			return
		}
		blocks = append(blocks, b)
	}
	for at := 0; ; {
		start := strings.IndexByte(body[at:], '<')
		if start < 0 {
			return blocks
		}
		start += at
		end := strings.IndexByte(body[start:], '>')
		if end < 0 {
			return blocks
		}
		end += start + 1
		at = end
		if strings.HasPrefix(body[start:], "<!--") {
			at = afterComment(body, start)
			continue
		}
		if body[start+1] == '/' {
			if depth--; depth == 0 {
				add(name, body[from:end])
			}
			continue
		}
		tag := body[start+1 : end-1]
		if i := strings.IndexAny(tag, " /\n"); i >= 0 {
			tag = tag[:i]
		}
		if single(tag, body[start:end]) {
			if depth == 0 {
				add(tag, body[start:end])
			}
		} else {
			if depth == 0 {
				from, name = start, tag
			}
			depth++
		}
	}
}

func guess(tag, part string) (block, bool) {
	switch tag {
	case "span": // an anchor of a passage
		return block{}, false
	case "h2":
		return block{"heading", 100}, true
	case "h3", "h4":
		return block{"gap", 70}, true
	case "hr":
		return block{"gap", 30}, true
	}
	switch {
	case strings.Contains(part, `class="language-mermaid"`):
		return block{"figure", 420}, true
	case strings.Contains(part, "<pre>"):
		return block{"code", (strings.Count(strings.TrimRight(untagged(part), "\n"), "\n")+1)*24 + 60}, true
	case strings.Contains(part, "<table>"):
		return block{"table", strings.Count(part, "<tr>")*46 + 40}, true
	case strings.Contains(part, "<img"):
		return block{"figure", 460}, true
	}
	length := utf8.RuneCountInString(html.UnescapeString(untagged(part)))
	return block{"text", (length+39)/40*31 + 19}, true
}

func untagged(part string) string {
	var out strings.Builder
	for {
		start := strings.IndexByte(part, '<')
		if start < 0 {
			break
		}
		out.WriteString(part[:start])
		end := strings.IndexByte(part[start:], '>')
		if end < 0 {
			return out.String()
		}
		part = part[start+end+1:]
	}
	return out.String() + part
}
