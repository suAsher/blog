package catalog

import (
	"slices"
	"strconv"
)

// Neighbour is one direction of the page's only pair of reading links.
type Neighbour struct {
	Article *Article
	Section *Section // set when the step leaves the current section
	Trail   *Trail   // set while a route is being followed
	Step    string
}

// Way is the single reading order that applies to a page, and where it stands.
type Way struct {
	Kind        string // course, extra, chapter or trail
	Name        string
	At, Of      int
	Prev, Next  *Neighbour
	Chapter     *Chapter
	NextChapter *Chapter
	Trail       *Trail
}

// Way decides the order for one article. A route counts only when the address
// names it together with a step that belongs to this article; anything else in
// the address is ignored and the article's own chapter decides.
func (c *Catalog) Way(id, trailKey, step string) *Way {
	if c.Empty() {
		return nil
	}
	if trailKey != "" && step != "" {
		if way := c.trailWay(id, trailKey); way != nil {
			return way
		}
	}
	p := c.places[id]
	if p == nil || p.seq == "" {
		return nil
	}
	ids := c.sequences[p.seq]
	way := &Way{Kind: "chapter", Name: p.Chapter.Key + " " + p.Chapter.Title, At: p.at + 1, Of: len(ids), Chapter: p.Chapter}
	if p.Article.Lesson > 0 {
		way.Kind, way.Name = "course", p.Chapter.Course+" 正课"
	} else if p.Article.Extra {
		way.Kind, way.Name = "extra", p.Chapter.Course+" 补充阅读"
	}
	if p.at > 0 {
		way.Prev = c.neighbour(ids[p.at-1], p.Section)
	}
	if p.at+1 < len(ids) {
		way.Next = c.neighbour(ids[p.at+1], p.Section)
	} else if way.Kind == "chapter" {
		if g := c.GroupOf(p.Chapter); g != nil {
			if i := slices.Index(g.Chapters, p.Chapter); i+1 < len(g.Chapters) {
				way.NextChapter = g.Chapters[i+1]
			}
		}
	}
	return way
}

func (c *Catalog) neighbour(id string, from *Section) *Neighbour {
	p := c.places[id]
	n := &Neighbour{Article: p.Article}
	if p.Section != from {
		n.Section = p.Section
	}
	return n
}

func (c *Catalog) trailWay(id, key string) *Way {
	t := c.Trail(key)
	if t == nil {
		return nil
	}
	for i, s := range t.Steps {
		if s.ID != id {
			continue
		}
		way := &Way{Kind: "trail", Name: t.Title, At: i + 1, Of: len(t.Steps), Trail: t}
		to := func(s Step) *Neighbour {
			a := c.articles[s.ID]
			if a == nil {
				a = &Article{ID: s.ID, Title: s.Title}
			}
			return &Neighbour{Article: a, Trail: t, Step: s.Key}
		}
		if i > 0 {
			way.Prev = to(t.Steps[i-1])
		}
		if i+1 < len(t.Steps) {
			way.Next = to(t.Steps[i+1])
		}
		return way
	}
	return nil
}

// Lesson is the article of one course number.
func (c *Catalog) Lesson(chapter *Chapter, number int) *Article {
	for _, id := range c.sequences["course-"+chapter.Key] {
		if c.articles[id].Lesson == number {
			return c.articles[id]
		}
	}
	return nil
}

// Label is the short number shown beside an article: a lesson, or its section.
func (p *Place) Label() string {
	if p.Article.Lesson > 0 {
		number := strconv.Itoa(p.Article.Lesson)
		for len(number) < 3 {
			number = "0" + number
		}
		return p.Chapter.Course + " " + number
	}
	return p.Section.Key
}

// First is where reading a chapter starts.
func (c *Catalog) First(chapter *Chapter) *Article {
	for _, key := range []string{"course-", "chapter-", "extra-"} {
		if ids := c.sequences[key+chapter.Key]; len(ids) > 0 {
			return c.articles[ids[0]]
		}
	}
	return nil
}

// Describe puts an article's place and neighbours into one line, to compare two
// versions of the directory.
func (c *Catalog) Describe(id string) string {
	p := c.places[id]
	if p == nil {
		return "没有归类"
	}
	text := p.Section.Key + " 第 " + strconv.Itoa(p.Nth) + " 篇"
	if w := c.Way(id, "", ""); w != nil {
		if w.Prev != nil {
			text += "；上一篇《" + w.Prev.Article.Title + "》"
		}
		if w.Next != nil {
			text += "；下一篇《" + w.Next.Article.Title + "》"
		}
	}
	return text
}
