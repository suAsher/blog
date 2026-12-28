package catalog

import (
	"html/template"
	"slices"
)

// GroupOf finds the group a chapter stands in.
func (c *Catalog) GroupOf(chapter *Chapter) *Group {
	for _, g := range c.Groups {
		if slices.Contains(g.Chapters, chapter) {
			return g
		}
	}
	return nil
}

// Card introduces a chapter, or a whole group, with a way in and a few titles.
type Card struct {
	Title, Note, Topic string
	Chapter            string // its number, when the card is one chapter
	Unit               bool
	Links              []*Chapter
	Articles           []*Article
}

// Band is a row of cards under one heading.
type Band struct {
	Title, Topic string
	Cards        []Card
}

// Topic is one place of the classification: a division, a group or a chapter.
type Topic struct {
	Title, Note string
	Division    *Division
	Group       *Group
	Chapter     *Chapter
}

// Topic finds what an address asks for by its name or number.
func (c *Catalog) Topic(key string) *Topic {
	for _, d := range c.Divisions() {
		if d.Title == key {
			t := &Topic{Title: d.Title, Division: d}
			if len(d.Groups) == 1 && (d.Groups[0].Title == key || d.Groups[0].Unit()) {
				t.Group = d.Groups[0]
			}
			return t
		}
		for _, g := range d.Groups {
			if g.Title == key {
				return &Topic{Title: g.Title, Division: d, Group: g}
			}
			for _, ch := range g.Chapters {
				if ch.Key == key {
					return &Topic{Title: ch.Title, Note: ch.Note, Division: d, Group: g, Chapter: ch}
				}
			}
		}
	}
	return nil
}

const cardSize = 4

func opening(chapters []*Chapter, each int) []*Article {
	var out []*Article
	for _, ch := range chapters {
		n := 0
		for _, s := range ch.Sections {
			for _, a := range s.Articles {
				if !a.Tool && n < each && len(out) < cardSize {
					out = append(out, a)
					n++
				}
			}
		}
	}
	return out
}

func groupCard(g *Group) Card {
	card := Card{Title: g.Title, Topic: g.Title, Links: g.Chapters, Unit: g.Unit()}
	if len(g.Chapters) == 1 {
		card.Links, card.Note = nil, g.Chapters[0].Note
	}
	if !card.Unit {
		card.Articles = opening(g.Chapters, max(1, cardSize/len(g.Chapters)))
	}
	return card
}

func chapterCards(g *Group) []Card {
	var out []Card
	for _, ch := range g.Chapters {
		out = append(out, Card{Title: ch.Title, Note: ch.Note, Topic: ch.Key, Chapter: ch.Key, Articles: opening([]*Chapter{ch}, cardSize)})
	}
	return out
}

func (c *Catalog) bands(t *Topic) []Band {
	var out []Band
	if t == nil {
		for _, d := range c.Divisions() {
			band := Band{Title: d.Title, Topic: d.Title}
			for _, g := range d.Groups {
				band.Cards = append(band.Cards, groupCard(g))
			}
			// A division that is nothing but one group of the same name needs no
			// heading above it; such groups share one row.
			if len(d.Groups) == 1 && d.Groups[0].Title == d.Title {
				if n := len(out); n > 0 && out[n-1].Title == "" {
					out[n-1].Cards = append(out[n-1].Cards, band.Cards...)
					continue
				}
				band.Title = ""
			}
			out = append(out, band)
		}
		return out
	}
	if t.Group != nil {
		return []Band{{Cards: chapterCards(t.Group)}}
	}
	for _, g := range t.Division.Groups {
		if g.Unit() {
			out = append(out, Band{Title: g.Title, Topic: g.Title, Cards: []Card{groupCard(g)}})
			continue
		}
		out = append(out, Band{Title: g.Title, Topic: g.Title, Cards: chapterCards(g)})
	}
	return out
}

// Browse is a list page: where it stands, and either cards or, for one chapter,
// nothing but its name, because the page then lists the articles themselves.
type Browse struct {
	Title, Note string
	Division    string
	Head, Body  template.HTML
	Leaf        bool
}

func (c *Catalog) Browse(site Site, key string) (Browse, bool, error) {
	v := c.view(site)
	out := Browse{}
	if key != "" {
		if v.Topic = c.Topic(key); v.Topic == nil {
			return out, false, nil
		}
		out.Title, out.Note, out.Division, out.Leaf = v.Topic.Title, v.Topic.Note, v.Topic.Division.Title, v.Topic.Chapter != nil
	}
	var err error
	if out.Head, err = render("browse-head", v); err != nil || out.Leaf {
		return out, true, err
	}
	v.Bands = c.bands(v.Topic)
	out.Body, err = render("browse", v)
	return out, true, err
}

const menuSize = 5 // more entries than this do not fit beside the name

// Menu is the classification as the site's main navigation. An index without
// divisions may have many groups; they then share one entry.
func (c *Catalog) Menu(site Site) (template.HTML, error) {
	v := c.view(site)
	v.Entries = c.Divisions()
	if len(v.Entries) > menuSize {
		v.Entries = []*Division{{Title: "全部分类", Groups: c.Groups}}
		v.Whole = true
	}
	return render("menu", v)
}

// DivisionOf names the part of the space an article belongs to.
func (c *Catalog) DivisionOf(id string) string {
	chapter := c.guides[id]
	if p := c.places[id]; p != nil {
		chapter = p.Chapter
	}
	if g := c.GroupOf(chapter); chapter != nil && g != nil {
		return g.Division
	}
	return ""
}

// Aside lists the articles that only lead to others: indexes and guides.
func (c *Catalog) Aside() []string {
	var ids []string
	for id := range c.indexes {
		ids = append(ids, id)
	}
	for id := range c.guides {
		ids = append(ids, id)
	}
	for id := range c.unused {
		ids = append(ids, id)
	}
	return ids
}
