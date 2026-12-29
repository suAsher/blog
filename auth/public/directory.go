package public

import (
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"asher.space/auth/catalog"
	"asher.space/auth/content"
)

const catalogPath = "/blog/catalog/"

var site = catalog.Site{Public: true, Article: "/blog/", Catalog: catalogPath, Paths: true, Tree: catalogPath + "tree/", List: "/blog/", Topic: "/blog/?topic=", Latest: "/blog/?view=latest", Feed: "/feed.xml"}

func directoryDocs(documents []content.PublicSummary) []catalog.Doc {
	docs := make([]catalog.Doc, 0, len(documents))
	for _, d := range documents {
		docs = append(docs, catalog.Doc{ID: d.ID, Title: d.Title, Description: d.Description, Category: d.Category, Tags: d.Tags, Source: d.Structure})
	}
	return docs
}

// directory answers everything below /blog/catalog/: the directory itself, one
// page per chapter, and the branches the side tree loads when it is opened.
func (h *Handler) directory(w http.ResponseWriter, r *http.Request, rest string) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	if index.directory.Empty() {
		h.notFound(w, index.about)
		return
	}
	if key, ok := strings.CutPrefix(rest, "tree/"); ok {
		body, found, err := index.directory.Branch(site, strings.TrimSuffix(key, "/"))
		if err != nil || !found {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=300")
		w.Header().Set("X-Robots-Tag", "noindex")
		_, _ = w.Write([]byte(body))
		return
	}
	q := r.URL.Query()
	answer, found, err := index.directory.Page(site, catalog.Request{Chapter: strings.TrimSuffix(rest, "/"), View: q.Get("view"), Query: q.Get("q"), Group: q.Get("group"), In: q.Get("in"), Kind: q.Get("kind"), Sort: q.Get("sort"), Show: atoi(q.Get("show"))})
	if err != nil {
		log.Printf("directory failed: %v", err)
		http.Error(w, "page unavailable", http.StatusInternalServerError)
		return
	}
	if !found {
		h.notFound(w, index.about)
		return
	}
	if rest != "" && !strings.HasSuffix(rest, "/") {
		http.Redirect(w, r, catalogPath+rest+"/", http.StatusMovedPermanently)
		return
	}
	switch {
	case q.Get("part") != "":
	case answer.Found > 0:
		h.count(r, "目录搜索，有结果")
	case answer.Found == 0:
		h.count(r, "目录搜索，没找到")
	case rest != "":
		h.count(r, "打开分章页")
	default:
		h.count(r, "打开技术目录")
	}
	if answer.Found >= 0 {
		w.Header().Set("X-Robots-Tag", "noindex, follow")
	}
	if q.Get("part") == "levels" {
		sheet, err := index.directory.Sheet(site)
		if err != nil {
			http.Error(w, "unavailable", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=300")
		w.Header().Set("X-Robots-Tag", "noindex")
		_, _ = w.Write(sheet)
		return
	}
	if q.Get("part") == "body" {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=60")
		_, _ = w.Write([]byte(answer.Results))
		return
	}
	back := ""
	if answer.Canonical != catalogPath {
		back = catalogPath
	}
	h.render(w, http.StatusOK, "directory", page{Site: h.site, Title: answer.Title + " · " + h.site.Title, Description: answer.Description,
		Canonical: answer.Canonical, Type: "website", About: index.about, Directory: &answer, Section: "catalog", Back: back})
}

var (
	lastParagraph = regexp.MustCompile(`(?s)(?:<hr>\s*)?(?:<span[^>]*></span>\s*)?<p(?: [^>]*)?>((?:[^<]|<(?:a|/a|span|/span|strong|/strong|em|/em)[ >][^<]*|</(?:a|span|strong|em)>)*)</p>\s*$`)
	paragraphLink = regexp.MustCompile(`<a href="(?:https?://[^/"]+)?/blog/([a-f0-9]{32})/">(?:<[^>]+>)*\s*(上一|下一)[节篇课]`)
	anyLink       = regexp.MustCompile(`<a `)
)

// dropOwnPager removes a hand-written last line of "上一节 · 下一节" when it says
// exactly what the page's own reading links say. Anything that differs stays:
// it may belong to another route. The stored article and the feed keep it.
func dropOwnPager(body string, neighbours []string) string {
	at := lastParagraph.FindStringSubmatchIndex(body)
	if at == nil || len(neighbours) == 0 {
		return body
	}
	links := paragraphLink.FindAllStringSubmatch(body[at[2]:at[3]], -1)
	if len(links) != len(neighbours) || len(links) != len(anyLink.FindAllString(body[at[2]:at[3]], -1)) {
		return body
	}
	for i, m := range links {
		if m[1] != neighbours[i] {
			return body
		}
	}
	return body[:at[0]]
}

var (
	backLine  = regexp.MustCompile(`(?s)^\s*(?:<span[^>]*></span>\s*)?<p(?: [^>]*)?><a [^>]*>(?:返回|回到)(?:分章目录|技术栈索引)[^<]*</a>[^<]*</p>`)
	backTail  = regexp.MustCompile(`(?s)(?:<hr>\s*)?(?:<span[^>]*></span>\s*)?<p(?: [^>]*)?><a [^>]*>(?:返回|回到)(?:分章目录|技术栈索引)[^<]*</a>[^<]*</p>\s*$`)
	courseRun = regexp.MustCompile(`<blockquote>(\s*(?:<span[^>]*></span>\s*)?<p(?: [^>]*)?>第 \d+ 章 · [^<]*<code>[^<]*</code></p>\s*</blockquote>)`)
)

// quietNav takes out the lines that lead back to the directory: the page shows
// them already. The line naming a lesson's chapter and command stays, smaller.
func quietNav(body string) string {
	body = backTail.ReplaceAllString(backLine.ReplaceAllString(body, ""), "")
	return courseRun.ReplaceAllString(body, `<blockquote class="run-line">$1`)
}

func atoi(text string) int { n, _ := strconv.Atoi(text); return n }
