package content

import (
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Public publishing exposes only the published snapshot of documents whose
// snapshot carries visibility "public". Working drafts, private documents and
// their titles never reach anonymous readers: links to anything that is not
// itself public render as plain text, and only images referenced by public
// snapshots are served.

const maxPublicDocuments = 2000

// PublicSummary is the anonymous view of a public document.
type PublicSummary struct {
	ID             string
	Title          string
	Description    string
	Date           string
	Tags           []string
	Cover          string
	Kind           string
	Category       string // chooses the topic colour; not shown
	Series         string
	ReadingMinutes int
	Cut            string // what it is made of, see cut
	PublishedAt    string
	UpdatedAt      string
	// Structure is the source of the articles that describe the directory:
	// the index and the chapter guides. It is empty for every other article.
	Structure string
	// Set by the site for whoever has not signed in: only its title is shown, or
	// only its beginning.
	Locked, Partial bool
	Door            bool     // Partial, though the others of its category are locked: a reader is sent here first
	Assets          []string // the images its snapshot shows
}

// PublicArticle carries rendered HTML using public URLs only.
type PublicArticle struct {
	PublicSummary
	HTML     string
	Headings []Heading
}

// PublicIndex is a point-in-time listing of public documents and the image
// assets they are allowed to expose.
type PublicIndex struct {
	Documents []PublicSummary
	Assets    map[string]bool
	Built     time.Time
}

var assetReference = regexp.MustCompile(`/api/assets/([a-f0-9]{64}\.(?:png|jpe?g|gif|webp))`)

func isPublic(c *Content) bool { return c != nil && c.Visibility == "public" }

func publicSummary(d *record) PublicSummary {
	c := d.Published
	kind := c.Kind
	if kind == "" {
		kind = "article"
	}
	return PublicSummary{
		ID: d.ID, Title: c.Title, Description: publicDescription(*c), Date: c.Date,
		Tags: append([]string{}, c.Tags...), Cover: publicURL(c.Cover), Kind: kind, Category: c.Category, Series: c.Series,
		ReadingMinutes: readingMinutes(c.Source), Cut: cut(c.Source), PublishedAt: d.PublishedAt, UpdatedAt: d.UpdatedAt, Structure: structure(c),
	}
}

func structure(c *Content) string {
	if strings.HasPrefix(c.Title, "技术目录 ") || strings.HasPrefix(c.Title, "技术栈索引｜") {
		return c.Source
	}
	return ""
}

// publicURL maps an uploaded asset URL to its public path. Static /images/
// paths belong to the private site shell and are dropped.
func publicURL(value string) string {
	if assetURL.MatchString(value) {
		return "/blog/assets/" + strings.TrimPrefix(value, "/api/assets/")
	}
	return ""
}

// publishedNote is what an index needs from one stored document. It stays valid
// for as long as the file is untouched, so a new index reads only what changed.
type publishedNote struct {
	info    os.FileInfo
	live    bool
	public  bool
	summary PublicSummary
	assets  []string
}

type publishedNotes struct {
	mu      sync.Mutex
	entries map[string]publishedNote
}

func (s *Store) publishedNoteLocked(directory *os.Root, id string) (publishedNote, bool) {
	info, err := directory.Lstat(id + ".json")
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxRecordBytes {
		return publishedNote{}, false
	}
	s.published.mu.Lock()
	known, ok := s.published.entries[id]
	s.published.mu.Unlock()
	if ok && sameSearchFile(known.info, info) {
		return known, known.live
	}
	note := publishedNote{info: info}
	d, err := s.loadLocked(id)
	if err != nil {
		return note, false // unreadable now, so ask again next time
	}
	if d.Status == "published" && d.Published != nil {
		note.live, note.public, note.summary = true, isPublic(d.Published), publicSummary(d)
		references := []string{d.Published.Source, d.Published.Cover}
		for _, value := range publishedAliases(d) {
			references = append(references, value)
		}
		for _, text := range references {
			for _, match := range assetReference.FindAllStringSubmatch(text, -1) {
				note.assets = append(note.assets, strings.Replace(match[1], ".jpeg", ".jpg", 1))
			}
		}
	}
	note.summary.Assets = note.assets
	s.published.mu.Lock()
	if s.published.entries == nil {
		s.published.entries = map[string]publishedNote{}
	}
	s.published.entries[id] = note
	s.published.mu.Unlock()
	return note, note.live
}

// BuildPublicIndex lists what anonymous readers may see. Callers cache the result.
func (s *Store) BuildPublicIndex() (PublicIndex, error) { return s.publishedIndex(true) }

// BuildPublishedIndex lists every published document, for signed-in readers.
func (s *Store) BuildPublishedIndex() (PublicIndex, error) { return s.publishedIndex(false) }

func (s *Store) publishedIndex(publicOnly bool) (PublicIndex, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	index := PublicIndex{Documents: []PublicSummary{}, Assets: map[string]bool{}, Built: time.Now()}
	directory, err := s.openDocumentRoot()
	if err != nil {
		return index, err
	}
	defer directory.Close()
	entries, err := os.ReadDir(s.root + "/documents")
	if err != nil {
		return index, bad(500, "文档列表暂时无法读取。")
	}
	present := make(map[string]bool, len(entries))
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !strings.HasSuffix(entry.Name(), ".json") || !documentID.MatchString(id) {
			continue
		}
		present[id] = true
		if len(index.Documents) >= maxPublicDocuments {
			continue
		}
		note, live := s.publishedNoteLocked(directory, id)
		if !live || publicOnly && !note.public {
			continue
		}
		index.Documents = append(index.Documents, note.summary)
		for _, name := range note.assets {
			index.Assets[name] = true
		}
	}
	s.published.mu.Lock()
	for id := range s.published.entries {
		if !present[id] {
			delete(s.published.entries, id)
		}
	}
	s.published.mu.Unlock()
	sort.SliceStable(index.Documents, func(i, j int) bool {
		a, b := index.Documents[i], index.Documents[j]
		if a.Date != b.Date {
			return a.Date > b.Date
		}
		if a.PublishedAt != b.PublishedAt {
			return a.PublishedAt > b.PublishedAt
		}
		return a.ID < b.ID
	})
	return index, nil
}

var articleLink = regexp.MustCompile(`href="/articles/([a-f0-9]{32})/(?:\?[^"#]*)?(` + wikiPassagePattern + `)?"`)

// PublicArticle renders one public snapshot. Wiki links resolve only to other
// public documents; everything else becomes plain text.
func (s *Store) PublicArticle(id string, public map[string]bool) (PublicArticle, error) {
	if !documentID.MatchString(id) {
		return PublicArticle{}, bad(404, "文章不存在。")
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	d, err := s.loadLocked(id)
	if err != nil || d.Status != "published" || !isPublic(d.Published) {
		return PublicArticle{}, bad(404, "文章不存在。")
	}
	var resolver wikiResolver
	if strings.Contains(d.Published.Source, "[[") {
		inner := s.wikiResolverLocked("published")
		resolver = func(target string) wikiResolution {
			resolution := inner(target)
			if resolution.ID != "" && public[resolution.ID] {
				return resolution
			}
			return wikiResolution{Reason: "plain"}
		}
	} else {
		resolver = func(string) wikiResolution { return wikiResolution{Reason: "plain"} }
	}
	rendered, err := renderMarkdownResolved(d.Published.Source, publishedAliases(d), resolver)
	if err != nil {
		return PublicArticle{}, err
	}
	html := strings.ReplaceAll(rendered.HTML, `"/api/assets/`, `"/blog/assets/`)
	html = articleLink.ReplaceAllStringFunc(html, func(match string) string {
		parts := articleLink.FindStringSubmatch(match)
		target, fragment := parts[1], parts[2]
		if public[target] {
			return `href="/blog/` + target + `/` + fragment + `"`
		}
		return `href="/blog/"`
	})
	return PublicArticle{PublicSummary: publicSummary(d), HTML: html, Headings: rendered.Headings}, nil
}

// OpenPublicAsset opens an image only if a public snapshot references it.
func (s *Store) OpenPublicAsset(name string, allowed map[string]bool) (*os.File, string, error) {
	if !assetName.MatchString(name) || !allowed[name] {
		return nil, "", bad(404, "图片不存在。")
	}
	file, err := openAsset(s.root, name)
	if err != nil {
		return nil, "", bad(404, "图片不存在。")
	}
	return file, imageMIMEs[name[strings.LastIndexByte(name, '.')+1:]], nil
}

// EditedStructure returns the working copies of the index and the chapter
// guides that differ from what is published.
func (s *Store) EditedStructure() (map[string]Content, error) {
	index, err := s.BuildPublishedIndex()
	if err != nil {
		return nil, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	edited := map[string]Content{}
	for _, doc := range index.Documents {
		if doc.Structure == "" {
			continue
		}
		if d, err := s.loadLocked(doc.ID); err == nil && (d.Working.Source != d.Published.Source || d.Working.Title != d.Published.Title) {
			edited[doc.ID] = d.Working
		}
	}
	return edited, nil
}
