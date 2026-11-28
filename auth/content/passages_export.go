package content

import (
	"os"
	"strings"
)

// ExportedPassage is one readable block of a published snapshot. Anchors are
// the same ids the reader page renders, so a hit can jump to its paragraph.
type ExportedPassage struct {
	Anchor   string
	Kind     string
	Text     string
	Headings []string
}

// ExportedDocument is the published snapshot of one document, split into
// passages. Working drafts and trashed documents are never exported.
type ExportedDocument struct {
	ID         string
	Title      string
	Revision   string
	Visibility string
	Passages   []ExportedPassage
}

// PublishedPassages returns every published snapshot split into passages.
// It is the only data source for derived indexes such as embeddings.
func (s *Store) PublishedPassages() ([]ExportedDocument, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	entries, err := os.ReadDir(s.root + "/documents")
	if err != nil {
		return nil, bad(500, "文档列表暂时无法读取。")
	}
	documents := []ExportedDocument{}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !strings.HasSuffix(entry.Name(), ".json") || !documentID.MatchString(id) {
			continue
		}
		record, err := s.searchRecordLocked(id, true, false)
		if err != nil || record.status != "published" || record.published == nil {
			continue
		}
		view := record.published
		index := buildPassageIndex(view.source)
		document := ExportedDocument{ID: id, Title: view.summary.Title, Revision: index.revision,
			Visibility: view.summary.Visibility, Passages: make([]ExportedPassage, 0, len(index.blocks))}
		for _, block := range index.blocks {
			headings := make([]string, 0, len(block.headings))
			for _, heading := range block.headings {
				headings = append(headings, heading.Text)
			}
			document.Passages = append(document.Passages, ExportedPassage{Anchor: block.anchor, Kind: block.kind, Text: block.text, Headings: headings})
		}
		documents = append(documents, document)
	}
	return documents, nil
}
