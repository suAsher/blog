package catalog

import (
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

type Hit struct {
	Article *Article
	Place   *Place
	Why     string
	score   int
}

type JumpHit struct {
	Jump
	Article  string
	Sections []string
	score    int
}

type SectionHit struct {
	Chapter *Chapter
	Section *Section
}

type Results struct {
	Query, Note string
	Lessons     []Hit
	Articles    []Hit
	More        int // article hits beyond the ones listed
	Next, From  int // how many of them the next step adds, and after which
	MoreAt      string
	Texts       int // article hits in the chosen category
	All         int // before narrowing by kind
	Chapters    []*Chapter
	Entrances   []Entrance
	Kinds       []Facet
	In          []Facet
	Sorts       []Facet
	Jumps       []JumpHit
	Sections    []SectionHit
	Trails      []*Trail
}

func (r *Results) Total() int {
	if r.All > 0 {
		return r.All
	}
	return len(r.Lessons) + len(r.Articles) + r.More + len(r.Jumps) + len(r.Sections) + len(r.Trails) + len(r.Chapters) + len(r.Entrances)
}

const listedHits = 30

// Short names readers type for the words the titles use.
var synonyms = map[string]string{
	"k8s": "kubernetes", "svc": "service", "pg": "postgresql", "postgres": "postgresql", "golang": "go", "py": "python",
	"configmaps": "configmap", "es": "elasticsearch", "ib": "infiniband", "js": "javascript", "prom": "prometheus", "tf": "terraform",
}

var lessonQuery = regexp.MustCompile(`^(\S+?)\s*0*(\d{1,4})$`)

// fold makes full-width and upper-case input equal to what the titles hold.
func fold(text string) string {
	return strings.Join(strings.Fields(strings.ToLower(strings.Map(func(r rune) rune {
		switch {
		case r == 0x3000:
			return ' '
		case r >= 0xff01 && r <= 0xff5e:
			return r - 0xfee0
		}
		return r
	}, text))), " ")
}

// spaced splits "gb300实测06" where Chinese meets Latin letters or digits.
func spaced(folded string) string {
	var b strings.Builder
	last := ' '
	for _, r := range folded {
		if unicode.Is(unicode.Han, r) && wordRune(last) || unicode.Is(unicode.Han, last) && wordRune(r) {
			b.WriteByte(' ')
		}
		b.WriteRune(r)
		last = r
	}
	return b.String()
}

func wordRune(r rune) bool {
	return r < 0x2e80 && (unicode.IsLetter(r) || unicode.IsDigit(r))
}

// has finds a word. Latin words match whole, so MPS is not found in json.dumps;
// Chinese has no spaces and matches anywhere.
func has(text, word string) bool {
	for from := 0; ; {
		at := strings.Index(text[from:], word)
		if at < 0 {
			return false
		}
		at += from
		end := at + len(word)
		before, after := lastRune(text[:at]), firstRune(text[end:])
		first, last := firstRune(word), lastRune(word)
		if !(wordRune(first) && wordRune(before)) && !(wordRune(last) && wordRune(after)) {
			return true
		}
		from = at + 1
		for from < len(text) && text[from]&0xc0 == 0x80 {
			from++
		}
	}
}
func firstRune(s string) rune {
	for _, r := range s {
		return r
	}
	return ' '
}
func lastRune(s string) rune {
	r := []rune(s[max(0, len(s)-4):])
	if len(r) == 0 {
		return ' '
	}
	return r[len(r)-1]
}

// hasAll reports whether every word is present, and whether all were real words.
func hasAll(text string, words []string) bool {
	for _, w := range words {
		if !hasOne(text, w) {
			return false
		}
	}
	return true
}

func (c *Catalog) Search(query string) *Results {
	folded := fold(query)
	r := &Results{Query: strings.TrimSpace(query)}
	if folded == "" || c.Empty() {
		return r
	}
	words := strings.Fields(spaced(folded))
	if len(words) > 8 {
		words = words[:8]
	}
	for i, w := range words {
		if full := synonyms[w]; full != "" {
			words[i] = full
		}
	}
	for _, e := range entrances {
		if slices.Contains(strings.Fields(e.words), strings.Join(words, "")) || strings.Contains(fold(e.Title), strings.Join(words, "")) {
			r.Entrances = append(r.Entrances, e)
		}
	}
	about, asked := aboutOf(words)
	if asked && len(about) == 0 {
		// Only the kind was named: every route, or every course there is.
		if !slices.Contains(words, "课程") && !slices.Contains(words, "教程") {
			r.Trails = append(r.Trails, c.Trails...)
		}
		for _, ch := range c.Numbered() {
			if ch.Course != "" && !slices.Contains(words, "专题") && !slices.Contains(words, "专题路线") {
				r.Chapters = append(r.Chapters, ch)
			}
		}
		if len(r.Entrances)+len(r.Trails)+len(r.Chapters) > 0 {
			return r
		}
	} else if asked {
		words = about
	}
	// "k8s svc" and "k8s service" are the same question as "service".
	narrow := words
	if len(words) > 1 && words[0] == "kubernetes" {
		narrow = words[1:]
	}
	lessonNumber := 0
	if m := lessonQuery.FindStringSubmatch(strings.Join(words, " ")); m != nil {
		for _, chapter := range c.Chapters {
			if chapter.Course == "" || fold(chapter.Course) != m[1] {
				continue
			}
			lessonNumber, _ = strconv.Atoi(m[2])
			if a := c.Lesson(chapter, lessonNumber); a != nil {
				r.Lessons = append(r.Lessons, Hit{Article: a, Place: c.places[a.ID], Why: "课号"})
			} else {
				r.Note = chapter.Course + " 正课共 " + strconv.Itoa(chapter.Lessons) + " 节，没有第 " + m[2] + " 节。可以看同一章的补充阅读。"
				r.Sections = c.extraSections(chapter)
			}
			return r
		}
	}
	jumps := map[string]int{}
	for _, chapter := range c.Chapters {
		group := ""
		if g := c.GroupOf(chapter); g != nil {
			group = g.Title
		}
		if hasAll(fold(chapter.Key+" "+chapter.Title+" "+chapter.Course), words) || hasAll(fold(group), words) {
			r.Chapters = append(r.Chapters, chapter)
		}
		for _, s := range chapter.Sections {
			if hasAll(fold(s.Key+" "+s.Title), narrow) {
				r.Sections = append(r.Sections, SectionHit{chapter, s})
			}
			for _, a := range s.Articles {
				if score, why := rate(a, words, narrow); score > 0 {
					r.Articles = append(r.Articles, Hit{Article: a, Place: c.places[a.ID], Why: why, score: score})
				}
			}
			for _, j := range s.Jumps {
				if !hasAll(fold(j.Title), narrow) {
					continue
				}
				key := j.ID + j.Fragment
				if at, ok := jumps[key]; ok {
					r.Jumps[at].Sections = append(r.Jumps[at].Sections, s.Key)
					continue
				}
				jumps[key] = len(r.Jumps)
				title := ""
				if a := c.articles[j.ID]; a != nil {
					title = a.Title
				}
				score := 1
				if fold(j.Title) == strings.Join(narrow, " ") {
					score = 2
				}
				r.Jumps = append(r.Jumps, JumpHit{Jump: j, Article: title, Sections: []string{s.Key}, score: score})
			}
		}
	}
	for _, t := range c.Trails {
		if hasAll(fold(t.Title), narrow) {
			r.Trails = append(r.Trails, t)
		}
	}
	sort.SliceStable(r.Articles, func(i, j int) bool { return r.Articles[i].score > r.Articles[j].score })
	sort.SliceStable(r.Jumps, func(i, j int) bool { return r.Jumps[i].score > r.Jumps[j].score })
	return r
}

func (c *Catalog) extraSections(chapter *Chapter) []SectionHit {
	var found []SectionHit
	for _, s := range chapter.Sections {
		for _, a := range s.Articles {
			if a.Extra {
				found = append(found, SectionHit{chapter, s})
				break
			}
		}
	}
	return found
}

var explains = regexp.MustCompile(`详解|手册|指南|从入门|怎么一起工作`)

// rate puts the article about something before articles that only mention it.
func rate(a *Article, words, narrow []string) (int, string) {
	title := fold(a.Title)
	subject, _, split := strings.Cut(title, "|") // fold has made ｜ half-width
	switch {
	case split && hasAll(subject, narrow) && explains.MatchString(subject):
		return 100 + bonus(subject, words), "主讲"
	case split && hasAll(subject, narrow):
		return 80 + bonus(subject, words), "标题"
	case hasAll(title, narrow):
		return 60 + bonus(title, words), "标题"
	}
	tags := fold(strings.Join(a.Tags, "，"))
	if hasAll(tags, narrow) {
		return 40, "标签"
	}
	if hasAll(title+"，"+tags+"，"+fold(a.Description), narrow) {
		return 20, "摘要"
	}
	return 0, ""
}
func bonus(text string, words []string) int {
	if hasAll(text, words) {
		return 5
	}
	return 0
}
