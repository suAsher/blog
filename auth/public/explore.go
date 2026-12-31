package public

import (
	"encoding/json"
	"net/http"
	"slices"
	"sort"
	"strings"

	"asher.space/auth/catalog"
	"asher.space/auth/content"
)

const (
	learnPath = "/blog/learn/"
	mePath    = "/blog/me/"
	graphPath = "/blog/graph/"
	graphMost = 300 // points the drawing can carry at once
)

// explorePage holds what the pages for learning, for one's own reading and for
// looking around show. Everything in it is public; what a reader has read stays
// in the browser and is filled in there.
type explorePage struct {
	Courses, Routes []catalog.Route
	Shelves         []catalog.Shelf
	Tags            []catalog.Tag
	Nodes, Links    int
}

func (index library) explore() *explorePage {
	view := &explorePage{Courses: index.directory.Courses(site), Routes: index.directory.Routes(site), Shelves: index.directory.Shelves(site), Tags: index.directory.Tags()}
	view.Nodes, view.Links = len(index.graph.Nodes), len(index.graph.Edges)
	return view
}

// graphOf leaves out the indexes and guides: they are linked with everything,
// and would hide how the articles hang together.
func (h *Handler) graphOf(index library) content.GraphData {
	shown := map[string]bool{}
	for _, d := range index.Documents {
		if !index.aside[d.ID] {
			shown[d.ID] = true
		}
	}
	graph, err := h.store.PublicGraph(shown)
	if err != nil {
		return content.GraphData{}
	}
	return graph
}

type graphPoint struct {
	ID    string   `json:"id"`
	Title string   `json:"title"`
	Tags  []string `json:"tags"` // the chapter, which gives the point its colour
	Kind  string   `json:"kind"`
}

// graphData answers one chapter with its neighbours, or the best connected
// articles of all.
func (h *Handler) graphData(w http.ResponseWriter, r *http.Request, index library) {
	chapter := r.URL.Query().Get("chapter")
	place := func(id string) string {
		if p := index.directory.Place(id); p != nil {
			return p.Chapter.Key
		}
		return ""
	}
	degree, own := map[string]int{}, map[string]bool{}
	for _, e := range index.graph.Edges {
		degree[e.Source]++
		degree[e.Target]++
	}
	nodes := []content.GraphNode{}
	for _, n := range index.graph.Nodes {
		if chapter != "" && place(n.ID) == chapter {
			own[n.ID] = true
		}
	}
	near := map[string]bool{}
	for _, e := range index.graph.Edges {
		if own[e.Source] || own[e.Target] {
			near[e.Source], near[e.Target] = true, true
		}
	}
	for _, n := range index.graph.Nodes {
		if chapter == "" && degree[n.ID] > 0 || own[n.ID] || near[n.ID] {
			nodes = append(nodes, n)
		}
	}
	sort.SliceStable(nodes, func(i, j int) bool {
		a, b := nodes[i], nodes[j]
		return own[a.ID] && !own[b.ID] || own[a.ID] == own[b.ID] && degree[a.ID] > degree[b.ID]
	})
	total := len(nodes)
	nodes = nodes[:min(total, graphMost)]
	points, drawn, lines := []graphPoint{}, map[string]bool{}, []content.GraphEdge{}
	for _, n := range nodes {
		drawn[n.ID] = true
		title := n.Title
		if p := index.directory.Place(n.ID); p != nil {
			points = append(points, graphPoint{n.ID, title, []string{p.Chapter.Title}, "article"})
			continue
		}
		points = append(points, graphPoint{n.ID, title, []string{}, "article"})
	}
	for _, e := range index.graph.Edges {
		if drawn[e.Source] && drawn[e.Target] {
			lines = append(lines, e)
		}
	}
	h.json(w, map[string]any{"nodes": points, "edges": lines, "totalNodes": total, "totalEdges": len(lines), "truncated": total > len(nodes)})
}

func (h *Handler) json(w http.ResponseWriter, value any) {
	data, err := json.Marshal(value)
	if err != nil {
		http.Error(w, "unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "private, no-cache")
	w.Header().Set("Vary", "Cookie")
	w.Header().Set("X-Robots-Tag", "noindex")
	_, _ = w.Write(data)
}

// titles name the articles in a reader's own record, which knows only numbers.
func (h *Handler) titles(w http.ResponseWriter, index library) {
	out := map[string][2]string{}
	for _, d := range index.Documents {
		chapter := ""
		if p := index.directory.Place(d.ID); p != nil {
			chapter = p.Chapter.Title
		}
		out[d.ID] = [2]string{d.Title, chapter}
	}
	h.json(w, out)
}

// explore answers the three pages and what their scripts ask for.
func (h *Handler) explore(w http.ResponseWriter, r *http.Request) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	if index.directory.Empty() && !strings.HasPrefix(r.URL.Path, mePath) {
		h.notFound(w, index.about)
		return
	}
	at := page{Site: h.site, About: index.about, Type: "website", Explore: index.explore(), Canonical: r.URL.Path}
	name := ""
	switch r.URL.Path {
	case mePath + "titles.json":
		h.titles(w, index)
		return
	case graphPath + "data.json":
		h.graphData(w, r, index)
		return
	case learnPath:
		name, at.Section = "learn", "learn"
		at.Title, at.Description = "学习 · "+h.site.Title, "按编号从头学 Go 和 Python，按一件事读几篇，或者一章一章地读，读到哪里会记住。"
	case mePath:
		name, at.Section = "me", "me"
		at.Title, at.Description = "我的阅读 · "+h.site.Title, "接着上次读，收藏，批注和读过的文章，只存在自己的浏览器里。"
		w.Header().Set("X-Robots-Tag", "noindex, follow")
	case graphPath:
		if at.Explore.Nodes == 0 {
			h.notFound(w, index.about)
			return
		}
		name, at.Section, at.Back = "graph", "catalog", catalogPath
		at.Title, at.Description = "知识星图 · "+h.site.Title, "一个点是一篇文章，连线是正文里真实的引用。"
	default:
		h.notFound(w, index.about)
		return
	}
	h.count(r, map[string]string{"learn": "打开学习页", "me": "打开我的阅读", "graph": "打开知识星图"}[name])
	h.render(w, http.StatusOK, name, at)
}

func explores(path string) bool {
	return slices.ContainsFunc([]string{learnPath, mePath, graphPath}, func(at string) bool { return strings.HasPrefix(path, at) })
}
