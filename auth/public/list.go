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
	pageSize  = 24 // articles on one page of a plain list
	freshSize = 9

	// Said above the classification when the site has no description of its own.
	motto = "从 Linux、Go 写到 GPU 集群和推理服务，按章整理，随时能查。"
)

type listPage struct {
	Tag          string
	Latest       bool
	Browse       *catalog.Browse
	Documents    []content.PublicSummary
	Rows         []listRow // one page of the documents
	Fresh        []listRow // the newest articles, below the classification
	Older, Newer string
	Page, Pages  int
}

// listRow is an article with the chapter it belongs to.
type listRow struct {
	content.PublicSummary
	Place string
	Hue   int
}

func (l library) row(d content.PublicSummary) listRow {
	row := listRow{PublicSummary: d}
	if p := l.directory.Place(d.ID); p != nil {
		row.Place, row.Hue = p.Chapter.Title, l.directory.Hue(p.Chapter.Key)
	}
	return row
}

// list is the front page. With a directory it shows every topic on its own;
// without one, or on request, the articles in the order they were published.
func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	q := r.URL.Query()
	view := &listPage{Tag: strings.TrimSpace(q.Get("tag")), Latest: q.Get("view") == "latest"}
	if len([]rune(view.Tag)) > 64 {
		view.Tag = ""
	}
	topic, directory := strings.TrimSpace(q.Get("topic")), !index.directory.Empty()
	canonical, title := "/blog/", h.site.Title
	switch {
	case view.Tag != "":
		view.Latest = false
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
	case view.Latest || !directory:
		view.Latest, view.Documents = true, slices.DeleteFunc(slices.Clone(index.Documents), func(d content.PublicSummary) bool { return directory && index.aside[d.ID] })
		if directory {
			canonical, title = "/blog/?view=latest", "最新文章 · "+h.site.Title
		}
	default:
		own := site
		own.Name, own.Motto = h.site.Title, h.site.Description
		if own.Motto == "" && index.about != nil {
			own.Motto = index.about.Description
		}
		if own.Motto == "" {
			own.Motto = motto
		}
		browse, found, err := index.directory.Browse(own, topic)
		if err != nil || !found {
			h.notFound(w, index.about)
			return
		}
		if t := index.directory.Topic(topic); t != nil && t.Chapter != nil {
			http.Redirect(w, r, catalogPath+topic+"/", http.StatusMovedPermanently)
			return
		}
		view.Browse = &browse
		if browse.Front && topic == "" {
			for _, d := range index.Documents {
				if !index.aside[d.ID] && len(view.Fresh) < freshSize {
					view.Fresh = append(view.Fresh, index.row(d))
				}
			}
		}
		if topic != "" {
			canonical, title = "/blog/?topic="+url.QueryEscape(topic), browse.Title+" · "+h.site.Title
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
			} else if directory {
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
		view.Page, view.Pages = n, last
		for _, d := range view.Documents[(n-1)*pageSize : min(n*pageSize, len(view.Documents))] {
			view.Rows = append(view.Rows, index.row(d))
		}
	}
	description := h.site.Description
	if description == "" && index.about != nil {
		description = index.about.Description
	}
	h.render(w, http.StatusOK, "list", page{Site: h.site, Title: title, Description: description, Section: "articles",
		Canonical: canonical, Type: "website", List: view, About: index.about})
}
