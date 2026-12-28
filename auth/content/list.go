package content

import (
	"os"
	"regexp"
	"slices"
	"sort"
	"strings"
	"unicode/utf8"
)

func normalized(s string) string {
	return strings.ToLower(strings.Map(func(r rune) rune {
		if r >= 0xff01 && r <= 0xff5e {
			return r - 0xfee0
		}
		if r == 0x3000 {
			return ' '
		}
		return r
	}, s))
}
func facetList(counts map[string]int) []Facet {
	result := []Facet{}
	for name, count := range counts {
		result = append(result, Facet{Name: name, Count: count})
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].Count != result[j].Count {
			return result[i].Count > result[j].Count
		}
		return result[i].Name < result[j].Name
	})
	return result
}

// Slice only a short rune window after locating a normalized token. This avoids
// allocating a complete rune/whitespace copy of a multi-megabyte document.
func snippet(source, indexed string, tokens []string) string {
	start := 0
	for _, token := range tokens {
		if at := strings.Index(indexed, token); at >= 0 {
			start = utf8.RuneCountInString(indexed[:at]) - 50
			if start < 0 {
				start = 0
			}
			break
		}
	}
	byteStart, byteEnd, count := 0, len(source), 0
	for at := range source {
		if count == start {
			byteStart = at
		}
		if count == start+220 {
			byteEnd = at
			break
		}
		count++
	}
	value := strings.Join(strings.Fields(source[byteStart:byteEnd]), " ")
	if byteStart > 0 {
		value = "…" + value
	}
	if byteEnd < len(source) {
		value += "…"
	}
	return value
}

var tableRule = regexp.MustCompile(`\|?(?:\s*:?-{3,}:?\s*\|)+(?:\s*:?-{3,}:?)?`)
var snippetMark = regexp.MustCompile("\\*\\*|`+|(^|\\s)#{1,6}\\s|\\s*\\|\\s*")

// Search results are read as text. Drop table rules and emphasis unless the
// reader is looking for exactly those characters.
func plainSnippet(value string, tokens []string) string {
	for _, token := range tokens {
		if strings.ContainsAny(token, "|`*#-") {
			return value
		}
	}
	value = snippetMark.ReplaceAllStringFunc(tableRule.ReplaceAllString(value, " "), func(mark string) string {
		if strings.ContainsAny(mark, "|#") {
			return " "
		}
		return ""
	})
	return strings.Join(strings.Fields(value), " ")
}

func containsAny(value string, tokens []string) bool {
	return slices.ContainsFunc(tokens, func(token string) bool { return strings.Contains(value, token) })
}

var excerptTarget = regexp.MustCompile(`^\]\(\s*<?(?:https?:|mailto:|/|\./|\.\./|#)`)

// plainLinks keeps the words of Markdown links and images and drops their
// addresses. It runs before an excerpt is cut, which could otherwise start or
// end inside an address and leave half of it behind.
func plainLinks(source string) string {
	// An image inside a link takes a second pass.
	for range 3 {
		plain := dropAddresses(source)
		if plain == source {
			break
		}
		source = plain
	}
	return source
}

func dropAddresses(source string) string {
	if !strings.Contains(source, "](") {
		return source
	}
	var out strings.Builder
	out.Grow(len(source))
	done := 0
	for at := 0; ; {
		step := strings.Index(source[at:], "](")
		if step < 0 {
			break
		}
		middle := at + step
		at = middle + 2
		open, end := labelStart(source[done:middle]), targetEnd(source[middle+1:])
		if open < 0 || end < 0 || !excerptTarget.MatchString(source[middle:]) {
			continue
		}
		start := done + open
		out.WriteString(strings.TrimSuffix(source[done:start], "!"))
		out.WriteString(source[start+1 : middle])
		done = middle + 1 + end
		at = done
	}
	out.WriteString(source[done:])
	return out.String()
}

// labelStart finds the bracket that opens a label ending where text ends.
func labelStart(text string) int {
	depth := 0
	for at := len(text) - 1; at >= 0; at-- {
		switch text[at] {
		case '\n':
			return -1
		case ']':
			depth++
		case '[':
			if depth == 0 {
				return at
			}
			depth--
		}
	}
	return -1
}

// targetEnd returns the length of "(address)", which may hold balanced brackets.
func targetEnd(text string) int {
	depth := 0
	for at := 0; at < len(text); at++ {
		switch text[at] {
		case '\n':
			return -1
		case '(':
			depth++
		case ')':
			if depth--; depth == 0 {
				return at + 1
			}
		}
	}
	return -1
}

func (s *Store) List(options ListOptions) (ListData, error) {
	if options.Status == "" {
		options.Status = "published"
	}
	if options.Status != "published" && options.Status != "draft" && options.Status != "trash" && options.Status != "all" {
		return ListData{}, bad(400, "文档状态无效。")
	}
	if options.Limit <= 0 {
		options.Limit = 24
	}
	if options.Limit > 1000 {
		options.Limit = 1000
	}
	if options.Offset < 0 {
		options.Offset = 0
	}
	if utf8.RuneCountInString(options.Query) > 256 {
		return ListData{}, bad(400, "搜索内容过长。")
	}
	if !validOrder(options.Order) {
		return ListData{}, bad(400, "排序方式无效。")
	}
	byChapter := options.Order == orderChapter || options.Order == orderChapterDesc
	tokens := strings.Fields(normalized(options.Query))
	tags := map[string]int{}
	categories := map[string]int{}
	series := map[string]int{}
	type match struct {
		summary Summary
		score   int
		chapter chapterKey
	}
	matches := []match{}
	stats := Stats{}
	s.mu.RLock()
	defer s.mu.RUnlock()
	entries, err := os.ReadDir(s.root + "/documents")
	if err != nil {
		return ListData{}, bad(500, "文档列表暂时无法读取。")
	}
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(name, ".json") || !documentID.MatchString(strings.TrimSuffix(name, ".json")) {
			continue
		}
		d, err := s.searchRecordLocked(strings.TrimSuffix(name, ".json"), options.Status == "published", len(tokens) > 0)
		if err != nil {
			return ListData{}, err
		}
		switch d.status {
		case "draft":
			stats.Draft++
		case "published":
			stats.Published++
		case "trash":
			stats.Trash++
		}
		if (options.Status == "all" && d.status == "trash") || (options.Status != "all" && options.Status != d.status) {
			continue
		}
		view := d.working
		if options.Status == "published" {
			if d.published == nil {
				continue
			}
			view = d.published
		}
		c := view.summary
		for _, tag := range c.Tags {
			tags[tag]++
		}
		if c.Category != "" {
			categories[c.Category]++
		}
		if c.Series != "" {
			series[c.Series]++
		}
		if options.Tag != "" {
			found := false
			for _, tag := range c.Tags {
				if normalized(tag) == normalized(options.Tag) {
					found = true
					break
				}
			}
			if !found {
				continue
			}
		}
		if options.Category != "" && normalized(c.Category) != normalized(options.Category) {
			continue
		}
		if options.Topic != "" && !options.Shelf.holds(c.ID, options.Topic) {
			continue
		}
		if options.Series != "" && normalized(c.Series) != normalized(options.Series) {
			continue
		}
		score, found := view.matches(tokens)
		if !found {
			continue
		}
		item := match{summary: c, score: score}
		if byChapter {
			item.chapter = chapterKey{normalized(c.Series), normalized(c.Title), c.ID}
		}
		matches = append(matches, item)
	}
	sort.SliceStable(matches, func(i, j int) bool {
		if byChapter && options.Topic != "" {
			a, b := options.Shelf.Places[matches[i].summary.ID].Rank, options.Shelf.Places[matches[j].summary.ID].Rank
			return a < b == (options.Order == orderChapter)
		}
		if byChapter {
			return compareChapters(matches[i].chapter, matches[j].chapter, options.Order == orderChapterDesc) < 0
		}
		if options.Order == "" && matches[i].score != matches[j].score {
			return matches[i].score > matches[j].score
		}
		if options.Status == "published" && matches[i].summary.Date != matches[j].summary.Date {
			return matches[i].summary.Date > matches[j].summary.Date
		}
		if matches[i].summary.UpdatedAt != matches[j].summary.UpdatedAt {
			return matches[i].summary.UpdatedAt > matches[j].summary.UpdatedAt
		}
		return matches[i].summary.ID < matches[j].summary.ID
	})
	if options.Overview && options.Shelf != nil {
		sorted := make([]Summary, len(matches))
		for i, m := range matches {
			sorted[i] = m.summary
		}
		matches = matches[:0]
		for _, item := range overview(sorted, options.Shelf) {
			matches = append(matches, match{summary: item})
		}
		options.Offset, options.Limit = 0, max(len(matches), 1)
	}
	total := len(matches)
	start := options.Offset
	if start > total {
		start = total
	}
	end := start + options.Limit
	if end > total {
		end = total
	}
	documents := []Summary{}
	for _, item := range matches[start:end] {
		summary := item.summary
		summary.Tags = append([]string{}, summary.Tags...)
		summary.Related = append([]string{}, summary.Related...)
		if options.Shelf != nil {
			if p, ok := options.Shelf.Places[summary.ID]; ok {
				summary.Place = &p
			}
		}
		if len(tokens) > 0 {
			record, err := s.searchRecordLocked(summary.ID, options.Status == "published", true)
			if err != nil {
				return ListData{}, err
			}
			view := record.working
			if options.Status == "published" {
				view = record.published
			}
			source, indexed := view.source, view.body
			if plain := plainLinks(source); plain != source {
				// A keyword found only inside an address still has to be shown.
				if folded := normalized(plain); containsAny(folded, tokens) {
					source, indexed = plain, folded
				}
			}
			summary.Body = plainSnippet(snippet(source, indexed, tokens), tokens)
		}
		documents = append(documents, summary)
	}
	var topics []Topic
	if options.Shelf != nil {
		topics = options.Shelf.Topics
	}
	return ListData{Documents: documents, Total: total, Topics: topics, Tags: facetList(tags), Categories: facetList(categories), Series: facetList(series), Stats: stats, Quota: s.quota()}, nil
}
