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

const pageSize = 40 // articles on one page of a plain list

type listPage struct {
	Tag          string
	Latest       bool
	Browse       *catalog.Browse
	Documents    []content.PublicSummary
	Older, Newer string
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
		browse, found, err := index.directory.Browse(site, topic)
		if err != nil || !found {
			h.notFound(w, index.about)
			return
		}
		if browse.Leaf {
			http.Redirect(w, r, catalogPath+topic+"/", http.StatusMovedPermanently)
			return
		}
		view.Browse = &browse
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
		view.Documents = view.Documents[(n-1)*pageSize : min(n*pageSize, len(view.Documents))]
	}
	division := ""
	if view.Browse != nil {
		division = view.Browse.Division
	}
	description := h.site.Description
	if description == "" && index.about != nil {
		description = index.about.Description
	}
	h.render(w, http.StatusOK, "list", page{Site: h.site, Title: title, Description: description, Section: "articles",
		Canonical: canonical, Type: "website", List: view, About: index.about, Topic: division})
}
