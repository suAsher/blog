package content

import (
	"path"
	"strings"

	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
)

// One reference per distinct image, description and placement within a snapshot.
// Only follow the exact mapping the Markdown renderer uses, never a stale alias.
type imageReference struct{ name, caption, source string }

func indexedImages(view *searchView) *searchView {
	if view == nil || view.images != nil {
		return view
	}
	result := *view
	result.images = []imageReference{}
	seen := map[imageReference]bool{}
	add := func(destination, alt, source string) {
		uri := destination
		if mapped, ok := view.imageAliases[destination]; ok {
			uri = mapped
		}
		if !assetURL.MatchString(uri) {
			return
		}
		name := strings.TrimPrefix(uri, "/api/assets/")
		caption := strings.TrimSpace(alt)
		if len(destination) <= 4096 {
			if relative, ok := imageRelativePath("", destination); ok && path.Base(relative) != caption {
				caption = strings.TrimSpace(path.Base(relative) + " " + caption)
			}
		}
		image := imageReference{name, caption, source}
		if !seen[image] {
			result.images = append(result.images, image)
			seen[image] = true
		}
	}
	if cover := view.summary.Cover; cover != "" {
		// Import resolves a cover to its content hash. Retain the original file
		// name when it can be recovered from this snapshot's alias table.
		original := ""
		for destination, uri := range view.imageAliases {
			if uri == cover && !assetURL.MatchString(destination) && (original == "" || destination < original) {
				original = destination
			}
		}
		if original != "" {
			cover = original
		}
		add(cover, "", "封面")
	}
	if strings.Contains(view.source, "![") {
		data := []byte(view.source)
		document := knowledgeMarkdown(nil).Parser().Parse(text.NewReader(data))
		_ = ast.Walk(document, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
			if image, ok := node.(*ast.Image); ok && entering {
				// A single Markdown reference definition may be reused thousands
				// of times. Avoid multiplying unusually large shared titles.
				caption := string(image.Text(data))
				if len(image.Title) > 0 && len(image.Title) <= 1024 {
					caption += " " + string(image.Title)
				}
				add(string(image.Destination), caption, "正文配图")
			}
			return ast.WalkContinue, nil
		})
	}
	return &result
}

// Parse outside the cache mutex. Respect concurrent eviction and charge the
// extracted metadata to the same bounded, immutable LRU as document searches.
func (c *searchCache) withImages(id string, record searchRecord, working bool) searchRecord {
	next := record
	if record.status == "published" {
		next.published = indexedImages(record.published)
	}
	if record.working == record.published {
		next.working = next.published
	} else if working {
		next.working = indexedImages(record.working)
	}
	if next.working == record.working && next.published == record.published {
		return record
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if element := c.entries[id]; element != nil {
		entry := element.Value.(searchEntry)
		if entry.value.working == record.working && entry.value.published == record.published {
			c.putLocked(id, entry.info, next)
		}
	}
	return next
}

// PublishedAsset checks current publication state, including imported aliases.
// It never checks working copies or falls back to a copy from search history.
func (h *handler) PublishedAsset(name string) bool {
	if !assetName.MatchString(name) {
		return false
	}
	s := h.store
	s.mu.RLock()
	defer s.mu.RUnlock()
	directory, err := s.openDocumentRoot()
	if err != nil {
		return false
	}
	defer directory.Close()
	entries, err := resourceFiles(directory)
	if err != nil {
		return false
	}
	uri := "/api/assets/" + name
	for _, entry := range entries {
		id, ok := strings.CutSuffix(entry.Name(), ".json")
		if !ok || !documentID.MatchString(id) {
			continue
		}
		record, err := s.searchRecordInRootLocked(directory, id, true, false)
		if err != nil || record.status != "published" || record.published == nil {
			continue
		}
		view := record.published
		if view.summary.Cover == uri {
			return true
		}
		if len(view.imageAliases) == 0 && !strings.Contains(view.source, uri) {
			continue
		}
		for _, image := range s.search.withImages(id, record, false).published.images {
			if image.name == name {
				return true
			}
		}
	}
	return false
}
