package catalog

import (
	"fmt"
	"html/template"
	"math"
	"strconv"
	"strings"
)

// The page of a chapter: every article with what it says and what it is made
// of, and beside them the sections to go to.

// Texts counts the articles of a part, without the indexes.
func (p Part) Texts() int { return len(p.Articles) - tools(p.Articles) }

// Name is the title without the numbers of its lessons, Range these numbers.
func (p Part) Name() string  { name, _ := lessonRange(p.Title); return name }
func (p Part) Range() string { _, lessons := lessonRange(p.Title); return lessons }

func (i *Item) each(do func(*Article)) {
	for _, p := range i.Parts {
		for _, a := range p.Articles {
			if !a.Tool {
				do(a)
			}
		}
	}
}

// Texts counts the articles, Hours what reading all of them takes.
func (i *Item) Texts() (n int) { i.each(func(*Article) { n++ }); return n }
func (i *Item) Hours() int {
	minutes := 0
	i.each(func(a *Article) { minutes += a.Minutes })
	return int(math.Round(float64(minutes) / 60))
}

// First is where reading begins.
func (i *Item) First() (first *Article) {
	i.each(func(a *Article) {
		if first == nil {
			first = a
		}
	})
	return first
}

// HasCuts says whether there is anything to draw beside the articles.
func (i *Item) HasCuts() (some bool) {
	i.each(func(a *Article) { some = some || a.Cut != "" })
	return some
}
func (i *Item) OfChapters() bool { return len(i.Parts) > 0 && i.Parts[0].Course }

// One measure for all chapters: nineteen in twenty articles fit. A longer one
// goes on beyond the edge, where the drawing fades.
const (
	cutWidth = 168
	cutFull  = 126
)

// drawCut draws what an article is made of, one path for each kind.
func drawCut(cut string) template.HTML {
	if cut == "" {
		return ""
	}
	class := "ch-cut"
	if len(cut) > cutFull {
		cut, class = cut[:cutFull], "ch-cut is-longer"
	}
	var paths = map[byte]*strings.Builder{'t': {}, 'c': {}, 'b': {}, 'f': {}}
	for at := 0; at < len(cut); {
		end := at + 1
		for end < len(cut) && cut[end] == cut[at] {
			end++
		}
		if path := paths[cut[at]]; path != nil {
			for _, y := range map[byte][]int{'b': {4, 9, 14}}[cut[at]] {
				fmt.Fprintf(path, "M%d %dh%d", at, y, end-at)
			}
			if cut[at] != 'b' {
				fmt.Fprintf(path, "M%d 9h%d", at, end-at)
			}
		}
		at = end
	}
	var out strings.Builder
	fmt.Fprintf(&out, `<svg class="%s" viewBox="0 0 %d 18" width="%d" height="18" preserveAspectRatio="none" aria-hidden="true">`, class, len(cut), max(8, len(cut)*cutWidth/cutFull))
	for _, kind := range []byte("tcbf") {
		if d := paths[kind].String(); d != "" {
			fmt.Fprintf(&out, `<path class="k-%c" d="%s"/>`, kind, d)
		}
	}
	out.WriteString(`</svg>`)
	return template.HTML(out.String())
}

// rail is the list of what a long page holds, with the field to narrow it.
type rail struct {
	Site       Site
	Name, Unit string // of the page, and what it lists
	Label      string
	Find, Hint string
	Rows       []railRow
}
type railRow struct{ Key, Title, Note string }

func railOf(v view, i *Item) rail {
	r := rail{Site: v.Site, Name: i.Title, Unit: "篇", Label: "小节"}
	if i.OfChapters() {
		r.Label = "章"
	}
	numbered := false
	for _, p := range i.Parts {
		note := p.Range()
		if note == "" && !p.Course {
			note = strconv.Itoa(p.Texts())
		}
		r.Rows = append(r.Rows, railRow{p.Key, p.Name(), note})
	}
	i.each(func(a *Article) { numbered = numbered || a.Lesson > 0 })
	if i.Long() {
		r.Find, r.Hint = "在「"+i.Title+"」里找", "找文章"
		if numbered {
			r.Hint = "找文章或编号"
		}
	}
	return r
}

func railOfJumps(v view) rail {
	r := rail{Site: v.Site, Unit: "个知识点", Label: "章", Find: "在知识点里找", Hint: "找知识点"}
	for _, ch := range v.Numbered() {
		n := 0
		for _, s := range ch.Sections {
			n += len(s.Jumps)
		}
		if n > 0 {
			r.Rows = append(r.Rows, railRow{"k" + ch.Key, ch.Name(), strconv.Itoa(n)})
		}
	}
	return r
}
