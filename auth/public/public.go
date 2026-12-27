// Package public serves the anonymous, indexable part of the site: public
// article pages, the article index, RSS, sitemap and robots.txt. Every page is
// rendered on the server so readers and crawlers need no JavaScript; one small
// script only remembers a light or dark appearance.
package public

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/xml"
	"fmt"
	"html/template"
	"io"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"asher.space/auth/content"
)

//go:embed templates/*.html style.css theme.js
var files embed.FS

const (
	cacheTTL    = 30 * time.Second
	visibleTags = 8  // the next ones fold into a disclosure
	listedTags  = 30 // rarer ones are reached from their articles
	shownTags   = 3  // on an article's cover
	minContents = 3  // shorter articles need no table of contents
)

// Site describes the public identity used in pages, feeds and share cards.
type Site struct {
	Origin      string // https://example.com, no trailing slash
	Title       string
	Description string
	Author      string
	Language    string
}

type Handler struct {
	store *content.Store
	site  Site
	pages *template.Template
	css   []byte
	theme []byte
	now   func() time.Time

	mu     sync.Mutex
	cached catalog
	valid  bool
}

// catalog is the public index with the author's page set apart.
type catalog struct {
	content.PublicIndex
	about *content.PublicSummary
}

func New(store *content.Store, site Site) *Handler {
	if site.Title == "" {
		site.Title = "asher · 知识空间"
	}
	if site.Language == "" {
		site.Language = "zh-CN"
	}
	site.Origin = strings.TrimRight(site.Origin, "/")
	css, _ := files.ReadFile("style.css")
	theme, _ := files.ReadFile("theme.js")
	// Addresses change with the content, so caches never mix two versions.
	versioned := func(path string, data []byte) string {
		return path + "?v=" + fmt.Sprintf("%x", sha256.Sum256(data))[:12]
	}
	style, script := versioned("/blog/style.css", css), versioned("/blog/theme.js", theme)
	funcs := template.FuncMap{
		"lead":      lead,
		"styleURL":  func() string { return style },
		"scriptURL": func() string { return script },
		"readerURL": func(name string) string { return readerPath + name },
		"reader":    func() readerBuild { return reader },
		"safe":      func(value string) template.HTML { return template.HTML(value) },
		"abs":       func(path string) string { return site.Origin + path },
		"tagURL": func(tag string) string {
			return "/blog/?tag=" + url.QueryEscape(tag)
		},
		"top": func(tags []string) []string { return tags[:min(len(tags), shownTags)] },
	}
	pages := template.Must(template.New("").Funcs(funcs).ParseFS(files, "templates/*.html"))
	return &Handler{store: store, site: site, pages: pages, css: css, theme: theme, now: time.Now}
}

// Matches reports whether a path belongs to the public site.
func Matches(path string) bool {
	return path == "/blog" || strings.HasPrefix(path, "/blog/") || path == "/feed.xml" ||
		path == "/sitemap.xml" || path == "/robots.txt"
}

func (h *Handler) index() (catalog, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.valid && h.now().Sub(h.cached.Built) < cacheTTL {
		return h.cached, nil
	}
	built, err := h.store.BuildPublicIndex()
	if err != nil {
		return catalog{}, err
	}
	index := catalog{PublicIndex: built}
	index.about, index.Documents = takeAbout(built.Documents)
	h.cached, h.valid = index, true
	return index, nil
}

// Invalidate drops the cached index, e.g. right after a publish.
func (h *Handler) Invalidate() {
	h.mu.Lock()
	h.valid = false
	h.mu.Unlock()
}

func publicSet(index catalog) map[string]bool {
	set := make(map[string]bool, len(index.Documents)+1)
	if index.about != nil {
		set[index.about.ID] = true
	}
	for _, d := range index.Documents {
		set[d.ID] = true
	}
	return set
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	header := w.Header()
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	header.Set("X-Frame-Options", "DENY")
	// The only script is the site's own appearance switch; pages work without it.
	header.Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	path := r.URL.Path
	switch {
	case path == "/robots.txt":
		h.robots(w)
	case path == "/blog":
		http.Redirect(w, r, "/blog/", http.StatusMovedPermanently)
	case path == "/blog/style.css":
		header.Set("Content-Type", "text/css; charset=utf-8")
		header.Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write(h.css)
	case path == "/blog/theme.js":
		header.Set("Content-Type", "text/javascript; charset=utf-8")
		header.Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write(h.theme)
	case strings.HasPrefix(path, readerPath):
		h.readerAsset(w, path)
	case path == diagramPath && reader.Diagram != "":
		h.diagramPage(w)
	case path == "/blog/":
		h.list(w, r)
	case path == "/blog/about":
		http.Redirect(w, r, "/blog/about/", http.StatusMovedPermanently)
	case path == "/blog/about/":
		h.aboutPage(w)
	case path == "/feed.xml":
		h.feed(w)
	case path == "/sitemap.xml":
		h.sitemap(w)
	case strings.HasPrefix(path, "/blog/assets/"):
		h.asset(w, r, strings.TrimPrefix(path, "/blog/assets/"))
	default:
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/blog/"), "/")
		if len(id) == 32 && !strings.HasSuffix(path, "/") {
			http.Redirect(w, r, "/blog/"+id+"/", http.StatusMovedPermanently)
			return
		}
		h.article(w, r, id)
	}
}

type page struct {
	Site        Site
	Title       string
	Description string
	Canonical   string
	Image       string
	Type        string
	Published   string
	Modified    string
	Tag         string
	Documents   []content.PublicSummary
	Tags        []tagCount // most used first
	MoreTags    []tagCount
	MoreOpen    bool // the current tag is among MoreTags
	Article     *content.PublicArticle
	Lead        string
	Cover       cover
	Contents    []content.Heading
	About       *content.PublicSummary
	IsAbout     bool
	Total       int
}

type tagCount struct {
	Name  string
	Count int
}

func (h *Handler) render(w http.ResponseWriter, status int, name string, data page) {
	var buffer bytes.Buffer
	if err := h.pages.ExecuteTemplate(&buffer, name, data); err != nil {
		log.Printf("public page %s failed: %v", name, err)
		http.Error(w, "page unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if status == http.StatusOK {
		w.Header().Set("Cache-Control", "public, max-age=300")
	} else {
		w.Header().Set("Cache-Control", "no-store")
	}
	w.WriteHeader(status)
	_, _ = buffer.WriteTo(w)
}

func (h *Handler) unavailable(w http.ResponseWriter) {
	w.Header().Set("Retry-After", "30")
	http.Error(w, "暂时无法读取文章，请稍后重试。", http.StatusServiceUnavailable)
}

func (h *Handler) notFound(w http.ResponseWriter, about *content.PublicSummary) {
	h.render(w, http.StatusNotFound, "notfound", page{Site: h.site, Title: "页面不存在", About: about})
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	tag := strings.TrimSpace(r.URL.Query().Get("tag"))
	if len([]rune(tag)) > 64 {
		tag = ""
	}
	counts := map[string]int{}
	order := []string{}
	documents := []content.PublicSummary{}
	total := 0
	for _, d := range index.Documents {
		matched := tag == ""
		for _, t := range d.Tags {
			if counts[t] == 0 {
				order = append(order, t)
			}
			counts[t]++
			if strings.EqualFold(t, tag) {
				matched = true
			}
		}
		if !matched {
			continue
		}
		total++
		documents = append(documents, d)
	}
	tags := make([]tagCount, 0, len(order))
	for _, name := range order {
		tags = append(tags, tagCount{name, counts[name]})
	}
	sort.SliceStable(tags, func(i, j int) bool { return tags[i].Count > tags[j].Count })
	more, moreOpen := []tagCount{}, false
	if len(tags) > visibleTags+1 {
		tags, more = tags[:visibleTags], tags[visibleTags:]
		if limit := listedTags - visibleTags; len(more) > limit {
			rest := more[limit:]
			more = more[:limit:limit]
			for _, t := range rest {
				if strings.EqualFold(t.Name, tag) {
					more = append(more, t) // the one being read stays in the list
				}
			}
		}
		for _, t := range more {
			moreOpen = moreOpen || strings.EqualFold(t.Name, tag)
		}
	}
	if tag != "" && total == 0 {
		h.notFound(w, index.about)
		return
	}
	canonical := "/blog/"
	title := h.site.Title
	if tag != "" {
		canonical = "/blog/?tag=" + url.QueryEscape(tag)
		title = "标签：" + tag + " · " + h.site.Title
	}
	description := h.site.Description
	if description == "" && index.about != nil {
		description = index.about.Description
	}
	h.render(w, http.StatusOK, "list", page{Site: h.site, Title: title, Description: description,
		Canonical: canonical, Type: "website", Tag: tag, Documents: documents, Tags: tags, MoreTags: more, MoreOpen: moreOpen,
		Total: total, About: index.about})
}

func (h *Handler) aboutPage(w http.ResponseWriter) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	if index.about == nil {
		h.notFound(w, nil)
		return
	}
	article, err := h.store.PublicArticle(index.about.ID, publicSet(index))
	if err != nil {
		h.notFound(w, nil)
		return
	}
	article.HTML = h.prepare(w, article.HTML)
	h.render(w, http.StatusOK, "article", page{Site: h.site, Title: article.Title + " · " + h.site.Title,
		Description: article.Description, Canonical: "/blog/about/", Image: article.Cover, Type: "profile",
		Article: &article, About: index.about, IsAbout: true,
		Cover: newCover(article.ID, article.Title, article.Category, article.ReadingMinutes)})
}

func (h *Handler) article(w http.ResponseWriter, r *http.Request, id string) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	if index.about != nil && id == index.about.ID {
		// Temporary: the document becomes an ordinary article again if renamed.
		http.Redirect(w, r, "/blog/about/", http.StatusFound)
		return
	}
	public := publicSet(index)
	if !public[id] {
		h.notFound(w, index.about)
		return
	}
	article, err := h.store.PublicArticle(id, public)
	if err != nil {
		h.notFound(w, index.about)
		return
	}
	summary := lead(article.Description)
	if repeatsOpening(summary, article.HTML) {
		summary = ""
	}
	contents := article.Headings
	if len(contents) < minContents {
		contents = nil
	}
	article.HTML = h.prepare(w, article.HTML)
	h.render(w, http.StatusOK, "article", page{Site: h.site, Title: article.Title + " · " + h.site.Title,
		Description: article.Description, Canonical: "/blog/" + id + "/", Image: article.Cover, Type: "article",
		Published: article.Date, Modified: article.UpdatedAt, Article: &article,
		Lead: summary, Contents: contents, About: index.about,
		Cover: newCover(id, article.Title, article.Category, article.ReadingMinutes)})
}

func (h *Handler) asset(w http.ResponseWriter, r *http.Request, name string) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	file, mime, err := h.store.OpenPublicAsset(name, index.Assets)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mime)
	// Asset names are content hashes, so they never change.
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeContent(w, r, name, info.ModTime(), file)
}

func (h *Handler) robots(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	_, _ = io.WriteString(w, "User-agent: *\nAllow: /blog/\nAllow: /feed.xml\nDisallow: /\n\nSitemap: "+h.site.Origin+"/sitemap.xml\n")
}

func (h *Handler) sitemap(w http.ResponseWriter) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	type entry struct {
		Loc     string `xml:"loc"`
		LastMod string `xml:"lastmod,omitempty"`
	}
	var set struct {
		XMLName xml.Name `xml:"http://www.sitemaps.org/schemas/sitemap/0.9 urlset"`
		URLs    []entry  `xml:"url"`
	}
	set.URLs = append(set.URLs, entry{Loc: h.site.Origin + "/blog/"})
	if index.about != nil {
		set.URLs = append(set.URLs, entry{Loc: h.site.Origin + "/blog/about/", LastMod: day(index.about.UpdatedAt)})
	}
	for _, d := range index.Documents {
		set.URLs = append(set.URLs, entry{Loc: h.site.Origin + "/blog/" + d.ID + "/", LastMod: day(d.UpdatedAt)})
	}
	writeXML(w, "application/xml; charset=utf-8", set)
}

func day(timestamp string) string {
	if t, err := time.Parse(time.RFC3339Nano, timestamp); err == nil {
		return t.UTC().Format("2006-01-02")
	}
	return ""
}

func (h *Handler) feed(w http.ResponseWriter) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	public := publicSet(index)
	type item struct {
		Title       string   `xml:"title"`
		Link        string   `xml:"link"`
		GUID        string   `xml:"guid"`
		PubDate     string   `xml:"pubDate,omitempty"`
		Description string   `xml:"description"`
		Categories  []string `xml:"category"`
		Content     struct {
			Value string `xml:",cdata"`
		} `xml:"content:encoded"`
	}
	type atomLink struct {
		Href string `xml:"href,attr"`
		Rel  string `xml:"rel,attr"`
		Type string `xml:"type,attr"`
	}
	var rss struct {
		XMLName xml.Name `xml:"rss"`
		Version string   `xml:"version,attr"`
		Content string   `xml:"xmlns:content,attr"`
		Atom    string   `xml:"xmlns:atom,attr"`
		Channel struct {
			Title       string   `xml:"title"`
			Link        string   `xml:"link"`
			Self        atomLink `xml:"atom:link"`
			Description string   `xml:"description"`
			Language    string   `xml:"language"`
			Updated     string   `xml:"lastBuildDate"`
			Items       []item   `xml:"item"`
		} `xml:"channel"`
	}
	rss.Version, rss.Content, rss.Atom = "2.0", "http://purl.org/rss/1.0/modules/content/", "http://www.w3.org/2005/Atom"
	channel := &rss.Channel
	channel.Title, channel.Link, channel.Language = h.site.Title, h.site.Origin+"/blog/", h.site.Language
	channel.Description = h.site.Description
	if channel.Description == "" {
		channel.Description = h.site.Title
	}
	channel.Self = atomLink{Href: h.site.Origin + "/feed.xml", Rel: "self", Type: "application/rss+xml"}
	channel.Updated = h.now().UTC().Format(time.RFC1123Z)
	for i, d := range index.Documents {
		if i == 20 {
			break
		}
		article, err := h.store.PublicArticle(d.ID, public)
		if err != nil {
			continue
		}
		link := h.site.Origin + "/blog/" + d.ID + "/"
		entry := item{Title: d.Title, Link: link, GUID: link, Description: d.Description, Categories: d.Tags}
		if t, err := time.Parse("2006-01-02", d.Date); err == nil {
			entry.PubDate = t.Format(time.RFC1123Z)
		}
		entry.Content.Value = absolutize(article.HTML, h.site.Origin)
		channel.Items = append(channel.Items, entry)
	}
	writeXML(w, "application/rss+xml; charset=utf-8", rss)
}

// absolutize makes root-relative links usable inside feed readers.
func absolutize(html, origin string) string {
	html = strings.ReplaceAll(html, `href="/`, `href="`+origin+"/")
	// encoding/xml splits any "]]>" inside the CDATA section safely.
	return strings.ReplaceAll(html, `src="/`, `src="`+origin+"/")
}

func writeXML(w http.ResponseWriter, contentType string, value any) {
	var buffer bytes.Buffer
	buffer.WriteString(xml.Header)
	if err := xml.NewEncoder(&buffer).Encode(value); err != nil {
		log.Printf("public xml failed: %v", err)
		http.Error(w, "unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "public, max-age=600")
	_, _ = buffer.WriteTo(w)
}
