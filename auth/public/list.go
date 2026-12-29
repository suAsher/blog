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

const pageSize = 24 // articles on one page of a plain list

type listPage struct {
	Tag          string
	Topic        *catalog.Browse // a part of the classification an old address asks for
	Front        *frontPage
	Documents    []content.PublicSummary
	Rows         []listRow // one page of the documents
	Guides       []listRow // indexes and guides with the same tag, counted apart
	Total        int
	Older, Newer string
	Page, Pages  int
}

// listRow is an article with the chapter it belongs to.
type listRow struct {
	content.PublicSummary
	Place, Address string
}

func (l library) row(d content.PublicSummary) listRow {
	row := listRow{PublicSummary: d}
	if p := l.directory.Place(d.ID); p != nil {
		row.Place, row.Address = p.Chapter.Title, catalogPath+p.Chapter.Key+"/"
	}
	return row
}

// list is the front page; on request it is the articles by their time or by one
// tag. A site without a directory shows them below its front.
func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	q := r.URL.Query()
	view := &listPage{Tag: strings.TrimSpace(q.Get("tag"))}
	if len([]rune(view.Tag)) > 64 {
		view.Tag = ""
	}
	topic, directory := strings.TrimSpace(q.Get("topic")), !index.directory.Empty()
	latest, section := q.Get("view") == "latest", ""
	canonical, title, description := "/blog/", h.site.Title, h.site.Description
	if description == "" && index.about != nil {
		description = index.about.Description
	}
	if description == "" {
		description = summary
	}
	switch {
	case view.Tag != "":
		for _, d := range index.Documents {
			if slices.ContainsFunc(d.Tags, func(t string) bool { return strings.EqualFold(t, view.Tag) }) {
				view.Documents = append(view.Documents, d)
			}
		}
		if len(view.Documents) == 0 {
			h.notFound(w, index.about)
			return
		}
		// The list of tags counts articles; what only leads to them stands apart.
		aside := func(d content.PublicSummary) bool { return directory && index.directory.Place(d.ID) == nil }
		if texts := slices.DeleteFunc(slices.Clone(view.Documents), aside); len(texts) > 0 {
			for _, d := range view.Documents {
				if aside(d) {
					view.Guides = append(view.Guides, index.row(d))
				}
			}
			view.Documents = texts
		}
		canonical, title = "/blog/?tag="+url.QueryEscape(view.Tag), "标签："+view.Tag+" · "+h.site.Title
		section, description = "catalog", "带「"+view.Tag+"」标签的文章。"
	case latest || !directory:
		view.Documents = slices.DeleteFunc(slices.Clone(index.Documents), func(d content.PublicSummary) bool { return directory && index.aside[d.ID] })
		if !latest {
			view.Front = index.front
		} else if section = "latest"; directory {
			canonical, title = "/blog/?view=latest", "最近发布 · "+h.site.Title
			description = "新的在前，不含索引和导读。"
		}
	case topic == "":
		view.Front = index.front
	default:
		browse, found, err := index.directory.Browse(site, topic)
		if err != nil || !found {
			h.notFound(w, index.about)
			return
		}
		if t := index.directory.Topic(topic); t != nil && t.Chapter != nil {
			http.Redirect(w, r, catalogPath+topic+"/", http.StatusMovedPermanently)
			return
		}
		view.Topic, section = &browse, "catalog"
		canonical, title = "/blog/?topic="+url.QueryEscape(topic), browse.Title+" · "+h.site.Title
	}
	if view.Documents != nil {
		n, _ := strconv.Atoi(q.Get("page"))
		last := max(1, (len(view.Documents)+pageSize-1)/pageSize)
		n = min(max(n, 1), last)
		link := func(n int) string {
			to := url.Values{}
			if view.Tag != "" {
				to.Set("tag", view.Tag)
			} else if latest && directory {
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
		view.Page, view.Pages, view.Total = n, last, len(view.Documents)
		if n > 1 {
			view.Guides = nil
		}
		for _, d := range view.Documents[(n-1)*pageSize : min(n*pageSize, len(view.Documents))] {
			view.Rows = append(view.Rows, index.row(d))
		}
	}
	back := ""
	if view.Tag != "" && directory {
		back = catalogPath
	}
	h.render(w, http.StatusOK, "list", page{Site: h.site, Back: back, Title: title, Description: description, Section: section, Front: view.Front != nil,
		Canonical: canonical, Type: "website", List: view, About: index.about})
}
