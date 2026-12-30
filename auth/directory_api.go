package main

import (
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"asher.space/auth/catalog"
	"asher.space/auth/content"
)

// The signed-in site shows the same directory as the public one, computed from
// everything that is published rather than from what is public.
var memberSite = catalog.Site{Article: "/articles/", Catalog: "/catalog/", Tree: "/api/catalog/tree/", List: "/articles/", Topic: "/articles/?topic=", Latest: "/articles/?view=latest"}

const directoryTTL = 10 * time.Second

type directoryAPI struct {
	store  *content.Store
	usage  *content.Usage
	off    func(string) bool
	mu     sync.Mutex
	cached *catalog.Catalog
	built  time.Time

	shelved    *catalog.Catalog
	shelfCache *content.Shelf
}

func (d *directoryAPI) catalog() (*catalog.Catalog, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.cached != nil && time.Since(d.built) < directoryTTL {
		return d.cached, nil
	}
	index, err := d.store.BuildPublishedIndex()
	if err != nil {
		return nil, err
	}
	docs := make([]catalog.Doc, 0, len(index.Documents))
	for _, doc := range index.Documents {
		docs = append(docs, catalog.Doc{ID: doc.ID, Title: doc.Title, Description: doc.Description, Category: doc.Category, Tags: doc.Tags, Source: doc.Structure, Minutes: doc.ReadingMinutes, Cut: doc.Cut})
	}
	d.cached, d.built = catalog.Build(docs).Without(d.off), time.Now()
	return d.cached, nil
}

func (d *directoryAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		respondCode(w, http.StatusMethodNotAllowed, "", "请求方式无效。")
		return
	}
	if r.URL.Path == "/api/catalog/check" {
		d.check(w)
		return
	}
	c, err := d.catalog()
	if err != nil {
		respondCode(w, http.StatusServiceUnavailable, "", "目录暂时无法读取，请稍后重试。")
		return
	}
	q := r.URL.Query()
	path := strings.TrimPrefix(r.URL.Path, "/api/catalog/")
	switch {
	case strings.HasPrefix(path, "tree/"):
		key, show := strings.Trim(strings.TrimPrefix(path, "tree/"), "/"), c.Branch
		if name, menu := strings.CutPrefix(key, "menu/"); menu {
			key, show = name, c.Cascade
		}
		body, found, err := show(memberSite, key)
		if err != nil || !found {
			respondCode(w, http.StatusNotFound, "", "没有这一章。")
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(body))
	case path == "page":
		page, found, err := c.Page(memberSite, catalog.Request{Chapter: q.Get("chapter"), View: q.Get("view"), Query: q.Get("q"), Group: q.Get("group"), In: q.Get("in"), Kind: q.Get("kind"), Sort: q.Get("sort"), Show: atoi(q.Get("show"))})
		if err != nil {
			log.Printf("directory page: %v", err)
			respondCode(w, http.StatusInternalServerError, "", "目录暂时无法显示。")
			return
		}
		if c.Empty() || !found {
			respondCode(w, http.StatusNotFound, "", "没有这一章，可能已经改名。")
			return
		}
		respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"title": page.Title, "body": page.Body, "results": page.Results, "side": page.Side}})
	case path == "menu":
		menu, err := c.Menu(memberSite)
		if err != nil || c.Empty() {
			respondCode(w, http.StatusNotFound, "", "还没有目录。")
			return
		}
		respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"menu": menu, "revision": c.Revision}})
	case path == "browse":
		page, found, err := c.Browse(memberSite, q.Get("topic"))
		if err != nil || c.Empty() || !found {
			respondCode(w, http.StatusNotFound, "", "没有这个分类，可能已经改名。")
			return
		}
		respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"title": page.Title, "body": page.Body, "front": page.Front}})
	case path == "around":
		around, err := c.Around(memberSite, q.Get("id"), q.Get("trail"), q.Get("step"))
		if err != nil {
			log.Printf("directory place: %v", err)
			respondCode(w, http.StatusInternalServerError, "", "位置暂时无法显示。")
			return
		}
		respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"known": around.Known, "crumbs": around.Crumbs, "pager": around.Pager,
			"side": around.Side, "defaults": append([]string{}, around.Defaults...), "following": around.Following, "unit": around.Unit}})
	default:
		respondCode(w, http.StatusNotFound, "", "页面不存在。")
	}
}

// shelf hands the article list its grouping. Without a directory there is none.
func (d *directoryAPI) shelf() *content.Shelf {
	c, err := d.catalog()
	if err != nil || c.Empty() {
		return nil
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.shelved != c {
		d.shelved, d.shelfCache = c, shelfOf(c)
	}
	return d.shelfCache
}

func shelfOf(c *catalog.Catalog) *content.Shelf {
	s := &content.Shelf{Places: map[string]content.Place{}, Aside: map[string]bool{}}
	for _, id := range c.Aside() {
		s.Aside[id] = true
	}
	rank := 0
	for _, group := range c.Groups {
		for _, chapter := range group.Chapters {
			for _, section := range chapter.Sections {
				for _, article := range section.Articles {
					rank++
					if _, known := s.Places[article.ID]; !known && !article.Tool {
						s.Places[article.ID] = content.Place{Rank: rank, Division: group.Division, Topic: group.Title, Chapter: chapter.Key, ChapterTitle: chapter.Title,
							Section: section.Key, SectionTitle: section.Title, Short: article.Short}
					}
				}
			}
		}
	}
	return s
}

func atoi(text string) int { n, _ := strconv.Atoi(text); return n }
