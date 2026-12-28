package content

import (
	"cmp"
	"slices"
)

// The directory decides how articles are grouped. It is worked out from the
// articles themselves by another package, so the store only asks for the result.

type Topic struct {
	Title    string         `json:"title"`
	Chapters []TopicChapter `json:"chapters"`
}

type TopicChapter struct {
	Key   string `json:"key"`
	Title string `json:"title"`
}

// Place is where one article belongs.
type Place struct {
	Rank         int    `json:"-"` // reading order through the whole directory
	Topic        string `json:"topic"`
	Chapter      string `json:"chapter"`
	ChapterTitle string `json:"chapterTitle"`
	Section      string `json:"section"`
	SectionTitle string `json:"sectionTitle"`
}

type Shelf struct {
	Topics []Topic
	Places map[string]Place
}

func (s *Shelf) holds(id, topic string) bool {
	if s == nil {
		return false
	}
	p, ok := s.Places[id]
	return ok && (p.Topic == topic || p.Chapter == topic)
}

const overviewSize = 4

// overview picks a few articles for every topic, newest first and from as many
// chapters as possible, so that one long course does not fill its topic.
func overview(sorted []Summary, shelf *Shelf) []Summary {
	out := []Summary{}
	for _, topic := range shelf.Topics {
		rounds := map[string]int{}
		type pick struct {
			round int
			item  Summary
		}
		picks := []pick{}
		for _, item := range sorted {
			if p, ok := shelf.Places[item.ID]; ok && p.Topic == topic.Title {
				picks = append(picks, pick{rounds[p.Chapter], item})
				rounds[p.Chapter]++
			}
		}
		slices.SortStableFunc(picks, func(a, b pick) int { return cmp.Compare(a.round, b.round) })
		for _, p := range picks[:min(len(picks), overviewSize)] {
			out = append(out, p.item)
		}
	}
	return out
}
