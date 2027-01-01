package catalog

import (
	"bytes"
	"embed"
	"fmt"
	"html"
	"html/template"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"asher.space/auth/plate"
)

//go:embed templates/*.html templates/public/*.html
var templateFiles embed.FS

// Site says how one of the two sites writes its addresses. The pages are the
// same; only the links differ.
type Site struct {
	Article string // address of an article up to its ID
	Catalog string // the directory page
	Public  bool   // the look of the public site, from templates/public
	Paths   bool   // chapters are paths (public pages) rather than a query (the private shell)
	Tree    string // address of one chapter's branch, up to its number
	List    string // all articles
	Topic   string // one topic of that list, up to its name
	Latest  string // the same list by time
	Feed    string
	Name    string // of the site and one line about it, above the classification;
	Motto   string // the signed-in pages have their own headings
}

func (s Site) article(id string) string { return s.Article + id + "/" }

func (s Site) chapter(key string) string {
	if s.Paths {
		return s.Catalog + key + "/"
	}
	return s.Catalog + "?chapter=" + key
}

type view struct {
	*Catalog
	Site      Site
	Counts    Counts
	Mode      string // chapters, components, trails, search or chapter
	From      string // the view a search began in: components or trails
	Chapter   *Chapter
	Field     string // the subject that is asked for
	Group     *Group
	Results   *Results
	Place     *Place
	Way       *Way
	Current   string
	Start     *Article
	Topic     *Topic
	Item      *Item
	Some      []Item   // the part of the classification an old address asks for
	Elsewhere []*Trail // other routes that pass through this article
}

var pages = func() *template.Template {
	funcs := template.FuncMap{
		"article": func(s Site, id string) string { return s.article(id) },
		"step": func(s Site, id, trail, key string) string {
			return s.article(id) + "?trail=" + url.QueryEscape(trail) + "&step=" + url.QueryEscape(key)
		},
		"fragment": func(s Site, id, fragment string) template.URL {
			return template.URL(s.article(id) + safeFragment(fragment))
		},
		"tile":       plate.Tile,
		"layer":      plate.Layer,
		"field":      func(s Site, title string) string { return s.Catalog + "?group=" + url.QueryEscape(title) },
		"chapterURL": func(s Site, key string) string { return s.chapter(key) },
		"sectionURL": func(s Site, key string) string { return s.chapter(key[:2]) + "#" + key },
		// A chapter's list is its own page in public and a filter of the list elsewhere.
		"topic": func(s Site, key string) string {
			if s.Paths && len(key) == 2 && key[0] >= '0' && key[0] <= '9' {
				return s.chapter(key)
			}
			return s.Topic + url.QueryEscape(key)
		},
		"mode":  func(s Site, name string) string { return s.Catalog + "?view=" + name },
		"short": shortTitle,
		// An index is listed where it belongs and counted apart, here as everywhere.
		"count": func(s *Section) int { return len(s.Articles) - tools(s.Articles) },
		"tools": func(s *Section) int { return tools(s.Articles) },
		"indexes": func(i *Item) (n int) {
			for _, p := range i.Parts {
				n += tools(p.Articles)
			}
			return n
		},
		"hue": func(v view, key string) int { return v.Catalog.Hue(key) },
		"items": func(v view) []Item {
			if v.Some != nil {
				return v.Some
			}
			return v.Catalog.Items()
		},
		"holds":   func(p *Place, s *Section) bool { return p != nil && p.Section == s },
		"within":  func(p *Place, ch *Chapter) bool { return p != nil && p.Chapter == ch },
		"branch":  func(v view, ch *Chapter) branch { return branch{v, ch, false} },
		"join":    strings.Join,
		"enter":   func(s Site, e Entrance) string { return e.Address(s) },
		"stepOf":  stepOf,
		"stepKey": func(t *Trail, id string) string { return id[:8] },
		"glance":  glanceAt,
		"about":   func(v view, s *Subject) map[string]any { return map[string]any{"View": v, "Subject": s} },
		"reads": func(s *Section) (out []*Article) {
			for _, a := range s.Articles {
				if !a.Tool {
					out = append(out, a)
				}
			}
			return out
		},
		"tone":        plate.Tone,
		"cut":         drawCut,
		"railOf":      railOf,
		"railOfJumps": railOfJumps,
		"band":        plate.Band,
		// The machine stands only below the chapters that are about it.
		"mainly": func(title string) bool { return slices.Contains(plate.Main[:], title) },
		// A course writes its lessons behind the name of a section; the menu sets them apart.
		"named": func(s *Section) string { name, _ := lessonRange(s.Title); return name },
		"span":  func(s *Section) string { _, lessons := lessonRange(s.Title); return lessons },

		// beside is what else an article is about, for telling two of one section apart.
		"beside": func(a *Article) (out []string) {
			for _, tag := range a.Tags {
				if len(out) < 3 && !strings.Contains(fold(a.Title), fold(tag)) {
					out = append(out, tag)
				}
			}
			return out
		},
		"dictHit": func(v view, h Hit) map[string]any { return map[string]any{"Site": v.Site, "Hit": h} },
		"dictTo":  func(v view, n *Neighbour) map[string]any { return map[string]any{"Site": v.Site, "N": n} },
	}
	return template.Must(template.New("").Funcs(funcs).ParseFS(templateFiles, "templates/*.html"))
}()

// publicPages are the same templates with those of templates/public over them.
var publicPages = template.Must(template.Must(pages.Clone()).Funcs(publicFuncs).ParseFS(templateFiles, "templates/public/*.html"))

type branch struct {
	View    view
	Chapter *Chapter
	Full    bool // every section with its articles, not just the one being read
}

// safeFragment keeps an anchor an anchor whatever an article contains.
func safeFragment(fragment string) string {
	if fragment == "" || fragment[0] != '#' {
		return ""
	}
	return "#" + url.PathEscape(strings.TrimPrefix(unescape(fragment), "#"))
}
func unescape(text string) string {
	if plain, err := url.PathUnescape(text); err == nil {
		return plain
	}
	return text
}

// shortTitle drops a course prefix that the row already shows as a number.
func shortTitle(a *Article) string {
	if a.Lesson > 0 {
		if _, rest, ok := strings.Cut(a.Title, "｜"); ok {
			return rest
		}
	}
	if a.Short != "" {
		return a.Short
	}
	return a.Title
}

func tools(articles []*Article) (n int) {
	for _, a := range articles {
		if a.Tool {
			n++
		}
	}
	return n
}

func stepOf(t *Trail, id string) string {
	for i, s := range t.Steps {
		if s.ID == id {
			return strconv.Itoa(i + 1)
		}
	}
	return ""
}

func (c *Catalog) view(site Site) view { return view{Catalog: c, Site: site, Counts: c.Counts()} }

// render fills one template. The public site has templates of its own for some
// pieces; the others, and every piece of the signed-in site, are the shared ones.
func render(site Site, name string, data any) (template.HTML, error) {
	set := pages
	if site.Public {
		set = publicPages
	}
	var b bytes.Buffer
	if err := set.ExecuteTemplate(&b, name, data); err != nil {
		return "", err
	}
	return template.HTML(b.String()), nil
}

// Page is one rendered directory page.
type Page struct {
	Title, Description string
	Canonical          string
	Body               template.HTML
	Side               template.HTML
	Results            template.HTML // the results alone, for a page that is already open
	Found              int           // search hits; -1 on other pages
	Subject            string        // the entry of the navigation it belongs to
}

// Request is what an address of the directory asks for.
type Request struct {
	Chapter, View, Query, Group string
	In, Kind, Sort              string // narrow and order the results of a search
	Show                        int    // how many articles of them
}

// Page renders the directory, one chapter, or the results of a search. The
// second value is false for a chapter that does not exist.
func (c *Catalog) Page(site Site, ask Request) (Page, bool, error) {
	v := c.view(site)
	page := Page{Title: "技术目录", Found: -1, Canonical: site.Catalog,
		Description: fmt.Sprintf("%d 章、%d 个小节，按章学习，或直接查一个知识点。", v.Counts.Chapters, v.Counts.Sections)}
	v.Field = ask.Group
	name := "home"
	query := strings.TrimSpace(ask.Query)
	if r := []rune(query); len(r) > 100 {
		query = string(r[:100])
	}
	if ask.View == "components" || ask.View == "trails" {
		v.From = ask.View
	}
	switch {
	case ask.Chapter != "":
		v.Chapter = c.Chapter(ask.Chapter)
		if v.Chapter == nil {
			return page, false, nil
		}
		v.Group = c.GroupOf(v.Chapter)
		v.Topic = c.Topic(v.Chapter.Key)
		v.Item = c.Item(v.Topic)
		v.Mode, name = "chapter", "split"
		page.Title, page.Subject = v.Chapter.Title, c.SubjectOf(v.Chapter)
		page.Description, page.Canonical = v.Chapter.Note, site.chapter(v.Chapter.Key)
	case query != "":
		v.Mode, v.Results, name = "search", c.Search(query), "home"
		c.narrow(site, v.Results, ask)
		page.Title, page.Found = "搜索："+query+" · 技术目录", v.Results.Total()
	case v.From != "":
		v.Mode = v.From
	case ask.View == "tags" && site.Public:
		v.Mode = "tags"
	default:
		v.Mode = "chapters"
		if s := v.Asked(); s != nil {
			page.Title, page.Canonical = s.Title, site.Catalog+"?group="+url.QueryEscape(s.Title)
			page.Description = fmt.Sprintf("%s，%d 章，%d 篇。", s.Title, len(s.Chapters), s.Texts)
			page.Subject = s.Title
		}
	}
	var err error
	if page.Body, err = render(site, name, v); err != nil {
		return page, true, err
	}
	// An emptied search field shows what the directory opens with.
	part := map[string]string{"search": "results", "chapters": "groups", "components": "components", "trails": "trails", "tags": "tags"}[v.Mode]
	if part != "" {
		if page.Results, err = render(site, part, v); err != nil {
			return page, true, err
		}
	}
	// The page of one chapter is the whole width: its own plan stands beside it.
	// So are the subjects, which show the whole of it.
	// No public page of the directory has the tree beside it.
	if (v.Mode == "search" || v.Mode == "components" || v.Mode == "trails") && !site.Public {
		page.Side, err = render(site, "tree", v)
	}
	return page, true, err
}

// Around is everything a page of one article shows about its place.
type Around struct {
	Crumbs, Pager, Side template.HTML
	Known               bool
	Unit                bool     // the article is part of a course that is arranged anew here
	Defaults            []string // the article's own neighbours, whatever route is followed
	Following           bool
}

func (c *Catalog) Around(site Site, id, trail, step string) (Around, error) {
	var out Around
	if c.Empty() {
		return out, nil
	}
	v := c.view(site)
	v.Current, v.Place = id, c.Place(id)
	v.Way = c.Way(id, trail, step)
	if v.Place == nil {
		// A chapter guide belongs to its chapter; anything else has no place yet.
		v.Chapter = c.Guide(id)
		if v.Chapter != nil {
			v.Start = c.First(v.Chapter)
		}
	} else {
		v.Chapter = v.Place.Chapter
	}
	out.Known = v.Chapter != nil
	if v.Chapter != nil {
		if v.Group = c.GroupOf(v.Chapter); v.Group != nil {
			out.Unit = v.Group.Unit()
		}
	}
	out.Following = v.Way != nil && v.Way.Kind == "trail"
	for _, t := range c.TrailsWith(id) {
		if v.Way == nil || v.Way.Trail != t {
			v.Elsewhere = append(v.Elsewhere, t)
		}
	}
	if own := c.Way(id, "", ""); own != nil {
		for _, n := range []*Neighbour{own.Prev, own.Next} {
			if n != nil {
				out.Defaults = append(out.Defaults, n.Article.ID)
			}
		}
	}
	var err error
	if out.Crumbs, err = render(site, "crumbs", v); err != nil {
		return out, err
	}
	if out.Pager, err = render(site, "pager", v); err != nil {
		return out, err
	}
	out.Side, err = render(site, "tree", v)
	return out, err
}

// Branch renders the sections and articles of one chapter for the tree.
func (c *Catalog) Branch(site Site, key string) (template.HTML, bool, error) {
	chapter := c.Chapter(key)
	if chapter == nil {
		return "", false, nil
	}
	body, err := render(site, "branch", branch{View: c.view(site), Chapter: chapter, Full: true})
	return body, true, err
}

var anchorID = regexp.MustCompile(` id="([^"]+)"`)

// Anchors lists the places inside a rendered article that a link can reach.
func Anchors(body string) []string {
	var ids []string
	for _, m := range anchorID.FindAllStringSubmatch(body, -1) {
		ids = append(ids, html.UnescapeString(m[1]))
	}
	return ids
}

// AnchorName is the anchor a link's fragment asks for.
func AnchorName(fragment string) string { return unescape(strings.TrimPrefix(fragment, "#")) }
