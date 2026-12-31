package catalog

import (
	"fmt"
	"html/template"
	"regexp"
	"slices"
	"strings"

	"asher.space/auth/plate"
)

// The index was written in six fields, named as an author files his papers. A
// reader looks for what he knows by name: GPU, Kubernetes, Linux, Go. So the
// same chapters stand here under subjects, the main one of the site first. The
// articles, their numbers and every old address stay as they are.
var subjects = []struct {
	title, was string
	chapters   []string
}{
	{"AI 基础设施", "GPU 与 AI 平台", []string{"GPU、互联与 RDMA", "训练平台与分布式训练", "推理服务与智能体"}},
	{"云原生", "平台与交付", []string{"Kubernetes", "Docker 与容器", "Git、自动化与交付"}},
	{"系统运维", "系统与网络", []string{"Linux 与 Shell", "网络与高可用", "可观测性与 SRE"}},
	{"数据", "数据与可靠性", []string{"数据库与缓存", "分布式系统与数据处理"}},
	{"编程", "编程语言", []string{"Python", "Go", "跨语言项目"}},
	{"实测", "实测与复盘", []string{"实测、交付与复盘"}},
}

// arrange puts the chapters of the six fields under their subjects. An index in
// any other order is left as its author wrote it.
func (c *Catalog) arrange() {
	old := map[string]*Group{}
	for _, g := range c.Groups {
		old[g.Title] = g
	}
	for _, s := range subjects {
		if old[s.was] == nil {
			return
		}
	}
	placed, groups := map[*Chapter]bool{}, []*Group{}
	for _, s := range subjects {
		g := &Group{Title: s.title, Division: old[s.was].Division}
		for _, title := range s.chapters {
			for _, ch := range c.Chapters {
				if ch.Title == title && !placed[ch] {
					g.Chapters, placed[ch] = append(g.Chapters, ch), true
				}
			}
		}
		groups = append(groups, g)
	}
	// What no subject names stays with the field it was filed in.
	for i, s := range subjects {
		for _, ch := range old[s.was].Chapters {
			if !placed[ch] {
				groups[i].Chapters, placed[ch] = append(groups[i].Chapters, ch), true
			}
		}
		delete(old, s.was)
	}
	for _, g := range c.Groups {
		if old[g.Title] == g {
			groups = append(groups, g)
		}
	}
	c.Groups = slices.DeleteFunc(groups, func(g *Group) bool { return len(g.Chapters) == 0 })
	c.arranged = true
}

// short are the names in the bar: one word for what a reader is after.
var short = map[string]string{
	"GPU、互联与 RDMA": "GPU 与 RDMA", "训练平台与分布式训练": "训练", "推理服务与智能体": "推理", "Docker 与容器": "Docker", "Git、自动化与交付": "Git",
	"Linux 与 Shell": "Linux", "网络与高可用": "网络", "可观测性与 SRE": "监控", "数据库与缓存": "数据库", "分布式系统与数据处理": "分布式",
	"跨语言项目": "跨语言", "实测、交付与复盘": "实测",
}

// Name is the chapter in the bar.
func (ch *Chapter) Name() string {
	if name := short[ch.Title]; name != "" {
		return name
	}
	return ch.Title
}

var lessons = regexp.MustCompile(`^(.+?)\s*[（(](\d{3}\s*[–—-]\s*\d{3})[）)]$`)

func lessonRange(title string) (string, string) {
	if m := lessons.FindStringSubmatch(title); m != nil {
		return m[1], m[2]
	}
	return title, ""
}

// Cascade is what unfolds under one name of the bar: the sections of a chapter,
// and beside the one that is pointed at, its articles.
func (c *Catalog) Cascade(site Site, key string) (template.HTML, bool, error) {
	ch := c.Chapter(key)
	if ch == nil {
		return "", false, nil
	}
	v := c.view(site)
	v.Chapter, v.Group = ch, c.GroupOf(ch)
	body, err := render(site, "cascade", v)
	return body, true, err
}

// Names lists every chapter for the menu, under its subject.
func (c *Catalog) Names(site Site) (template.HTML, error) { return render(site, "names", c.view(site)) }

// Subject is the group of the chapter that is shown.
func (v view) Subject() *Subject {
	for _, s := range v.Catalog.Subjects() {
		if slices.Contains(s.Chapters, v.Chapter) {
			return &s
		}
	}
	return nil
}

// Called is the present name of a field; an old address still knows the former one.
func (c *Catalog) Called(title string) string {
	if c.arranged {
		for _, s := range subjects {
			if s.was == title {
				return s.title
			}
		}
	}
	return title
}

// Subject is one group as the navigation shows it.
type Subject struct {
	Key, Title string // the key is its place on this page only
	Texts      int
	Chapters   []*Chapter
}

// Subjects lists them in the order of the navigation.
func (c *Catalog) Subjects() []Subject {
	var out []Subject
	for _, g := range c.ByNumber() {
		if len(g.Chapters) == 0 {
			continue
		}
		s := Subject{Key: fmt.Sprintf("s%d", len(out)+1), Title: g.Title, Chapters: g.Chapters}
		for _, ch := range g.Chapters {
			s.Texts += ch.Texts
		}
		out = append(out, s)
	}
	return out
}

// Long is a subject with so many chapters that it needs a row of its own.
func (s Subject) Long() bool { return len(s.Chapters) > unitSize }

// Door is its name in the bar, where a long subject has a way of its own: at the
// foot of the menu nobody finds it.
func (s Subject) Door() string { return strings.TrimSpace(strings.TrimPrefix(s.Title, "AI Infra ")) }

// Art is the drawing of a subject; one without shows the sign of its first chapter.
func (s Subject) Art() template.HTML {
	if art := plate.Field(s.Title); art != "" {
		return art
	}
	return plate.Tile(s.Chapters[0].Title)
}

// SubjectOf names the subject a chapter or an article stands under.
func (c *Catalog) SubjectOf(chapter *Chapter) string {
	if g := c.GroupOf(chapter); g != nil {
		return g.Title
	}
	return ""
}

const (
	shownSections = 9 // sections of a chapter on the page of its subject
	shownArticles = 3 // and articles of each
)

// glance is a chapter with the first articles of its sections, so that a
// reader comes to a text without opening the chapter.
type glance struct {
	View     view
	Chapter  *Chapter
	Sections []glanceSection
	Rest     int
}

type glanceSection struct {
	Section *Section
	Some    []*Article
	More    int
}

func glanceAt(v view, ch *Chapter) glance {
	out := glance{View: v, Chapter: ch}
	for _, s := range ch.Sections {
		var texts []*Article
		for _, a := range s.Articles {
			if !a.Tool {
				texts = append(texts, a)
			}
		}
		if len(texts) == 0 {
			continue
		}
		if len(out.Sections) == shownSections {
			out.Rest++
			continue
		}
		some := texts[:min(len(texts), shownArticles)]
		out.Sections = append(out.Sections, glanceSection{s, some, len(texts) - len(some)})
	}
	return out
}

// Subjects is what the templates ask for.
func (v view) Subjects() []Subject { return v.Catalog.Subjects() }

// Asked is the subject an address names, or nothing.
func (v view) Asked() *Subject {
	title := v.Catalog.Called(v.Field)
	for _, s := range v.Catalog.Subjects() {
		if s.Title == title {
			return &s
		}
	}
	return nil
}

// Board renders the whole classification at one glance.
func (c *Catalog) Board(site Site) (template.HTML, error) {
	return render(site, "board", c.view(site))
}
