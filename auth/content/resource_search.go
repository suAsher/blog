package content

import (
	"context"
	"net/http"
	"os"
	"path"
	"sort"
	"strings"
)

// This response is editor-only. Do not include it in the reader API allowlist.
type resourceHit struct {
	DocumentID   string `json:"documentId"`
	Title        string `json:"title"`
	Status       string `json:"status"`
	AnnotationID string `json:"annotationId,omitempty"`
	Quote        string `json:"quote,omitempty"`
	Body         string `json:"body,omitempty"`
	Asset        string `json:"asset,omitempty"`
	Source       string `json:"source,omitempty"`
	Caption      string `json:"caption,omitempty"`
	Available    bool   `json:"available,omitempty"`
	updated      string
	score        int
}
type resourcePage struct {
	Items     []resourceHit `json:"items"`
	Total     int           `json:"total"`
	HasMore   bool          `json:"hasMore"`
	Truncated bool          `json:"truncated"`
}

func (h *handler) resources(w http.ResponseWriter, r *http.Request, attachments bool) {
	if r.Method != "GET" && r.Method != "HEAD" {
		method(w, "GET, HEAD")
		return
	}
	options, err := passageRequest(r)
	if err != nil {
		respondError(w, err)
		return
	}
	if r.URL.Query().Has("tag") || r.URL.Query().Has("pathId") {
		respondError(w, bad(400, "该搜索范围仅支持关键词与分页。"))
		return
	}
	data, err := h.store.searchResources(r.Context(), person(r).Key, options, attachments)
	if err != nil {
		respondError(w, err)
		return
	}
	respond(w, 200, data)
}

func (hit *resourceHit) matches(tokens []string) bool {
	primary := normalized(hit.Body + " " + hit.Quote + " " + hit.Caption + " " + hit.Asset)
	kind := ""
	if hit.Asset != "" {
		kind = imageMIMEs[strings.TrimPrefix(path.Ext(hit.Asset), ".")]
	}
	secondary := normalized(hit.Title + " " + hit.Source + " " + kind)
	for _, token := range tokens {
		if strings.Contains(primary, token) {
			hit.score++
		} else if !strings.Contains(secondary, token) {
			return false
		}
	}
	hit.Body = snippet(hit.Body, normalized(hit.Body), tokens)
	hit.Quote = snippet(hit.Quote, normalized(hit.Quote), tokens)
	hit.Caption = snippet(hit.Caption, normalized(hit.Caption), tokens)
	return true
}

func resourceFiles(directory *os.Root) ([]os.DirEntry, error) {
	listing, err := directory.Open(".")
	if err != nil {
		return nil, bad(500, "文档列表暂时无法读取。")
	}
	defer listing.Close()
	entries, err := listing.ReadDir(-1)
	if err != nil {
		return nil, bad(500, "文档列表暂时无法读取。")
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	return entries, nil
}

func (s *Store) searchResources(ctx context.Context, who string, options PassageOptions, attachments bool) (resourcePage, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var page resourcePage
	notes := map[string][]Annotation{}
	if !attachments {
		state, err := s.loadResearchLocked(who)
		if err != nil {
			return page, err
		}
		for _, a := range state.Annotations {
			notes[a.DocumentID] = append(notes[a.DocumentID], a)
		}
	}
	directory, err := s.openDocumentRoot()
	if err != nil {
		return page, err
	}
	defer directory.Close()
	entries, err := resourceFiles(directory)
	if err != nil {
		return page, err
	}
	tokens := strings.Fields(normalized(options.Query))
	budget := passageScanBudget{}
	hits := []resourceHit{}
scan:
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return page, err
		}
		id, ok := strings.CutSuffix(entry.Name(), ".json")
		if !ok || !documentID.MatchString(id) || (!attachments && len(notes[id]) == 0) {
			continue
		}
		info, err := directory.Lstat(entry.Name())
		if err != nil {
			return page, bad(500, "文档暂时无法读取，请重试。")
		}
		if !budget.record(info.Size()) {
			page.Truncated = true
			break
		}
		record, err := s.searchRecordInRootLocked(directory, id, true, false)
		if err != nil {
			return page, err
		}
		if !attachments {
			if record.status != "published" || record.published == nil {
				continue
			}
			for _, a := range notes[id] {
				hit := resourceHit{DocumentID: id, Title: record.published.summary.Title, Status: "published", AnnotationID: a.ID, Quote: a.Quote.Exact, Body: a.Body, updated: a.UpdatedAt}
				if hit.matches(tokens) {
					hits = append(hits, hit)
				}
			}
			continue
		}
		if record.status != "published" && record.status != "draft" {
			continue
		}
		if !budget.source(len(record.working.source)) || record.published != nil && record.published != record.working && !budget.source(len(record.published.source)) {
			page.Truncated = true
			break
		}
		record = s.search.withImages(id, record, true)
		seen := map[imageReference]bool{}
		for _, status := range []string{"published", "working", "draft"} {
			view := record.working
			switch status {
			case "published":
				if record.status != "published" || record.published == nil {
					continue
				}
				view = record.published
			case "working":
				if record.status != "published" || record.published == view {
					continue
				}
			case "draft":
				if record.status != "draft" {
					continue
				}
			}
			if !budget.index(len(view.images)) {
				page.Truncated = true
				break scan
			}
			for _, ref := range view.images {
				if seen[ref] && record.published.summary.Title == view.summary.Title {
					continue
				}
				seen[ref] = true
				hit := resourceHit{DocumentID: id, Title: view.summary.Title, Status: status, Asset: ref.name, Source: ref.source, Caption: ref.caption, updated: view.summary.UpdatedAt}
				if status == "published" {
					hit.updated = view.summary.PublishedAt
				}
				if hit.matches(tokens) {
					if len(hits) == maxPassageResults {
						page.Truncated = true
						break scan
					}
					hits = append(hits, hit)
				}
			}
		}
	}
	sort.SliceStable(hits, func(i, j int) bool {
		a, b := hits[i], hits[j]
		if a.score != b.score {
			return a.score > b.score
		}
		if a.updated != b.updated {
			return a.updated > b.updated
		}
		if a.DocumentID != b.DocumentID {
			return a.DocumentID < b.DocumentID
		}
		return a.AnnotationID < b.AnnotationID
	})
	page.Total = len(hits)
	end := min(len(hits), options.Offset+options.Limit)
	page.Items = hits[min(options.Offset, end):end]
	page.HasMore = end < len(hits)
	for i, hit := range page.Items {
		if hit.Asset != "" {
			if file, err := openAsset(s.root, hit.Asset); err == nil {
				file.Close()
				page.Items[i].Available = true
			}
		}
	}
	return page, nil
}
