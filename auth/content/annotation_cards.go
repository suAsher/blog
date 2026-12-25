package content

import (
	"os"
	"regexp"
	"sort"
	"strings"
)

// AnnotationCard is a question card that cites one annotation as its source.
type AnnotationCard struct {
	AnnotationID string `json:"annotationId"`
	DocumentID   string `json:"documentId"`
	Title        string `json:"title"`
	Status       string `json:"status"`
}

const maxAnnotationCards = 500

var recallFence = regexp.MustCompile("(?ms)^```recall[^\n]*\n(.*?)^```")

// annotationCards reads the working copies, so an edited or withdrawn card is
// reported as its author sees it. Cards in the trash do not count.
func (s *Store) annotationCards(document string) ([]AnnotationCard, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	directory, err := s.openDocumentRoot()
	if err != nil {
		return nil, err
	}
	defer directory.Close()
	listing, err := directory.Open(".")
	if err != nil {
		return nil, bad(500, "文档列表暂时无法读取。")
	}
	entries, err := listing.ReadDir(-1)
	listing.Close()
	if err != nil {
		return nil, bad(500, "文档列表暂时无法读取。")
	}
	return s.collectAnnotationCards(directory, entries, document)
}

func (s *Store) collectAnnotationCards(directory *os.Root, entries []os.DirEntry, document string) ([]AnnotationCard, error) {
	prefix := "/articles/" + document + "/#annotation-"
	cards := []AnnotationCard{}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !strings.HasSuffix(entry.Name(), ".json") || !documentID.MatchString(id) {
			continue
		}
		record, err := s.searchRecordInRootLocked(directory, id, false, false)
		if err != nil {
			return nil, err
		}
		if record.status == "trash" || record.working == nil || !strings.Contains(record.working.source, prefix) {
			continue
		}
		seen := map[string]bool{}
		for _, block := range recallFence.FindAllStringSubmatch(record.working.source, -1) {
			_, rest, found := strings.Cut(block[1], prefix)
			if !found || len(rest) < 32 || !documentID.MatchString(rest[:32]) || seen[rest[:32]] {
				continue
			}
			seen[rest[:32]] = true
			cards = append(cards, AnnotationCard{rest[:32], id, record.working.summary.Title, record.status})
		}
	}
	sort.Slice(cards, func(i, j int) bool {
		if cards[i].Title != cards[j].Title {
			return cards[i].Title < cards[j].Title
		}
		return cards[i].DocumentID < cards[j].DocumentID
	})
	return cards[:min(len(cards), maxAnnotationCards)], nil
}
