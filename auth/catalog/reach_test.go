package catalog

import (
	"strings"
	"testing"
)

func searched(t *testing.T, c *Catalog, ask Request) *Results {
	t.Helper()
	r := c.Search(ask.Query)
	c.narrow(publicSite, r, ask)
	return r
}

var publicSite = Site{Public: true, Article: "/blog/", Catalog: "/blog/catalog/", Paths: true}

func TestEveryArticleFoundCanBeReached(t *testing.T) {
	c := Build(sample())
	first := searched(t, c, Request{Query: "go"})
	if len(first.Articles) != listedHits || first.More == 0 || first.Texts != listedHits+first.More || first.MoreAt == "" {
		t.Fatalf("listed %d, more %d of %d", len(first.Articles), first.More, first.Texts)
	}
	all := searched(t, c, Request{Query: "go", Show: 5000})
	if len(all.Articles) != first.Texts || all.More != 0 || all.Total() != first.Total() {
		t.Errorf("asked for all: %d of %d, total %d and %d", len(all.Articles), first.Texts, all.Total(), first.Total())
	}
	if one := searched(t, c, Request{Query: "go", Kind: "place"}); len(one.Articles) != 0 || len(one.Chapters) != 1 || one.Total() != first.Total() {
		t.Errorf("one kind: %d articles, %d chapters", len(one.Articles), len(one.Chapters))
	}
	ordered := searched(t, c, Request{Query: "service", Sort: "chapter"})
	for i := 1; i < len(ordered.Articles); i++ {
		if ordered.Articles[i].Place.Section.Key < ordered.Articles[i-1].Place.Section.Key {
			t.Error("not in the order of the chapters")
		}
	}
	// A choice that no longer fits is dropped, not answered with nothing.
	if odd := searched(t, c, Request{Query: "go", In: "99", Kind: "none", Sort: "x"}); len(odd.Articles) != listedHits {
		t.Error("an unknown choice hides the results")
	}
}

func TestSearchKnowsCoursesRoutesAndEntrances(t *testing.T) {
	c := Build(sample())
	for query, want := range map[string]string{"Go 课程": "Go", "golang 教程": "Go", "k8s": "Kubernetes", "K8S": "Kubernetes"} {
		r := searched(t, c, Request{Query: query})
		if len(r.Chapters) == 0 || !strings.Contains(r.Chapters[0].Title, want) {
			t.Errorf("%s: no chapter %s", query, want)
		}
	}
	if r := searched(t, c, Request{Query: "学习路线"}); len(r.Trails) != 1 || len(r.Entrances) < 2 {
		t.Errorf("routes: %d trails, %d entrances", len(r.Trails), len(r.Entrances))
	}
	if r := searched(t, c, Request{Query: "Service 路线"}); len(r.Trails) != 1 {
		t.Error("a route by its subject")
	}
	if r := searched(t, c, Request{Query: "收藏"}); len(r.Entrances) != 1 || r.Entrances[0].Address(publicSite) != "/blog/me/" {
		t.Error("an entrance by another name")
	}
}

func TestLinksOfTheTextStayOnTheRoute(t *testing.T) {
	c := Build(sample())
	key := c.Trails[0].Key
	body := `<a href="https://blog.example/blog/` + id(12) + `/">下一步</a> <a href="/blog/` + id(203) + `/#gate">网关</a> <a href="/blog/` + id(300) + `/">别的</a>`
	got := c.Along(publicSite, key, body)
	for _, want := range []string{
		`href="https://blog.example/blog/` + id(12) + `/?trail=` + key + `&amp;step=` + id(12)[:8] + `"`,
		`href="/blog/` + id(203) + `/?trail=` + key + `&amp;step=` + id(203)[:8] + `#gate"`,
		`href="/blog/` + id(300) + `/"`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in %s", want, got)
		}
	}
	if c.Along(publicSite, "none", body) != body {
		t.Error("an unknown route changes nothing")
	}
}
