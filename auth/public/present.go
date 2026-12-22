package public

import (
	"html"
	"regexp"
	"strings"
	"unicode"

	"asher.space/auth/content"
)

var (
	codeBlock  = regexp.MustCompile(`(?s)<pre><code class="language-([^"]*)">(.*?)</code></pre>`)
	cellAlign  = regexp.MustCompile(`<(t[dh]) style="text-align:(left|center|right)">`)
	markup     = regexp.MustCompile(`<[^>]*>`)
	preBlock   = regexp.MustCompile(`(?s)<pre>.*?</pre>`)
	aboutNames = []string{"关于", "关于我", "about"}
)

// present adapts rendered Markdown to a page without scripts or inline styles.
// Feeds keep the plain version: their readers do not load our stylesheet.
func present(body string) string {
	body = cellAlign.ReplaceAllString(body, `<$1 class="align-$2">`)
	return codeBlock.ReplaceAllStringFunc(body, func(block string) string {
		parts := codeBlock.FindStringSubmatch(block)
		return `<pre><code class="language-` + parts[1] + `">` +
			highlight(html.UnescapeString(parts[1]), html.UnescapeString(parts[2])) + `</code></pre>`
	})
}

const (
	minLeadRunes = 24
	maxLeadRunes = 90
)

// lead shortens a summary to its opening sentence for lists and page headers.
// A very short opening brings the next sentence along.
func lead(description string) string {
	runes := []rune(strings.TrimSpace(description))
	end := 0
	for i, r := range runes {
		stop := strings.ContainsRune("。！？!?", r) || r == '.' && (i+1 == len(runes) || unicode.IsSpace(runes[i+1]))
		if !stop {
			continue
		}
		next := i + 1
		for next < len(runes) && strings.ContainsRune("”’」』）)\"", runes[next]) {
			next++
		}
		if next > maxLeadRunes {
			break
		}
		end = next
		if end >= minLeadRunes {
			break
		}
	}
	if end >= minLeadRunes || end == len(runes) {
		return string(runes[:end])
	}
	if len(runes) > maxLeadRunes {
		return strings.TrimRightFunc(string(runes[:maxLeadRunes]), func(r rune) bool { return unicode.IsSpace(r) || unicode.IsPunct(r) }) + "…"
	}
	return string(runes)
}

// repeatsOpening reports whether a summary mostly restates how the text starts,
// so that readers do not go through the same sentences twice.
func repeatsOpening(summary, body string) bool {
	opening := letters(html.UnescapeString(markup.ReplaceAllString(preBlock.ReplaceAllString(body, " "), " ")), 260)
	pairs := map[[2]rune]bool{}
	for i := 1; i < len(opening); i++ {
		pairs[[2]rune{opening[i-1], opening[i]}] = true
	}
	words := letters(summary, len(summary))
	if len(words) < 2 {
		return true
	}
	shared := 0
	for i := 1; i < len(words); i++ {
		if pairs[[2]rune{words[i-1], words[i]}] {
			shared++
		}
	}
	return shared*2 >= len(words)-1
}

func letters(value string, limit int) []rune {
	out := []rune{}
	for _, r := range value {
		if len(out) == limit {
			break
		}
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			out = append(out, unicode.ToLower(r))
		}
	}
	return out
}

// takeAbout removes the page that introduces the author from the articles. It is
// an ordinary public document titled 关于, so it is written like any other.
func takeAbout(documents []content.PublicSummary) (*content.PublicSummary, []content.PublicSummary) {
	for i, d := range documents {
		for _, name := range aboutNames {
			if strings.EqualFold(strings.TrimSpace(d.Title), name) {
				rest := append(append([]content.PublicSummary{}, documents[:i]...), documents[i+1:]...)
				return &d, rest
			}
		}
	}
	return nil, documents
}
