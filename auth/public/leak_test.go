package public

import (
	"html"
	"os"
	"regexp"
	"strings"
	"testing"

	"asher.space/auth/content"
)

var spaces = regexp.MustCompile(`\s+`)

func plainText(s string) string {
	return spaces.ReplaceAllString(html.UnescapeString(tags.ReplaceAllString(s, "")), "")
}

// named tells whether a piece of text is nothing but the end of one title and
// the beginning of another, as they stand under each other in a list.
func named(titles string, piece []rune) bool {
	for i := range len(piece) + 1 {
		if strings.Contains(titles, string(piece[:i])) && strings.Contains(titles, string(piece[i:])) {
			return true
		}
	}
	return false
}

// TestNothingLeaksFromRealArticles runs over a copy of the real articles when
// one is named: LEAK_DATA=/path/to/content go test ./public -run Leaks -v
func TestNothingLeaksFromRealArticles(t *testing.T) {
	root := os.Getenv("LEAK_DATA")
	if root == "" {
		t.Skip("no data named")
	}
	store, err := content.NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	h, whole := New(store, Site{Origin: "https://blog.example"}), New(store, Site{Origin: "https://blog.example", Member: true})
	index, err := h.index()
	if err != nil {
		t.Fatal(err)
	}
	all, _ := whole.index()
	titles := ""
	for _, d := range index.Documents {
		titles += plainText(d.Title) // the directory names them on every page
	}
	count, sum, looked := map[string]int{}, 0.0, 0
	for _, d := range index.Documents {
		page := plainText(get(t, h, "/blog/"+d.ID+"/").Body.String())
		full, err := store.PublicArticle(d.ID, publicSet(all))
		if err != nil {
			t.Fatal(err)
		}
		cut := full
		g := shut(&cut, d)
		switch {
		case d.Locked:
			count["title"]++
		case g != nil:
			count["part"]++
			sum += float64(written(cut.HTML)) / float64(written(full.HTML))
		case d.Partial:
			count["short, whole"]++
			t.Logf("whole: %s (%d)", d.Title, written(full.HTML))
		default:
			count["directory"]++
		}
		if g == nil {
			continue
		}
		// Every paragraph behind the gate is looked for in the page that was sent.
		for _, part := range outermost(full.HTML)[len(outermost(cut.HTML)):] {
			text := []rune(plainText(part))
			if len(text) < 60 {
				continue
			}
			looked++
			if piece := string(text[10:50]); !strings.Contains(plainText(cut.HTML+d.Description), piece) && !named(titles, []rune(piece)) && strings.Contains(page, piece) {
				t.Errorf("%s sends %q", d.Title, piece)
			}
		}
	}
	t.Logf("%d pieces looked for; %v, on average %.2f of a text is shown", looked, count, sum/float64(max(count["part"], 1)))
}
