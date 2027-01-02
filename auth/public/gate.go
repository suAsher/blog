package public

import (
	"html"
	"html/template"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"asher.space/auth/catalog"
	"asher.space/auth/content"
)

// A visitor reads the first third of an article, or its first section where that
// is too little to judge it by; the rest is never sent. Some
// categories only say that their articles exist, and some say nothing at all.

// gate stands where the text ends.
type gate struct {
	Locked bool              // nothing of the text is shown
	Rest   []content.Heading // the sections behind it
	Seen   float64           // how much of the length lies before it, 0 to 1
	hidden map[string]bool
}

// narrow applies the settings to what an anonymous reader is shown.
func (index *library) narrow(policy content.VisitorPolicy) {
	kept, assets := index.Documents[:0:0], map[string]bool{}
	allow := func(d content.PublicSummary) {
		for _, name := range d.Assets {
			assets[name] = true
		}
	}
	index.hidden = map[string]bool{}
	doors := map[string]bool{}
	if policy.Opens() {
		doors = index.doors(policy)
	}
	for _, d := range index.Documents {
		// The index and the guides are the directory, not reading.
		if d.Structure == "" {
			switch policy.Of(d.Category) {
			case content.VisitorNone:
				index.hidden[d.ID] = true
				index.unsaid = append(index.unsaid, d.Title)
				continue
			case content.VisitorTitle:
				d.Locked, d.Partial, d.Door = !doors[d.ID], doors[d.ID], doors[d.ID]
			case content.VisitorPart:
				d.Partial = true
			}
		}
		if !d.Locked {
			allow(d)
		} else if d.Cover != "" {
			assets[d.Cover[strings.LastIndexByte(d.Cover, '/')+1:]] = true
		}
		kept = append(kept, d)
	}
	if index.about != nil {
		allow(*index.about)
	}
	for i := range kept {
		kept[i].Description = index.quiet(kept[i].Description)
	}
	index.Documents, index.Assets = kept, assets
}

// quiet drops a summary, often the beginning of the text, that names a hidden article.
func (index library) quiet(summary string) string {
	for _, title := range index.unsaid {
		if strings.Contains(summary, title) {
			return ""
		}
	}
	return summary
}

// text renders one article as this site may show it: what is not to be known of
// is not named in it either.
func (h *Handler) text(index library, id string) (content.PublicArticle, error) {
	set := publicSet(index)
	for hidden := range index.hidden {
		set[hidden] = true // so that its links can be told from plain words
	}
	article, err := h.store.PublicArticle(id, set)
	if err == nil && len(index.hidden) > 0 {
		article.HTML = withdraw(article.HTML, index.hidden)
		article.Description = index.quiet(article.Description)
	}
	return article, err
}

var inward = regexp.MustCompile(`(?s)<a [^>]*href="(?:https?://[^/"]+)?/(?:blog|articles)/([a-f0-9]{32})/?[^"]*"[^>]*>.*?</a>`)

// withdraw takes links to hidden articles out of a text, title and all: a whole
// line of a list or a table where it stands in one.
func withdraw(body string, hidden map[string]bool) string {
	var out strings.Builder
	rest := body
	for {
		at := inward.FindStringSubmatchIndex(rest)
		if at == nil {
			out.WriteString(rest)
			return out.String()
		}
		if !hidden[rest[at[2]:at[3]]] {
			out.WriteString(rest[:at[1]])
			rest = rest[at[1]:]
			continue
		}
		before, after := out.String()+rest[:at[0]], rest[at[1]:]
		line := false
		for _, tag := range []string{"li", "tr"} {
			start, end := strings.LastIndex(before, "<"+tag), strings.Index(after, "</"+tag+">")
			if start < 0 || end < 0 || strings.Contains(before[start:], "</"+tag+">") || strings.Contains(after[:end], "<"+tag) {
				continue
			}
			before, after, line = before[:start], after[end+len(tag)+3:], true
			break
		}
		if !line {
			before += "一篇未公开的文章"
		}
		out.Reset()
		out.WriteString(before)
		rest = after
	}
}

// doors are the articles the site itself sends a reader to: the first of every
// chapter and route, and those the front page names. Ending there at a wall, one
// would never learn what is behind it.
func (index *library) doors(policy content.VisitorPolicy) map[string]bool {
	set := map[string]bool{leadCase: true}
	all := catalog.Build(directoryDocs(slices.DeleteFunc(slices.Clone(index.Documents), func(d content.PublicSummary) bool {
		return d.Structure == "" && policy.Of(d.Category) == content.VisitorNone
	})))
	for _, chapter := range all.Numbered() {
		if first := all.First(chapter); first != nil {
			set[first.ID] = true
		}
	}
	for _, t := range all.Trails {
		if len(t.Steps) > 0 {
			set[t.Steps[0].ID] = true
		}
	}
	for _, g := range measuredWorks {
		for _, w := range g.picks {
			set[w.id] = true
		}
	}
	for _, id := range workedOut {
		set[id] = true
	}
	for _, s := range catalog.Symptoms {
		for _, id := range s.Articles {
			set[id] = true
		}
	}
	for _, p := range paths {
		set[p.article] = true
	}
	return set
}

// lockedSet holds the articles whose cards are not shown by themselves.
func lockedSet(index library) map[string]bool {
	set := map[string]bool{}
	for _, d := range index.Documents {
		if d.Locked || d.Door {
			set[d.ID] = true
		}
	}
	return set
}

// shut cuts an article for a visitor and says what is behind the cut. Very short
// ones stay whole.
func shut(article *content.PublicArticle, listed content.PublicSummary) *gate {
	whole := article.HTML
	if listed.Locked {
		article.HTML = ""
	} else if listed.Partial {
		article.HTML = opening(whole, listed.Door)
	}
	if len(article.HTML) == len(whole) {
		return nil
	}
	g := &gate{Locked: listed.Locked, hidden: map[string]bool{}}
	for _, h := range article.Headings {
		if !strings.Contains(article.HTML, `id="`+html.EscapeString(h.Slug)+`"`) {
			g.hidden[h.Slug] = true
			if h.Depth == 2 {
				g.Rest = append(g.Rest, h)
			}
		}
	}
	all, seen := 0, 0
	for _, b := range measure(whole) {
		all += b.height
	}
	for _, b := range measure(article.HTML) {
		seen += b.height
	}
	if all > 0 {
		g.Seen = float64(seen) / float64(all)
	}
	return g
}

// Percent is how far somebody has read who has read all that is shown.
func (g *gate) Percent() int { return int(g.Seen * 100) }

// Behind tells the contents which of its lines lead behind the gate.
func (g *gate) Behind(slug string) bool { return g != nil && g.hidden[slug] }

var tags = regexp.MustCompile(`<[^>]*>`)

func written(part string) (n int) {
	for _, r := range html.UnescapeString(tags.ReplaceAllString(part, "")) {
		if !unicode.IsSpace(r) {
			n++
		}
	}
	return n
}

var codeBlocks = regexp.MustCompile(`(?s)<pre[ >].*?</pre>|<div class="code-bar">.*?</div>`)

// told counts what somebody reads as sentences: code and its tools do not say
// what an article is like.
func told(part string) int { return written(codeBlocks.ReplaceAllString(part, "")) }

const (
	sampleLeast = 300 // letters of text without which a sample says nothing
	doorLeast   = 500 // and for the articles a reader is sent to first
)

// opening is what a visitor reads: a third, and where that is too little a whole
// section, up to two thirds of the text. A door shows whole sections until they
// say enough, however long the article is.
func opening(body string, door bool) string {
	least, first := sampleLeast, third(body)
	if len(first) == len(body) || !door && told(first) >= least {
		return first
	}
	if door {
		least, first = doorLeast, ""
	}
	parts := outermost(body)
	all, words, size := 0, 0, 0
	for _, p := range parts {
		all += written(p)
	}
	best := 0 // parts to show
	for i, p := range parts {
		if words >= least && size >= written(first) && i > 0 && heading(p) {
			return strings.Join(parts[:i], "") // a section ends here
		}
		size += written(p)
		words += told(p)
		if size*3 > all*2 {
			break
		}
		if !heading(p) && written(p) > 0 {
			best = i + 1
		}
	}
	// No section ends in time: as many whole paragraphs as say enough.
	words = 0
	for i, p := range parts[:best] {
		if words += told(p); words >= least && !heading(p) && len(strings.Join(parts[:i+1], "")) >= len(first) {
			return strings.Join(parts[:i+1], "")
		}
	}
	if more := strings.Join(parts[:best], ""); told(more) > told(first) {
		return more
	}
	return first
}

func heading(part string) bool {
	return strings.HasPrefix(part, "<h2") || strings.HasPrefix(part, "<h3")
}

// third keeps whole paragraphs from the beginning until a third of the text is
// told. It never ends on a heading, and one long block does not carry it past
// the half.
func third(body string) string {
	parts := outermost(body)
	sizes, all := make([]int, len(parts)), 0
	for i, p := range parts {
		sizes[i] = written(p)
		all += sizes[i]
	}
	if all < 600 {
		return body // shorter than its own invitation
	}
	told, last := 0, 0
	for i := range parts {
		if told*3 >= all || told > 0 && (told+sizes[i])*2 > all {
			break
		}
		told += sizes[i]
		last = i + 1
	}
	for last > 0 && (strings.HasPrefix(parts[last-1], "<h") && !strings.HasPrefix(parts[last-1], "<hr") || sizes[last-1] == 0) {
		last--
	}
	if last == 0 || told*3 > all*2 {
		return "" // one block is nearly everything
	}
	return strings.Join(parts[:last], "")
}

// outermost cuts rendered text into its outermost elements, with the space and
// the anchors between them kept at the element that follows.
func outermost(body string) (parts []string) {
	depth, from := 0, 0
	for at := 0; ; {
		start := strings.IndexByte(body[at:], '<')
		if start < 0 {
			if strings.TrimSpace(body[from:]) != "" {
				parts = append(parts, body[from:])
			}
			return parts
		}
		start += at
		end := strings.IndexByte(body[start:], '>')
		if end < 0 {
			return append(parts, body[from:])
		}
		end += start + 1
		at = end
		if strings.HasPrefix(body[start:], "<!--") {
			at = afterComment(body, start)
			continue
		}
		if body[start+1] == '/' {
			if depth--; depth == 0 {
				parts, from = append(parts, strings.TrimLeft(body[from:end], "\n ")), end
			}
			continue
		}
		tag := body[start+1 : end-1]
		if i := strings.IndexAny(tag, " /\n"); i >= 0 {
			tag = tag[:i]
		}
		if single(tag, body[start:end]) {
			if depth == 0 {
				parts, from = append(parts, strings.TrimLeft(body[from:end], "\n ")), end
			}
		} else {
			depth++
		}
	}
}

// single tells the elements that have no end of their own.
func single(tag, whole string) bool {
	switch tag {
	case "img", "br", "hr", "input", "wbr", "source", "col", "embed", "track", "area":
		return true
	}
	return strings.HasSuffix(whole, "/>")
}

// afterComment is where a comment that begins at start is over. The renderer
// leaves one wherever it has left out raw HTML.
func afterComment(body string, start int) int {
	if end := strings.Index(body[start:], "-->"); end >= 0 {
		return start + end + 3
	}
	return len(body)
}

// veil greys the part of the drawing that is not shown; its sections lead to
// the gate.
func (s *section) veil(g *gate) {
	if s.Drawing == "" {
		return
	}
	drawing := string(s.Drawing)
	for slug := range g.hidden {
		drawing = strings.ReplaceAll(drawing, `<a href="#`+html.EscapeString(slug)+`" class="s-a"`, `<a href="#more" class="s-a is-behind"`)
	}
	from := g.Seen * sectionWidth
	cover := `<rect x="` + short(from) + `" y="0" width="` + short(sectionWidth-from) + `" height="40" class="s-veil"/>`
	if i := strings.Index(drawing, "<a "); i >= 0 {
		drawing = drawing[:i] + cover + drawing[i:]
	}
	s.Drawing = template.HTML(drawing)
}
