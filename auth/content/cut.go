package content

import (
	"math"
	"strings"
	"unicode/utf8"
)

// cutUnit is how much of a page one letter of a cut stands for, in the height
// it takes on a wide window.
const cutUnit = 100.0

// cut says what an article is made of from its beginning to its end, a letter
// for each stretch: t text, c code, b table, f picture, and a dot for a heading.
// Lists draw it small beside the title. Its length is the length of the article.
func cut(source string) string {
	var out strings.Builder
	at, drawn := 0.0, 0
	add := func(kind byte, height float64) {
		at += height / cutUnit
		n := int(math.Round(at)) - drawn
		if n < 1 && kind != 't' {
			n = 1 // small, but there
		}
		for range n {
			out.WriteByte(kind)
		}
		drawn += n
	}
	fence, picture, lines, rows, text := "", false, 0, 0, 0
	flush := func() {
		if rows > 0 {
			add('b', float64(rows)*46+40)
		}
		if text > 0 {
			add('t', float64((text+39)/40)*31+19)
		}
		rows, text = 0, 0
	}
	for line := range strings.Lines(source) {
		line = strings.TrimSpace(line)
		if fence != "" {
			if strings.HasPrefix(line, fence) && strings.Trim(line, fence[:1]) == "" {
				if picture {
					add('f', 420)
				} else {
					add('c', float64(lines)*24+60)
				}
				fence = ""
			}
			lines++
			continue
		}
		switch {
		case strings.HasPrefix(line, "```"), strings.HasPrefix(line, "~~~"):
			flush()
			fence, picture, lines = line[:3], strings.Contains(line, "mermaid"), 0
		case line == "":
			flush()
		case strings.HasPrefix(line, "## "):
			flush()
			add('.', cutUnit)
		case strings.HasPrefix(line, "#"):
			flush()
			at += 0.7
		case strings.HasPrefix(line, "|"):
			if !strings.Contains(line, "---") {
				rows++
			}
		case strings.HasPrefix(line, "!["):
			flush()
			add('f', 460)
		default:
			text += utf8.RuneCountInString(line)
		}
	}
	flush()
	return out.String()
}
