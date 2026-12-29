package catalog

import (
	"slices"
	"strings"
)

// Route is something to be read from its beginning to its end: a language in
// numbered lessons, or a few articles about one matter.
type Route struct {
	Title, Note string
	Unit        string // what one step is called
	Address     string // of the whole
	Steps       []RouteStep
}

type RouteStep struct{ ID, Href string }

// IDs are the steps as one attribute, for the reader's own record.
func (r Route) IDs() string {
	ids := make([]string, len(r.Steps))
	for i, s := range r.Steps {
		ids[i] = s.ID
	}
	return strings.Join(ids, " ")
}

// Courses are the chapters whose articles are numbered lessons.
func (c *Catalog) Courses(site Site) (out []Route) {
	for _, ch := range c.Numbered() {
		if ch.Course == "" {
			continue
		}
		var lessons []*Article
		for _, s := range ch.Sections {
			for _, a := range s.Articles {
				if a.Lesson > 0 {
					lessons = append(lessons, a)
				}
			}
		}
		slices.SortStableFunc(lessons, func(a, b *Article) int { return a.Lesson - b.Lesson })
		route := Route{Title: ch.Title, Note: ch.Note, Unit: "课", Address: site.chapter(ch.Key)}
		for _, a := range lessons {
			route.Steps = append(route.Steps, RouteStep{a.ID, site.article(a.ID)})
		}
		out = append(out, route)
	}
	return out
}

// Routes are the trails of the index, in its order.
func (c *Catalog) Routes(site Site) (out []Route) {
	for _, t := range c.Trails {
		route := Route{Title: t.Title, Note: t.Note, Unit: "步", Address: site.Catalog + "?view=trails#trail-" + t.Key}
		for _, s := range t.Steps {
			route.Steps = append(route.Steps, RouteStep{s.ID, site.article(s.ID) + "?trail=" + t.Key + "&step=" + s.Key})
		}
		if len(route.Steps) > 0 {
			out = append(out, route)
		}
	}
	return out
}

// Shelf is a chapter with the short numbers of its articles.
type Shelf struct {
	*Chapter
	Href, IDs string
}

// Shelves lists every chapter that has something to read.
func (c *Catalog) Shelves(site Site) (out []Shelf) {
	for _, ch := range c.Numbered() {
		var ids []string
		for _, s := range ch.Sections {
			for _, a := range s.Articles {
				if !a.Tool && !slices.Contains(ids, a.ID[:8]) {
					ids = append(ids, a.ID[:8])
				}
			}
		}
		if len(ids) > 0 {
			out = append(out, Shelf{ch, site.chapter(ch.Key), strings.Join(ids, " ")})
		}
	}
	return out
}

// beside are the chapters before and after one, by their numbers.
func (c *Catalog) beside(here *Chapter) (before, after *Chapter) {
	all := c.Numbered()
	at := slices.Index(all, here)
	if at > 0 {
		before = all[at-1]
	}
	if at >= 0 && at+1 < len(all) {
		after = all[at+1]
	}
	return before, after
}

// Before and After are what the template of one chapter asks for.
func (v view) Before() *Chapter { before, _ := v.beside(v.Chapter); return before }
func (v view) After() *Chapter  { _, after := v.beside(v.Chapter); return after }

// Levels renders the three levels alone, for a sheet that opens over any page.
func (c *Catalog) Sheet(site Site) ([]byte, error) {
	body, err := render(site, "levels", c.view(site))
	return []byte(body), err
}
