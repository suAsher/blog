// Package catalog reads the site's chapter structure out of ordinary articles:
// the index article names the fields, chapters and reading routes, and one
// guide per chapter lists its sections and articles. Editing those articles is
// the only way to change the structure, so there is no second copy to maintain.
package catalog

import (
	"crypto/sha256"
	"encoding/hex"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// Doc is one readable article. Source is needed for the index and the guides only.
type Doc struct {
	ID, Title, Description, Category string
	Tags                             []string
	Source                           string
	Minutes                          int
	Cut                              string // what the article is made of, a letter for each stretch
	Locked, Partial                  bool   // only its title, or only its beginning, is shown to whoever asks
}

type Article struct {
	ID, Title, Description string
	Tags                   []string
	Tool                   bool   // the index itself: listed, but not part of any reading order
	Lesson                 int    // 1–200 in a course, otherwise 0
	Extra                  bool   // supplementary reading beside a course
	Short                  string // the title without what its place already says
	Minutes                int
	Cut                    string
	Locked, Partial        bool
}

// Jump leads into the middle of an article.
type Jump struct{ Title, ID, Fragment, Section string }

type Section struct {
	Key, Title, Question string
	Articles             []*Article
	Jumps                []Jump
}

type Chapter struct {
	Key, Title, Note, Guide string
	Sections                []*Section
	Texts, Tools            int
	Course                  string // name of the language when the chapter is a course
	Lessons                 int
}

// Group holds the chapters of one field. "**课程 / 编程语言**" in the index puts
// it into a division; a group without one stands on its own.
type Group struct {
	Division, Title string
	Chapters        []*Chapter
}

const unitSize = 6 // a group with more chapters is a course of its own

// Unit tells whether the group is shown as one thing with chapters of its own.
func (g *Group) Unit() bool { return len(g.Chapters) > unitSize }

type Division struct {
	Title  string
	Groups []*Group
}

// Divisions lists the largest parts of the space in the order of the index.
func (c *Catalog) Divisions() []*Division {
	var out []*Division
	for _, g := range c.Groups {
		at := slices.IndexFunc(out, func(d *Division) bool { return d.Title == g.Division })
		if at < 0 {
			out = append(out, &Division{Title: g.Division})
			at = len(out) - 1
		}
		out[at].Groups = append(out[at].Groups, g)
	}
	return out
}

// ByNumber lists the groups by their first chapter, for pages that show the
// numbers. The order of the index stays the one of the front.
func (c *Catalog) ByNumber() []*Group {
	if c.arranged {
		return slices.Clone(c.Groups)
	}
	first := func(g *Group) string {
		if len(g.Chapters) == 0 {
			return "~"
		}
		return g.Chapters[0].Key
	}
	groups := slices.Clone(c.Groups)
	slices.SortStableFunc(groups, func(a, b *Group) int { return strings.Compare(first(a), first(b)) })
	return groups
}

// Numbered lists the chapters by their numbers.
func (c *Catalog) Numbered() []*Chapter {
	chapters := slices.Clone(c.Chapters)
	slices.SortStableFunc(chapters, func(a, b *Chapter) int { return strings.Compare(a.Key, b.Key) })
	return chapters
}

type Step struct{ Key, ID, Title, Note string }

type Trail struct {
	Key, Title, Note string
	Steps            []Step
}

// Place is where an article belongs. There is exactly one per article.
type Place struct {
	Chapter *Chapter
	Section *Section
	Article *Article
	Nth     int // position inside the section, from 1
	seq     string
	at      int
}

type Catalog struct {
	NoCards   bool // the site has no cards of measurements to lead to
	arranged  bool // under the subjects of this site, see subjects.go
	Revision  string
	Index     string
	Groups    []*Group
	Chapters  []*Chapter
	Trails    []*Trail
	Problems  []Problem
	indexes   map[string]bool
	unused    map[string]string // guides the index leaves out, with their names
	places    map[string]*Place
	guides    map[string]*Chapter
	sequences map[string][]string
	articles  map[string]*Article
}

// Problem is something an author should look at. Readers never see it.
type Problem struct{ Kind, Text, ID string }

var (
	guideTitle  = regexp.MustCompile(`^技术目录 (\d\d)｜(.+)$`)
	indexTitle  = regexp.MustCompile(`^技术栈索引｜`)
	sectionLine = regexp.MustCompile(`^##+\s+(\d\d\.\d\d)\s*(.*?)\s*$`)
	trailLine   = regexp.MustCompile(`^###\s+(\d+)\s*[·.、]\s*(.+?)\s*$`)
	headingLine = regexp.MustCompile(`^#{1,6}\s`)
	groupLine   = regexp.MustCompile(`^\*\*([^*]+)\*\*\s*$`)
	itemLine    = regexp.MustCompile(`^\s*(?:[-*]|\d+[.)])\s+`)
	link        = regexp.MustCompile(`\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\((?:https?://[^/\s)]+)?/(?:blog|articles)/([a-f0-9]{32})/?(#[^\s)]*)?\)`)
	markdown    = regexp.MustCompile("[`*_]")
	lessonTitle = regexp.MustCompile(`^(\S+) (\d{3})｜`)
	latinWord   = regexp.MustCompile(`[A-Za-z][A-Za-z0-9]*`)
)

const courseSize = 50 // fewer numbered articles than this are a series, not a course

func plain(text string) string { return strings.TrimSpace(markdown.ReplaceAllString(text, "")) }

// Build reads the structure from every readable article. Articles the caller
// leaves out (private ones, on the public site) disappear from every list,
// count and neighbour.
func Build(docs []Doc) *Catalog {
	c := &Catalog{indexes: map[string]bool{}, unused: map[string]string{}, places: map[string]*Place{}, guides: map[string]*Chapter{}, sequences: map[string][]string{}, articles: map[string]*Article{}}
	known := make(map[string]*Doc, len(docs))
	var guides []*Doc
	var indexes []*Doc
	for i := range docs {
		d := &docs[i]
		known[d.ID] = d
		if guideTitle.MatchString(d.Title) {
			guides = append(guides, d)
		} else if indexTitle.MatchString(d.Title) {
			indexes = append(indexes, d)
			c.indexes[d.ID] = true
		}
	}
	sort.Slice(guides, func(i, j int) bool { return guides[i].Title < guides[j].Title })
	seal := sha256.New()
	for _, g := range guides {
		parts := guideTitle.FindStringSubmatch(g.Title)
		if n := len(c.Chapters); n > 0 && c.Chapters[n-1].Key == parts[1] {
			c.problem("重复的章号", "有两篇导读都是第 "+parts[1]+" 章，只使用第一篇。", g.ID)
			continue
		}
		title, _, _ := strings.Cut(parts[2], "，")
		chapter := &Chapter{Key: parts[1], Title: title, Guide: g.ID}
		c.Chapters = append(c.Chapters, chapter)
		c.guides[g.ID] = chapter
	}
	index := c.widest(indexes)
	if index != nil {
		c.Index = index.ID
	}
	c.readIndex(index)
	for _, chapter := range c.Chapters {
		c.readGuide(chapter, known)
	}
	c.order()
	c.shorten()
	c.readTrails(index, known)
	for i := range docs {
		d := &docs[i]
		if c.places[d.ID] == nil && c.guides[d.ID] == nil && !c.indexes[d.ID] && c.unused[d.ID] == "" && len(c.Chapters) > 0 {
			c.problem("没有归类", "《"+d.Title+"》不在任何一章里，读者只能从文章列表找到它。", d.ID)
		}
		seal.Write([]byte(d.ID + "\x00" + d.Title + "\x00"))
	}
	for _, g := range guides {
		seal.Write([]byte(g.Source))
	}
	if index != nil {
		seal.Write([]byte(index.Source))
	}
	c.Revision = hex.EncodeToString(seal.Sum(nil))[:12]
	return c
}

func (c *Catalog) problem(kind, text, id string) {
	c.Problems = append(c.Problems, Problem{kind, text, id})
}

// readIndex takes the fields, short names and notes of the chapters.
var countedTitle = regexp.MustCompile(`^\d{3}｜(.+)$`)

// shorten drops from a title what its place says already: the running number of
// a course that is arranged by subject here, and the name of the book the text
// comes from, unless two titles of one section would then read the same.
func (c *Catalog) shorten() {
	for _, chapter := range c.Chapters {
		for _, section := range chapter.Sections {
			seen := map[string]int{}
			bare := func(a *Article) string {
				title := a.Title
				if m := countedTitle.FindStringSubmatch(title); m != nil {
					title = m[1]
				}
				for _, book := range c.unused {
					if rest, ok := strings.CutPrefix(title, book+" · "); ok && rest != "" {
						return rest
					}
				}
				return title
			}
			for _, a := range section.Articles {
				seen[bare(a)]++
			}
			for _, a := range section.Articles {
				if a.Short = bare(a); seen[a.Short] > 1 {
					a.Short = a.Title
					if m := countedTitle.FindStringSubmatch(a.Title); m != nil {
						a.Short = m[1]
					}
				}
			}
		}
	}
}

// widest picks the index that lists the most chapters: a space may keep one for
// visitors and a longer one for its members. The choice never depends on the
// order the articles arrive in.
func (c *Catalog) widest(indexes []*Doc) *Doc {
	var best *Doc
	most := 0
	for _, d := range indexes {
		listed := map[string]bool{}
		for _, m := range link.FindAllStringSubmatch(d.Source, -1) {
			if c.guides[m[2]] != nil {
				listed[m[2]] = true
			}
		}
		if best == nil || len(listed) > most || len(listed) == most && d.ID < best.ID {
			best, most = d, len(listed)
		}
	}
	return best
}

// IsIndex tells whether an article is one of the space's indexes.
func (c *Catalog) IsIndex(id string) bool { return c.indexes[id] }

func (c *Catalog) readIndex(index *Doc) {
	placed := map[*Chapter]bool{}
	if index != nil {
		var group *Group
		for _, line := range strings.Split(index.Source, "\n") {
			line = strings.TrimRight(line, "\r")
			if trailLine.MatchString(line) || strings.HasPrefix(line, "---") {
				break
			}
			if m := groupLine.FindStringSubmatch(line); m != nil {
				group = &Group{Title: plain(m[1])}
				if division, title, ok := strings.Cut(group.Title, " / "); ok {
					group.Division, group.Title = strings.TrimSpace(division), strings.TrimSpace(title)
				} else {
					group.Division = group.Title
				}
				continue
			}
			if group == nil || !itemLine.MatchString(line) {
				continue
			}
			m := link.FindStringSubmatchIndex(line)
			if m == nil {
				continue
			}
			chapter := c.guides[line[m[4]:m[5]]]
			if chapter == nil || placed[chapter] {
				continue
			}
			name := plain(line[m[2]:m[3]])
			name = strings.TrimSpace(strings.TrimLeft(strings.TrimPrefix(name, chapter.Key), " 　·.、"))
			if name != "" {
				chapter.Title = name
			}
			chapter.Note = plain(strings.Trim(line[m[1]:], " 　"))
			placed[chapter] = true
			if len(group.Chapters) == 0 {
				c.Groups = append(c.Groups, group)
			}
			group.Chapters = append(group.Chapters, chapter)
		}
	}
	if len(placed) == 0 {
		if len(c.Chapters) > 0 {
			c.Groups = []*Group{{Division: "章节", Title: "章节", Chapters: c.Chapters}}
		}
		return
	}
	// The index decides which guides are chapters, and their order. A guide it
	// leaves out stays an ordinary article, such as the outline of an older edition.
	var listed []*Chapter
	for _, group := range c.Groups {
		listed = append(listed, group.Chapters...)
	}
	for _, chapter := range c.Chapters {
		if !placed[chapter] {
			c.unused[chapter.Guide] = chapter.Title
			delete(c.guides, chapter.Guide)
			c.problem("没有用到的导读", "第 "+chapter.Key+" 章没有出现在总索引里，它列出的文章不按这份导读归类。", chapter.Guide)
		}
	}
	c.Chapters = listed
	c.arrange()
}

func (c *Catalog) readGuide(chapter *Chapter, known map[string]*Doc) {
	guide := known[chapter.Guide]
	var section *Section
	fence := false
	for _, line := range strings.Split(guide.Source, "\n") {
		line = strings.TrimRight(line, "\r")
		if strings.HasPrefix(strings.TrimSpace(line), "```") {
			fence = !fence
		}
		if fence {
			continue
		}
		if m := sectionLine.FindStringSubmatch(line); m != nil {
			section = &Section{Key: m[1], Title: plain(m[2])}
			if !strings.HasPrefix(section.Key, chapter.Key+".") {
				c.problem("章号不一致", "小节 "+section.Key+" 写在第 "+chapter.Key+" 章的导读里。", chapter.Guide)
			}
			chapter.Sections = append(chapter.Sections, section)
			continue
		}
		if headingLine.MatchString(line) {
			section = nil
		}
		if section == nil || strings.TrimSpace(line) == "" {
			continue
		}
		links := link.FindAllStringSubmatch(line, -1)
		if len(links) == 0 {
			if section.Question == "" && !itemLine.MatchString(line) {
				section.Question = plain(line)
			}
			continue
		}
		if !itemLine.MatchString(line) {
			for _, m := range links {
				if m[3] == "" || known[m[2]] == nil {
					continue
				}
				section.Jumps = append(section.Jumps, Jump{Title: plain(m[1]), ID: m[2], Fragment: m[3], Section: section.Key})
			}
			continue
		}
		id := links[0][2]
		d := known[id]
		if d == nil {
			c.problem("文章不可见", section.Key+" 列出的《"+plain(links[0][1])+"》没有发布或没有公开，读者看不到这一行。", id)
			continue
		}
		if had := c.places[id]; had != nil {
			c.problem("重复归类", "《"+d.Title+"》同时排在 "+had.Section.Key+" 和 "+section.Key+"，按前一处计算。", id)
			continue
		}
		a := &Article{ID: id, Title: d.Title, Description: d.Description, Tags: d.Tags, Tool: c.indexes[id], Minutes: d.Minutes, Cut: d.Cut, Locked: d.Locked, Partial: d.Partial}
		section.Articles = append(section.Articles, a)
		c.articles[id] = a
		c.places[id] = &Place{Chapter: chapter, Section: section, Article: a, Nth: len(section.Articles)}
		if a.Tool {
			chapter.Tools++
		} else {
			chapter.Texts++
		}
	}
	if len(chapter.Sections) == 0 {
		c.problem("没有小节", "第 "+chapter.Key+" 章的导读里没有读到小节标题，例如“## "+chapter.Key+".01 标题”。", chapter.Guide)
	}
}

// order fixes the one reading order of every article: a course by lesson
// number, its supplement on its own, any other chapter from top to bottom.
func (c *Catalog) order() {
	for _, chapter := range c.Chapters {
		numbered := map[string]int{}
		for _, s := range chapter.Sections {
			for _, a := range s.Articles {
				if m := lessonTitle.FindStringSubmatch(a.Title); m != nil {
					numbered[m[1]]++
				}
			}
		}
		for name, n := range numbered {
			if n >= courseSize && n > numbered[chapter.Course] {
				chapter.Course = name
			}
		}
		var lessons, rest []string
		for _, s := range chapter.Sections {
			for _, a := range s.Articles {
				if a.Tool {
					continue
				}
				m := lessonTitle.FindStringSubmatch(a.Title)
				if chapter.Course != "" && m != nil && m[1] == chapter.Course {
					a.Lesson, _ = strconv.Atoi(m[2])
					lessons = append(lessons, a.ID)
				} else {
					a.Extra = chapter.Course != ""
					rest = append(rest, a.ID)
				}
			}
		}
		sort.SliceStable(lessons, func(i, j int) bool { return c.articles[lessons[i]].Lesson < c.articles[lessons[j]].Lesson })
		for i := 1; i < len(lessons); i++ {
			if a, b := c.articles[lessons[i-1]], c.articles[lessons[i]]; a.Lesson == b.Lesson {
				c.problem("课号重复", chapter.Course+" "+strconv.Itoa(a.Lesson)+" 有两篇文章。", b.ID)
			}
		}
		chapter.Lessons = len(lessons)
		c.sequence("course-"+chapter.Key, lessons)
		if chapter.Course != "" {
			c.sequence("extra-"+chapter.Key, rest)
		} else {
			c.sequence("chapter-"+chapter.Key, rest)
		}
	}
}

func (c *Catalog) sequence(key string, ids []string) {
	if len(ids) == 0 {
		return
	}
	c.sequences[key] = ids
	for i, id := range ids {
		c.places[id].seq, c.places[id].at = key, i
	}
}

// readTrails takes the hand-made routes at the end of the index.
func (c *Catalog) readTrails(index *Doc, known map[string]*Doc) {
	if index == nil {
		return
	}
	var trail *Trail
	used := map[string]bool{}
	for _, line := range strings.Split(index.Source, "\n") {
		line = strings.TrimRight(line, "\r")
		if m := trailLine.FindStringSubmatch(line); m != nil {
			title := plain(m[2])
			key := strings.ToLower(latinWord.FindString(title))
			if key == "" || used[key] {
				key = "route-" + m[1]
			}
			used[key] = true
			trail = &Trail{Key: key, Title: title}
			c.Trails = append(c.Trails, trail)
			continue
		}
		if headingLine.MatchString(line) {
			trail = nil
		}
		if trail == nil || strings.TrimSpace(line) == "" {
			continue
		}
		m := link.FindStringSubmatch(line)
		if !itemLine.MatchString(line) || m == nil {
			if trail.Note == "" && m == nil {
				trail.Note = plain(line)
			}
			continue
		}
		d := known[m[2]]
		if d == nil {
			c.problem("路线缺一步", "路线「"+trail.Title+"」里的《"+plain(m[1])+"》没有发布或没有公开，已跳过。", m[2])
			continue
		}
		for _, s := range trail.Steps {
			if s.ID == d.ID {
				c.problem("路线重复", "《"+d.Title+"》在路线「"+trail.Title+"」里出现了两次，只保留第一次。", d.ID)
				d = nil
				break
			}
		}
		if d == nil {
			continue
		}
		note := plain(m[1])
		if note == d.Title {
			note = ""
		}
		// The key belongs to the article, so moving a step keeps shared links valid.
		trail.Steps = append(trail.Steps, Step{Key: d.ID[:8], ID: d.ID, Title: d.Title, Note: note})
	}
	kept := c.Trails[:0]
	for _, t := range c.Trails {
		if len(t.Steps) > 1 {
			kept = append(kept, t)
		}
	}
	c.Trails = kept
}

// Without returns the catalog with one feature switched off. Articles and their
// addresses are never affected.
func (c *Catalog) Without(off func(string) bool) *Catalog {
	if off == nil {
		return c
	}
	if off("catalog") {
		return &Catalog{}
	}
	if off("trails") {
		c.Trails = nil
	}
	return c
}

func (c *Catalog) Empty() bool { return c == nil || len(c.Chapters) == 0 }

func (c *Catalog) Chapter(key string) *Chapter {
	for _, chapter := range c.Chapters {
		if chapter.Key == key {
			return chapter
		}
	}
	return nil
}

func (c *Catalog) Trail(key string) *Trail {
	for _, t := range c.Trails {
		if t.Key == key {
			return t
		}
	}
	return nil
}

func (c *Catalog) Place(id string) *Place { return c.places[id] }

// Guide returns the chapter an article introduces, if it is a chapter guide.
func (c *Catalog) Guide(id string) *Chapter { return c.guides[id] }

// TrailsWith lists the routes an article is part of.
func (c *Catalog) TrailsWith(id string) []*Trail {
	var found []*Trail
	for _, t := range c.Trails {
		for _, s := range t.Steps {
			if s.ID == id {
				found = append(found, t)
				break
			}
		}
	}
	return found
}

// Counts are recomputed for whoever is reading.
type Counts struct{ Chapters, Sections, Texts, Tools, Jumps, Places, Trails, JumpTexts int }

func (c *Catalog) Counts() Counts {
	n := Counts{Chapters: len(c.Chapters), Trails: len(c.Trails)}
	seen, texts := map[string]bool{}, map[string]bool{}
	for _, chapter := range c.Chapters {
		n.Sections += len(chapter.Sections)
		n.Texts += chapter.Texts
		n.Tools += chapter.Tools
		for _, s := range chapter.Sections {
			n.Places += len(s.Jumps)
			for _, j := range s.Jumps {
				seen[j.ID+j.Fragment], texts[j.ID] = true, true
			}
		}
	}
	n.Jumps, n.JumpTexts = len(seen), len(texts)
	return n
}
