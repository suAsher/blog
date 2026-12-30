package catalog

import (
	"html/template"
	"slices"
	"strconv"
	"strings"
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

// Item is one entry of the classification as readers see it: a chapter, or a
// whole course. Its rings are drawn from what it holds, one for each part and
// as wide as that part is rich, so the picture changes with the articles.
type Item struct {
	Title, Note, Topic string
	Number             string // of a chapter; a course has none
	Lead               bool   // the first of its group
	Tone               int
	Parts              []Part
	Peek               []*Article // a few articles to begin with
}

// Part is a section of a chapter, or a chapter of a course.
type Part struct {
	Key, Title, Note string
	Course           bool // the part is a chapter with a page of its own
	Articles         []*Article
	Jumps            []Jump
	Sections         []*Section
}

const tones = 6

func chapterItem(ch *Chapter, at int) Item {
	item := Item{Title: ch.Title, Note: ch.Note, Topic: ch.Key, Number: ch.Key, Tone: at % tones, Peek: opening([]*Chapter{ch}, peekSize)}
	for _, s := range ch.Sections {
		item.Parts = append(item.Parts, Part{Key: s.Key, Title: s.Title, Note: s.Question, Articles: s.Articles, Jumps: s.Jumps})
	}
	return item
}

func unitItem(g *Group, at int) Item {
	item := Item{Title: g.Title, Topic: g.Title, Tone: at % tones, Peek: opening(g.Chapters, 1)}
	for _, ch := range g.Chapters {
		part := Part{Key: ch.Key, Title: ch.Title, Note: ch.Note, Course: true, Sections: ch.Sections}
		for _, s := range ch.Sections {
			part.Articles = append(part.Articles, s.Articles...)
		}
		item.Parts = append(item.Parts, part)
	}
	return item
}

// Items lists the whole classification by number, as the directory does. The
// colours follow the order of the index, so they stay when a list is reordered.
func (c *Catalog) Items() []Item {
	tone, at := map[*Group]int{}, 0
	for _, g := range c.Groups {
		tone[g] = at
		if g.Unit() {
			at++
		} else {
			at += len(g.Chapters)
		}
	}
	var out []Item
	for _, g := range c.ByNumber() {
		from := len(out)
		if g.Unit() {
			out = append(out, unitItem(g, tone[g]))
		} else {
			for i, ch := range g.Chapters {
				out = append(out, chapterItem(ch, tone[g]+i))
			}
		}
		if len(out) > from {
			out[from].Lead = true
		}
	}
	return out
}

// Hue is the colour of a chapter, the same one its rings have.
func (c *Catalog) Hue(key string) int {
	at := 0
	for _, g := range c.Groups {
		for i, ch := range g.Chapters {
			if ch.Key == key {
				if g.Unit() {
					return i % tones
				}
				return (at + i) % tones
			}
		}
		if g.Unit() {
			at++
		} else {
			at += len(g.Chapters)
		}
	}
	return 0
}

// Item finds the entry a topic stands for; nil for a division or a small group.
func (c *Catalog) Item(t *Topic) *Item {
	if t == nil || t.Group == nil {
		return nil
	}
	if t.Chapter == nil {
		if !t.Group.Unit() {
			return nil
		}
		for _, item := range c.Items() {
			if item.Topic == t.Group.Title {
				return &item
			}
		}
		return nil
	}
	if t.Group.Unit() {
		item := chapterItem(t.Chapter, slices.Index(t.Group.Chapters, t.Chapter))
		return &item
	}
	for _, item := range c.Items() {
		if item.Topic == t.Chapter.Key {
			return &item
		}
	}
	return nil
}

// Long says that a reader needs help to find one article among so many.
func (i Item) Long() bool {
	n := 0
	for _, p := range i.Parts {
		if p.Course {
			return false
		}
		n += len(p.Articles)
	}
	return n > 20
}

// Rings writes the sizes of the parts for the drawing: "6,5,4".
func (i Item) Rings() string {
	var b strings.Builder
	for n, p := range i.Parts {
		if n > 0 {
			b.WriteByte(',')
		}
		b.WriteString(strconv.Itoa(len(p.Articles)))
	}
	return b.String()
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
	key = c.Called(key)
	for _, d := range c.Divisions() {
		if d.Title == key {
			t := &Topic{Title: d.Title, Division: d}
			if len(d.Groups) == 1 && (d.Groups[0].Title == key || d.Groups[0].Unit()) {
				t.Group, t.Title = d.Groups[0], d.Groups[0].Title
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

const peekSize = 3

// opening names a few articles to begin with. Demonstrations come only where a
// chapter has nothing else: they say least about what it is for.
func opening(chapters []*Chapter, each int) []*Article {
	var out []*Article
	for _, ch := range chapters {
		n := 0
		for _, demonstrations := range []bool{false, true} {
			for _, s := range ch.Sections {
				for _, a := range s.Articles {
					if !a.Tool && n < each && len(out) < peekSize && strings.HasPrefix(a.Title, "演示") == demonstrations {
						out = append(out, a)
						n++
					}
				}
			}
		}
	}
	return out
}

// Browse is a list page: the whole classification, or one entry of it.
type Browse struct {
	Title, Note string
	Body        template.HTML
	Front       bool
}

func (c *Catalog) Browse(site Site, key string) (Browse, bool, error) {
	v := c.view(site)
	if key == "" {
		// All of it at one glance comes first, as on the public front page.
		board, err := render(site, "board", v)
		if err != nil {
			return Browse{}, true, err
		}
		body, err := render(site, "stage", v)
		return Browse{Body: `<div class="shell board-top">` + board + `</div>` + body, Front: true}, true, err
	}
	v.Topic = c.Topic(key)
	if v.Topic == nil {
		return Browse{}, false, nil
	}
	out := Browse{Title: v.Topic.Title, Note: v.Topic.Note}
	var err error
	if v.Item = c.Item(v.Topic); v.Item == nil {
		// A division or a small group is no page of its own any more; old
		// addresses still show what belongs to it.
		for _, item := range c.Items() {
			t := c.Topic(item.Topic)
			if t != nil && t.Division.Title == v.Topic.Division.Title && (v.Topic.Group == nil || t.Group == v.Topic.Group) {
				v.Some = append(v.Some, item)
			}
		}
		out.Body, err = render(site, "stage", v)
		out.Front = true
		return out, true, err
	}
	v.Chapter, v.Group = v.Topic.Chapter, v.Topic.Group
	out.Body, err = render(site, "split", v)
	return out, true, err
}

// Menu is the classification as the site's main navigation.
func (c *Catalog) Menu(site Site) (template.HTML, error) { return render(site, "menu", c.view(site)) }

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
