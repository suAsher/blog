package public

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestLearningAndOwnReadingShowOnlyWhatIsPublic(t *testing.T) {
	s := shelve(t, nil)
	for path, wants := range map[string][]string{
		"/blog/learn/":             {`<h1>学习</h1>`, `data-route="`, `data-shelf="`, `从第一步开始`},
		"/blog/me/":                {`<h1>我的阅读</h1>`, `<noscript>`, `data-shelf="`},
		"/blog/catalog/?view=tags": {`<h1>标签</h1>`, `aria-current="page">标签</a>`},
	} {
		w := get(t, s.handler, path)
		body := w.Body.String()
		for _, want := range wants {
			if !strings.Contains(body, want) {
				t.Errorf("%s misses %s", path, want)
			}
		}
		if w.Code != 200 || strings.Contains(body, "style=") || strings.Contains(body, "/articles/") {
			t.Errorf("%s: %d, or an inline style, or a way into the signed-in pages", path, w.Code)
		}
	}
	if robots := get(t, s.handler, "/blog/me/").Header().Get("X-Robots-Tag"); !strings.Contains(robots, "noindex") {
		t.Error("one's own reading is no page to be found")
	}
	var titles map[string][2]string
	if err := json.Unmarshal(get(t, s.handler, "/blog/me/titles.json").Body.Bytes(), &titles); err != nil || titles[s.second][0] == "" {
		t.Fatal(err, titles)
	}
	menu := get(t, s.handler, "/blog/catalog/tree/menu/01/")
	if menu.Code != 200 || !strings.HasPrefix(strings.TrimSpace(menu.Body.String()), `<div class="cs"`) || strings.Contains(menu.Body.String(), "<html") {
		t.Error("what unfolds under the bar comes alone", menu.Code, menu.Body.String())
	}
	if w := get(t, s.handler, "/blog/learn/other"); w.Code != 404 {
		t.Error("nothing else lives below the page", w.Code)
	}
}
