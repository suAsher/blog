package content

// The directory decides how articles are grouped. It is worked out from the
// articles themselves by another package, so the store only asks for the result.

// Place is where one article belongs.
type Place struct {
	Rank         int    `json:"-"` // reading order through the whole directory
	Division     string `json:"division"`
	Topic        string `json:"topic"`
	Chapter      string `json:"chapter"`
	ChapterTitle string `json:"chapterTitle"`
	Section      string `json:"section"`
	SectionTitle string `json:"sectionTitle"`
	Short        string `json:"short"` // the title beside its section's name
}

type Shelf struct {
	Places map[string]Place
	Aside  map[string]bool // indexes and guides: ways to articles rather than articles
}

func (s *Shelf) holds(id, topic string) bool {
	if s == nil {
		return false
	}
	p, ok := s.Places[id]
	return ok && (p.Chapter == topic || p.Topic == topic || p.Division == topic)
}
