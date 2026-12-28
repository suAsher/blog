package public

import (
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"asher.space/auth/catalog"
	"asher.space/auth/content"
)

const (
	pageSize  = 40 // articles on one page of a plain list
	topicSize = 4  // articles that introduce a topic on the front page
	shelfSize = 6  // articles that introduce a chapter on a topic's page
)

type listPage struct {
	Tag, Topic   string
	Latest       bool
	Tabs         []listTab
	Shelves      []listShelf
	Documents    []content.PublicSummary
	Older, Newer string
}

type listTab struct {
	Name, URL string
	Current   bool
}

// listShelf is a heading with a few articles under it and a way to the rest.
type listShelf struct {
	Title, URL string
	Chapters   []listTab
	Documents  []content.PublicSummary
}

func topicURL(title string) string { return "/blog/?topic=" + url.QueryEscape(title) }

// list is the front page. With a directory it shows every topic on its own;
// without one, or on request, the articles in the order they were published.
func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	q := r.URL.Query()
	view := &listPage{Tag: strings.TrimSpace(q.Get("tag")), Topic: strings.TrimSpace(q.Get("topic")), Latest: q.Get("view") == "latest"}
	if len([]rune(view.Tag)) > 64 {
		view.Tag = ""
	}
	groups := index.directory.Groups
	known := make(map[string]content.PublicSummary, len(index.Documents))
	for _, d := range index.Documents {
		known[d.ID] = d
	}
	canonical, title := "/blog/", h.site.Title
	switch {
	case view.Tag != "":
		view.Topic, view.Latest = "", false
		for _, d := range index.Documents {
			if slices.ContainsFunc(d.Tags, func(t string) bool { return strings.EqualFold(t, view.Tag) }) {
				view.Documents = append(view.Documents, d)
			}
		}
		if len(view.Documents) == 0 {
			h.notFound(w, index.about)
			return
		}
		canonical, title = "/blog/?tag="+url.QueryEscape(view.Tag), "标签："+view.Tag+" · "+h.site.Title
	case view.Topic != "":
		at := slices.IndexFunc(groups, func(g *catalog.Group) bool { return g.Title == view.Topic })
		if at < 0 {
			h.notFound(w, index.about)
			return
		}
		view.Latest = false
		for _, chapter := range groups[at].Chapters {
			view.Shelves = append(view.Shelves, listShelf{Title: chapter.Title, URL: catalogPath + chapter.Key + "/", Documents: opening(chapter, known)})
		}
		canonical, title = topicURL(view.Topic), view.Topic+" · "+h.site.Title
	case view.Latest || len(groups) == 0:
		view.Latest, view.Documents = true, index.Documents
		if len(groups) > 0 {
			canonical, title = "/blog/?view=latest", "最新文章 · "+h.site.Title
		}
	default:
		for _, group := range groups {
			shelf := listShelf{Title: group.Title, URL: topicURL(group.Title), Documents: newest(index, group)}
			for _, chapter := range group.Chapters {
				shelf.Chapters = append(shelf.Chapters, listTab{Name: chapter.Title, URL: catalogPath + chapter.Key + "/"})
			}
			view.Shelves = append(view.Shelves, shelf)
		}
	}
	if view.Documents != nil {
		n, _ := strconv.Atoi(q.Get("page"))
		last := max(1, (len(view.Documents)+pageSize-1)/pageSize)
		n = min(max(n, 1), last)
		link := func(n int) string {
			to := url.Values{}
			if view.Tag != "" {
				to.Set("tag", view.Tag)
			} else if len(groups) > 0 {
				to.Set("view", "latest")
			}
			if n > 1 {
				to.Set("page", strconv.Itoa(n))
			}
			if len(to) == 0 {
				return "/blog/"
			}
			return "/blog/?" + to.Encode()
		}
		if n > 1 {
			view.Newer, canonical = link(n-1), link(n)
		}
		if n < last {
			view.Older = link(n + 1)
		}
		view.Documents = view.Documents[(n-1)*pageSize : min(n*pageSize, len(view.Documents))]
	}
	if len(groups) > 0 {
		view.Tabs = append(view.Tabs, listTab{"总览", "/blog/", view.Tag == "" && view.Topic == "" && !view.Latest})
		for _, g := range groups {
			view.Tabs = append(view.Tabs, listTab{g.Title, topicURL(g.Title), g.Title == view.Topic})
		}
		view.Tabs = append(view.Tabs, listTab{"最新", "/blog/?view=latest", view.Latest})
	}
	description := h.site.Description
	if description == "" && index.about != nil {
		description = index.about.Description
	}
	h.render(w, http.StatusOK, "list", page{Site: h.site, Title: title, Description: description, Section: "articles",
		Canonical: canonical, Type: "website", List: view, About: index.about})
}

// opening is how a chapter begins, in reading order.
func opening(chapter *catalog.Chapter, known map[string]content.PublicSummary) []content.PublicSummary {
	var out []content.PublicSummary
	for _, section := range chapter.Sections {
		for _, a := range section.Articles {
			if d, ok := known[a.ID]; ok && !a.Tool && len(out) < shelfSize {
				out = append(out, d)
			}
		}
	}
	return out
}

// newest takes the latest articles of a topic, one chapter after the other, so
// that a long course does not fill its topic alone.
func newest(index library, group *catalog.Group) []content.PublicSummary {
	rows := make([][]content.PublicSummary, len(group.Chapters))
	for _, d := range index.Documents {
		p := index.directory.Place(d.ID)
		if p == nil || index.directory.IsIndex(d.ID) {
			continue
		}
		if at := slices.Index(group.Chapters, p.Chapter); at >= 0 && len(rows[at]) < topicSize {
			rows[at] = append(rows[at], d)
		}
	}
	var out []content.PublicSummary
	for round := 0; round < topicSize; round++ {
		for _, row := range rows {
			if round < len(row) && len(out) < topicSize {
				out = append(out, row[round])
			}
		}
	}
	return out
}
