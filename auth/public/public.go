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
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"asher.space/auth/catalog"
	"asher.space/auth/content"
	"asher.space/auth/plate"
)

//go:embed templates/*.html style.css theme.js
var files embed.FS

const (
	cacheTTL    = 30 * time.Second
	shownTags   = 3 // on an article's cover
	minContents = 3 // shorter articles need no table of contents
)

// Site describes the public identity used in pages, feeds and share cards.
type Site struct {
	Origin      string // https://example.com, no trailing slash
	Title       string
	Description string
	Author      string
	Language    string
	// Off names features to leave out: catalog, trails or field.
	Off func(string) bool
	// Member is the same site for whoever has signed in: every article whole.
	Member bool
}

type Handler struct {
	store   *content.Store
	site    Site
	pages   *template.Template
	css     []byte
	old     []byte // the look before 2.0, for pages a browser still keeps
	theme   []byte
	now     func() time.Time
	counter Counter

	mu     sync.Mutex
	cached library
	valid  bool
}

// library is the public index with the author's page set apart.
type library struct {
	content.PublicIndex
	about     *content.PublicSummary
	directory *catalog.Catalog
	measured  []fieldCard // every card there is, for the front
	field     []fieldCard // those whose articles may be opened
	aside     map[string]bool
	hidden    map[string]bool // what a visitor is not even told of
	unsaid    []string        // and what it is called
	front     *frontPage
	graph     content.GraphData
}

func New(store *content.Store, site Site) *Handler {
	if site.Title == "" {
		site.Title = "asher · 知识空间"
	}
	if site.Language == "" {
		site.Language = "zh-CN"
	}
	site.Origin = strings.TrimRight(site.Origin, "/")
	old, _ := files.ReadFile("style.css")
	css := siteCSS()
	theme, _ := files.ReadFile("theme.js")
	// Addresses change with the content, so caches never mix two versions.
	versioned := func(path string, data []byte) string {
		return path + "?v=" + fmt.Sprintf("%x", sha256.Sum256(data))[:12]
	}
	style, script := versioned("/blog/site.css", css), versioned("/blog/theme.js", theme)
	funcs := template.FuncMap{
		"lead":      lead,
		"styleURL":  func() string { return style },
		"scriptURL": func() string { return script },
		"readerURL": func(name string) string { return readerPath + name },
		"tile":      plate.Tile,
		"static":    func(name string) string { return names[name] },
		"together":  together,
		"headline":  headline,
		"reader":    func() readerBuild { return reader },
		"safe":      func(value string) template.HTML { return template.HTML(value) },
		"abs":       func(path string) string { return site.Origin + path },
		"tagURL": func(tag string) string {
			return "/blog/?tag=" + url.QueryEscape(tag)
		},
		"first":  func(tags []catalog.Tag, n int) []catalog.Tag { return tags[:min(len(tags), n)] },
		"number": func(kicker string) bool { _, err := strconv.Atoi(kicker); return err == nil && len(kicker) <= 3 },
		"brand":  func(title string) string { name, _, _ := strings.Cut(title, " · "); return name },
		"brandRest": func(title string) string {
			if _, rest, ok := strings.Cut(title, " · "); ok {
				return " · " + rest
			}
			return ""
		},
		"fieldURL": func(id, anchor string) template.URL { return template.URL(fieldAddress(id, anchor)) },
		"tries": func() []string {
			return []string{"Service", "RDMA 带宽", "Pod Pending", "首字", "NCCL", "Go 并发"}
		},
		"top":   func(tags []string) []string { return tags[:min(len(tags), shownTags)] },
		"below": func(tags []string) []string { return tags[min(len(tags), shownTags):] },
	}
	pages := template.Must(template.New("").Funcs(funcs).ParseFS(files, "templates/*.html"))
	return &Handler{store: store, site: site, pages: pages, css: css, old: old, theme: theme, now: time.Now}
}

// Matches reports whether a path belongs to the public site.
func Matches(path string) bool {
	return path == "/blog" || strings.HasPrefix(path, "/blog/") || path == "/feed.xml" ||
		path == "/sitemap.xml" || path == "/robots.txt"
}

func (h *Handler) index() (library, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.valid && h.now().Sub(h.cached.Built) < cacheTTL {
		return h.cached, nil
	}
	built, err := h.store.BuildPublicIndex()
	if err != nil {
		return library{}, err
	}
	index := library{PublicIndex: built}
	index.about, index.Documents = takeAbout(built.Documents)
	if !h.site.Member {
		index.narrow(h.store.VisitorPolicy())
	}
	index.directory = catalog.Build(directoryDocs(index.Documents)).Without(h.site.Off)
	index.aside = map[string]bool{}
	for _, id := range index.directory.Aside() {
		index.aside[id] = true
	}
	if h.site.Off == nil || !h.site.Off("field") {
		index.measured = h.fieldCards(index)
		locked := lockedSet(index)
		index.field = slices.DeleteFunc(slices.Clone(index.measured), func(c fieldCard) bool { return locked[c.ID] })
	}
	index.directory.NoCards = len(index.field) == 0
	index.graph = h.graphOf(index)
	index.front = h.front(index)
	h.cached, h.valid = index, true
	return index, nil
}

// Warm reads every document once, so that no visitor waits for it after a start.
func (h *Handler) Warm() { _, _ = h.index() }

// Invalidate drops the cached index, e.g. right after a publish.
func (h *Handler) Invalidate() {
	h.mu.Lock()
	h.valid = false
	h.mu.Unlock()
}

func publicSet(index library) map[string]bool {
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
	header.Set("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
	path := r.URL.Path
	if !h.site.Member {
		keepOut(header)
	}
	switch {
	case path == "/robots.txt":
		h.robots(w)
	case path == "/blog":
		http.Redirect(w, r, "/blog/", http.StatusMovedPermanently)
	case path == "/blog/site.css":
		header.Set("Content-Type", "text/css; charset=utf-8")
		// The address names the content; another address may mean another content.
		if v := r.URL.Query().Get("v"); v != "" && strings.HasPrefix(fingerprint(h.css), v) {
			header.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			header.Set("Cache-Control", "public, max-age=3600")
		}
		_, _ = w.Write(h.css)
	case path == "/blog/style.css":
		header.Set("Content-Type", "text/css; charset=utf-8")
		header.Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write(h.old)
	case path == "/blog/theme.js":
		header.Set("Content-Type", "text/javascript; charset=utf-8")
		header.Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write(h.theme)
	case strings.HasPrefix(path, readerPath):
		h.readerAsset(w, path)
	case path == diagramPath && reader.Diagram != "":
		h.diagramPage(w)
	case path == "/blog/field":
		http.Redirect(w, r, fieldPath, http.StatusMovedPermanently)
	case path == fieldPath:
		h.field(w, r)
	case path == "/blog/catalog":
		http.Redirect(w, r, catalogPath, http.StatusMovedPermanently)
	case strings.HasPrefix(path, catalogPath):
		h.directory(w, r, strings.TrimPrefix(path, catalogPath))
	case path == "/blog/":
		h.list(w, r)
	case explores(path):
		h.explore(w, r)
	case path == "/blog/about":
		http.Redirect(w, r, "/blog/about/", http.StatusMovedPermanently)
	case path == "/blog/about/":
		h.aboutPage(w)
	case path == "/feed.xml":
		h.feed(w, r.URL.Query().Has("all"))
	case path == "/sitemap.xml":
		// A list of every address helps nobody but a collector, and the owner's own checks.
		if !h.site.Member && !guardOf(r).Known {
			http.NotFound(w, r)
			return
		}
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
	Site         Site
	Title        string
	Description  string
	Canonical    string
	Image        string
	Type         string
	Published    string
	Member       bool
	Gate         *gate // where the text ends for a visitor
	Modified     string
	List         *listPage
	Article      *content.PublicArticle
	Lead         string
	Card         *fieldCard // of a measured article
	Strip        section    // the article's whole length, drawn
	Contents     []content.Heading
	About        *content.PublicSummary
	IsAbout      bool
	Directory    *catalog.Page
	Around       catalog.Around
	HasDirectory bool
	HasField     bool
	Field        *fieldPage
	Explore      *explorePage
	Front        bool           // the front page itself
	Size         catalog.Counts // of the whole directory, for the foot
	Back         string         // one step up: the chapter of an article, the directory of a chapter
	Section      string         // catalog, latest or field: the current entry of the navigation
	Chapter      string         // and the chapter it belongs to
	Names        template.HTML  // every chapter, for the menu
}

func (h *Handler) render(w http.ResponseWriter, status int, name string, data page) {
	data.Member = h.site.Member
	h.mu.Lock()
	// The last one that was read serves as well: another request may just have
	// asked for a new one, and a page is never without its menu for that.
	data.HasDirectory = h.cached.directory != nil && !h.cached.directory.Empty()
	data.HasField = len(h.cached.field) > 0
	if data.HasDirectory {
		data.Size = h.cached.directory.Counts()
		names, err := h.cached.directory.Names(site)
		if err != nil {
			log.Printf("menu failed: %v", err) // the entries beside it still lead everywhere
		}
		data.Names = names
	}
	h.mu.Unlock()
	var buffer bytes.Buffer
	if err := h.pages.ExecuteTemplate(&buffer, name, data); err != nil {
		log.Printf("public page %s failed: %v", name, err)
		http.Error(w, "page unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if status == http.StatusOK {
		// The same address shows more after signing in, so it is always asked for again.
		mine(w)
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
	h.render(w, http.StatusNotFound, "notfound", page{Site: h.site, Title: "没有这个页面 · " + h.site.Title, About: about})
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
	article, err := h.text(index, index.about.ID)
	if err != nil {
		h.notFound(w, nil)
		return
	}
	article.HTML = h.prepare(w, article.HTML)
	article.HTML = units(shape(callouts(article.HTML)))
	h.render(w, http.StatusOK, "about", page{Site: h.site, Title: article.Title + " · " + h.site.Title,
		Description: article.Description, Canonical: "/blog/about/", Image: article.Cover, Type: "profile",
		Article: &article, About: index.about, IsAbout: true})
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
	article, err := h.text(index, id)
	if err != nil {
		h.notFound(w, index.about)
		return
	}
	whole := article.HTML
	var at *gate
	if i := slices.IndexFunc(index.Documents, func(d content.PublicSummary) bool { return d.ID == id }); i >= 0 {
		listed := index.Documents[i]
		if guardOf(r).Bare && listed.Structure == "" {
			listed.Locked = true
		}
		at = shut(&article, listed)
	}
	summary := article.Description
	if repeatsOpening(lead(summary), article.HTML) {
		summary = ""
	}
	contents := article.Headings
	if len(contents) < minContents || at != nil && at.Locked {
		contents = nil
	}
	around, err := index.directory.Around(site, id, r.URL.Query().Get("trail"), r.URL.Query().Get("step"))
	if err != nil {
		log.Printf("place of %s: %v", id, err) // the article itself is complete without it
	}
	h.countArticle(r, around)
	if around.Known {
		article.HTML = quietNav(dropOwnPager(quietNav(article.HTML), around.Defaults))
	}
	if around.Following {
		article.HTML = index.directory.Along(site, r.URL.Query().Get("trail"), article.HTML)
	}
	strip := sectionOf(whole, article.Headings)
	if at != nil {
		strip.veil(at)
	}
	article.HTML = units(shape(callouts(h.prepare(w, article.HTML))))
	around.Pager = template.HTML(units(string(around.Pager)))
	var card *fieldCard
	if at := slices.IndexFunc(index.field, func(c fieldCard) bool { return c.ID == id }); at >= 0 {
		card = &index.field[at]
	}
	back, chapter := catalogPath, ""
	if at := index.directory.Place(id); at != nil {
		chapter = at.Chapter.Key
		back += at.Chapter.Key + "/#" + at.Section.Key
	} else if index.directory.Empty() {
		back = "/blog/"
	}
	h.render(w, http.StatusOK, "article", page{Site: h.site, Back: back, Around: around, Section: "catalog", Chapter: chapter, Title: article.Title + " · " + h.site.Title,
		Description: article.Description, Canonical: "/blog/" + id + "/", Image: article.Cover, Type: "article",
		Published: article.Date, Modified: article.UpdatedAt, Article: &article,
		Lead: summary, Contents: contents, Card: card, Gate: at, Strip: strip, About: index.about})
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
	_, _ = io.WriteString(w, "User-agent: *\nDisallow: /\n")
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

type feedContent struct {
	Value string `xml:",cdata"`
}

// feed lists the latest articles; asked for all, the guides and indexes too.
func (h *Handler) feed(w http.ResponseWriter, all bool) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	type item struct {
		Title       string       `xml:"title"`
		Link        string       `xml:"link"`
		GUID        string       `xml:"guid"`
		PubDate     string       `xml:"pubDate,omitempty"`
		Description string       `xml:"description"`
		Categories  []string     `xml:"category"`
		Content     *feedContent `xml:"content:encoded,omitempty"`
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
	self := "/feed.xml"
	if all {
		self += "?all=1"
		channel.Title += "（含导读和索引）"
	}
	channel.Self = atomLink{Href: h.site.Origin + self, Rel: "self", Type: "application/rss+xml"}
	channel.Updated = h.now().UTC().Format(time.RFC1123Z)
	for _, d := range index.Documents {
		if len(channel.Items) == 20 {
			break
		}
		if !all && index.aside[d.ID] {
			continue
		}
		article, err := h.text(index, d.ID)
		if err != nil {
			continue
		}
		link := h.site.Origin + "/blog/" + d.ID + "/"
		entry := item{Title: d.Title, Link: link, GUID: link, Description: d.Description, Categories: d.Tags}
		if t, err := time.Parse("2006-01-02", d.Date); err == nil {
			entry.PubDate = t.Format(time.RFC1123Z)
		}
		if h.site.Member {
			entry.Content = &feedContent{absolutize(article.HTML, h.site.Origin)}
		}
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

// mine marks an answer that is another one after signing in.
func mine(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "private, no-cache")
	w.Header().Set("Vary", "Cookie")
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
	mine(w)
	_, _ = buffer.WriteTo(w)
}
