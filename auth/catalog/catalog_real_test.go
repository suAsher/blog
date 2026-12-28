package catalog

import (
	"encoding/json"
	"os"
	"testing"
)

// A check against a copy of the real articles, run by hand:
// CATALOG_DOCS=/path/all.json go test ./catalog -run Real -v
func TestRealArticles(t *testing.T) {
	path := os.Getenv("CATALOG_DOCS")
	if path == "" {
		t.Skip("set CATALOG_DOCS to a JSON list of articles")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var docs []Doc
	if err := json.Unmarshal(data, &docs); err != nil {
		t.Fatal(err)
	}
	c := Build(docs)
	t.Logf("%+v revision %s", c.Counts(), c.Revision)
	for _, g := range c.Groups {
		for _, ch := range g.Chapters {
			t.Logf("%s | %s %s | %d 小节 %d 篇 %d 工具 | 课程 %s %d | %s", g.Title, ch.Key, ch.Title, len(ch.Sections), ch.Texts, ch.Tools, ch.Course, ch.Lessons, ch.Note)
		}
	}
	links := 0
	for key, ids := range c.sequences {
		links += len(ids) - 1
		for i, id := range ids {
			w := c.Way(id, "", "")
			if (i == 0) != (w.Prev == nil) || (i == len(ids)-1) != (w.Next == nil) {
				t.Errorf("%s ends wrongly at %s", key, id)
			}
			if w.Next != nil && c.Way(w.Next.Article.ID, "", "").Prev.Article.ID != id {
				t.Errorf("%s is not symmetric at %s", key, id)
			}
		}
	}
	steps := 0
	for _, tr := range c.Trails {
		steps += len(tr.Steps)
		t.Logf("路线 %s %s %d", tr.Key, tr.Title, len(tr.Steps))
	}
	t.Logf("sequences %d links %d, trail steps %d", len(c.sequences), links, steps)
	for _, p := range c.Problems {
		t.Logf("problem %s %s", p.Kind, p.Text)
	}
	find := func(title string) string {
		for _, d := range docs {
			if len(d.Title) >= len(title) && d.Title[:len(title)] == title {
				return d.ID
			}
		}
		t.Fatalf("no %s", title)
		return ""
	}
	show := func(title, trail string) {
		w := c.Way(find(title), trail, "x")
		prev, next := "—", "—"
		if w.Prev != nil {
			prev = w.Prev.Article.Title
		}
		if w.Next != nil {
			next = w.Next.Article.Title
		}
		t.Logf("%s [%s] %d/%d ← %s | → %s", title, w.Name, w.At, w.Of, prev, next)
	}
	show("Go 198", "")
	show("Go 198", "service")
	show("工程手记 04", "")
	show("工程手记 04", "gpu")
	show("GB300 实测 09", "")
	show("Go 005", "")
	show("Go 200", "")
	for _, q := range []string{"Go 37", "Go 201", "k8s svc", "Service", "Dockerfile", "etcd 修订与监听", "MPS", "ＧＯ　０３７", "xyzzy"} {
		r := c.Search(q)
		first := "—"
		if len(r.Lessons) > 0 {
			first = r.Lessons[0].Article.Title + " " + r.Lessons[0].Place.Section.Key
		} else if len(r.Articles) > 0 {
			first = r.Articles[0].Why + " " + r.Articles[0].Article.Title
		}
		t.Logf("搜 %q 共 %d：文章 %d 小节 %d 速查 %d 路线 %d | 首条 %s | %s", q, r.Total(), len(r.Articles)+r.More, len(r.Sections), len(r.Jumps), len(r.Trails), first, r.Note)
		for _, j := range r.Jumps {
			t.Logf("    速查 %s %v → %s%s", j.Title, j.Sections, j.Article, j.Fragment)
		}
	}
}
