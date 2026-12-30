package catalog

import (
	"html/template"
	"math"
	"slices"
	"strconv"

	"asher.space/auth/plate"
)

// What only the public templates ask for.
var publicFuncs = template.FuncMap{
	"band": plate.Band,
	// The machine stands above the chapters that are about it; elsewhere the articles come at once.
	"mainly": func(title string) bool { return slices.Contains(plate.Main[:], title) },
	"sign":   plate.Sign,
	"sum":    func(a, b int) int { return a + b },
	"ruler":  func(v view, here string) []mark { return v.Catalog.ruler(here) },
	"marks":  func(s Site, marks []mark) map[string]any { return map[string]any{"Site": s, "Marks": marks} },
	"main": func(v view) []*Chapter {
		var out []*Chapter
		for _, title := range plate.Main {
			for _, ch := range v.Catalog.Numbered() {
				if ch.Title == title {
					out = append(out, ch)
				}
			}
		}
		return out
	},
	"rest": func(v view) []*Chapter {
		return slices.DeleteFunc(v.Catalog.Numbered(), func(ch *Chapter) bool { return slices.Contains(plate.Main, ch.Title) })
	},
	"numbered": func(i Item) bool {
		return slices.ContainsFunc(i.Parts, func(p Part) bool {
			return slices.ContainsFunc(p.Articles, func(a *Article) bool { return a.Lesson > 0 })
		})
	},
	"jumps": func(ch *Chapter) (out []Jump) {
		for _, s := range ch.Sections {
			out = append(out, s.Jumps...)
		}
		return out
	},
	"jumpTexts": func(all []Jump) int {
		seen := map[string]bool{}
		for _, j := range all {
			seen[j.ID] = true
		}
		return len(seen)
	},
	"texts": func(i Item) (n int) {
		for _, p := range i.Parts {
			for _, a := range p.Articles {
				if !a.Tool {
					n++
				}
			}
		}
		return n
	},
}

// mark is one chapter on the ruler, as long as it has articles.
type mark struct {
	Chapter     *Chapter
	X, W, Label string
	Dark, Here  bool
	Named       bool // long enough for its name
}

const rulerWidth = 1280.0

// ruler lays all chapters end to end. A chapter without articles has no length.
func (c *Catalog) ruler(here string) []mark {
	all := 0
	for _, ch := range c.Chapters {
		all += ch.Texts
	}
	if all == 0 {
		return nil
	}
	at, out := 0, []mark{}
	short := func(v float64) string { return strconv.FormatFloat(math.Round(v*10)/10, 'f', -1, 64) }
	for i, ch := range c.Numbered() {
		if ch.Texts == 0 {
			continue
		}
		x, w := float64(at)/float64(all)*rulerWidth, float64(ch.Texts)/float64(all)*rulerWidth
		out = append(out, mark{ch, short(x), short(w), short(x + 9), i%2 == 1, ch.Key == here, w > 90 && nameWidth(ch.Title) < w-14})
		at += ch.Texts
	}
	return out
}

// nameWidth is an estimate at the size the ruler writes in.
func nameWidth(title string) (n float64) {
	for _, r := range title {
		if r > 0x2e7f {
			n += 13
		} else {
			n += 7.5
		}
	}
	return n
}
