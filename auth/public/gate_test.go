package public

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func long(marks ...string) string {
	var b strings.Builder
	for _, m := range marks {
		b.WriteString("## " + m + "\n\n" + strings.Repeat("这一段讲"+m+"。", 60) + "\n\n")
	}
	return b.String()
}

func TestAVisitorReadsAThirdAndNoMore(t *testing.T) {
	f := setup(t)
	source := long("开头", "中间", "后来", "再后来", "结尾") + "最后一句秘密。\n"
	part := publish(t, f.store, content.Content{Title: "部分公开", Date: "2026-12-01", Category: "编程语言", Visibility: "public", Source: source})
	title := publish(t, f.store, content.Content{Title: "只有标题", Description: "讲这件事的一句话", Date: "2026-12-01", Category: "GPU 互联与 RDMA", Visibility: "public", Source: source})
	none := publish(t, f.store, content.Content{Title: "完全不见", Date: "2026-12-01", Category: "内部", Visibility: "public", Source: source})
	guide := publish(t, f.store, content.Content{Title: "技术目录 05｜导读", Date: "2026-12-01", Visibility: "public",
		Source: "先读这几篇。\n\n- [部分公开](https://blog.example/blog/" + part + "/)\n- [完全不见](https://blog.example/blog/" + none + "/)，讲内部的事\n\n| 篇 | 讲什么 |\n| --- | --- |\n| [完全不见](/articles/" + none + "/) | 内部的表 |\n| 别的 | 留着 |\n\n正文里也提到 [[完全不见]] 一次。\n"})
	policy := content.VisitorPolicy{Groups: map[string]string{"编程语言": "part", "GPU 互联与 RDMA": "title", "内部": "none"}, Other: "whole"}
	if err := f.store.SetVisitorPolicy(policy); err != nil {
		t.Fatal(err)
	}

	f.handler.Invalidate()

	page := get(t, f.handler, "/blog/"+part+"/").Body.String()
	for _, want := range []string{"这一段讲开头", `id="more"`, "登录后读完后面的部分", `<li>结尾</li>`, `href="/login/?join=1&amp;next=%2Fblog%2F` + part, `class="is-behind" href="#more"`, "s-veil"} {
		if !strings.Contains(page, want) {
			t.Errorf("the beginning misses %q", want)
		}
	}
	for _, gone := range []string{"这一段讲结尾", "这一段讲再后来", "最后一句秘密"} {
		if strings.Contains(page, gone) {
			t.Errorf("sent to a visitor: %q", gone)
		}
	}
	page = get(t, f.handler, "/blog/"+title+"/").Body.String()
	if !strings.Contains(page, "只有标题") || !strings.Contains(page, "登录后阅读这一篇") || strings.Contains(page, "这一段讲") {
		t.Error("a locked article shows its title and nothing of its text")
	}
	if get(t, f.handler, "/blog/"+none+"/").Code != http.StatusNotFound {
		t.Error("a hidden article does not exist for a visitor")
	}
	for _, path := range []string{"/feed.xml", "/feed.xml?all=1", "/sitemap.xml", "/blog/?view=latest", "/blog/me/titles.json", "/blog/graph/data.json", "/blog/" + guide + "/", "/blog/catalog/?q=" + url.QueryEscape("完全") + "&part=body"} {
		body := get(t, f.handler, path).Body.String()
		if strings.Contains(body, none) || strings.Contains(body, "完全不见") || strings.Contains(body, "这一段讲结尾") || strings.Contains(body, "最后一句秘密") {
			t.Errorf("%s gives something away", path)
		}
	}
	if body := get(t, f.handler, "/blog/"+guide+"/").Body.String(); !strings.Contains(body, "部分公开</a>") || strings.Contains(body, "内部的") || !strings.Contains(body, "留着") || !strings.Contains(body, "一篇未公开的文章") {
		t.Error("a guide leaves out the lines of hidden articles and keeps the others")
	}
	for _, path := range []string{"/feed.xml", "/blog/catalog/?q=x&part=body"} {
		if h := get(t, f.handler, path).Header(); !strings.Contains(h.Get("Cache-Control"), "private") || h.Get("Vary") != "Cookie" {
			t.Errorf("%s would be shown again after signing in", path)
		}
	}
	// Whoever has signed in reads the same pages whole.
	members := New(f.store, Site{Origin: "https://blog.example", Member: true})
	for _, id := range []string{part, title, none} {
		if w := get(t, members, "/blog/"+id+"/"); !strings.Contains(w.Body.String(), "最后一句秘密") || strings.Contains(w.Body.String(), `id="more"`) || !strings.Contains(w.Header().Get("Cache-Control"), "private") {
			t.Error("a member reads everything")
		}
	}
	if cache := get(t, f.handler, "/blog/"+part+"/").Header().Get("Cache-Control"); !strings.Contains(cache, "no-cache") {
		t.Errorf("a page kept from before signing in would stay short: %q", cache)
	}
}

// Another request may ask for a new index while a page is being written.
func TestAPageKeepsItsMenuWhileTheIndexIsRenewed(t *testing.T) {
	s := shelve(t, nil)
	get(t, s.handler, "/blog/")
	s.handler.Invalidate()
	w := httptest.NewRecorder()
	if s.handler.notFound(w, nil); !strings.Contains(w.Body.String(), "menu-panel") {
		t.Error("a page has lost its menu")
	}
}

func TestTheCutKeepsWholeBlocks(t *testing.T) {
	p := func(n int) string { return "<p>" + strings.Repeat("字", n) + "</p>\n" }
	for name, c := range map[string]struct{ body, want string }{
		"short":           {p(300), p(300)},
		"never a heading": {p(300) + "<h2 id=\"a\">题</h2>\n" + p(700), p(300)},
		"stops at half":   {p(100) + "<pre><code>" + strings.Repeat("x", 900) + "</code></pre>\n" + p(100), p(100)},
		"one huge block":  {"<pre>" + strings.Repeat("x", 2000) + "</pre>" + p(50), ""},
	} {
		if got := third(c.body); strings.TrimSpace(got) != strings.TrimSpace(c.want) {
			t.Errorf("%s: %d of %d", name, len(got), len(c.body))
		}
	}
	if parts := outermost("<p>一</p>\n<span id=\"x\"></span><h2>二</h2><hr><ul><li>三</li></ul>"); len(parts) != 5 {
		t.Errorf("%q", parts)
	}
	if parts := outermost("<p>一<!-- raw HTML omitted -->二</p>\n<!-- raw HTML omitted -->\n<p>三<source src=\"x\"><path/></p>"); len(parts) != 2 {
		t.Errorf("comments are no elements: %q", parts)
	}
}

func TestASampleIsAWholeSection(t *testing.T) {
	p := func(n int) string { return "<p>" + strings.Repeat("字", n) + "</p>" }
	code := "<pre><code>" + strings.Repeat("x := 1\n", 200) + "</code></pre>"
	for name, c := range map[string]struct {
		body string
		door bool
		want string
	}{
		"enough is left alone":               {p(300) + "<h2>甲</h2>" + p(900), false, p(300)},
		"code is not a sample":               {p(60) + code + "<h2>甲</h2>" + p(360) + "<h2>乙</h2>" + p(900) + code, false, p(60) + code + "<h2>甲</h2>" + p(360)},
		"a door shows its first section":     {p(80) + "<h2>甲</h2>" + p(500) + "<h2>乙</h2>" + p(5000), true, p(80) + "<h2>甲</h2>" + p(500)},
		"a long section ends at a paragraph": {p(50) + "<h2>甲</h2>" + strings.Repeat(p(150), 12), true, p(50) + "<h2>甲</h2>" + strings.Repeat(p(150), 3)},
	} {
		if got := opening(c.body, c.door); got != c.want {
			t.Errorf("%s: %d letters of %d, want %d", name, written(got), written(c.body), written(c.want))
		}
	}
}

func TestTheFirstArticlesShowASection(t *testing.T) {
	s := shelve(t, nil)
	if err := s.store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorTitle}); err != nil {
		t.Fatal(err)
	}
	s.handler.Invalidate()
	index, err := s.handler.index()
	if err != nil {
		t.Fatal(err)
	}
	doors, locked := 0, 0
	for _, d := range index.Documents {
		switch {
		case d.Door && d.Partial && !d.Locked:
			doors++
		case d.Locked:
			locked++
		}
	}
	if doors == 0 || locked == 0 {
		t.Fatalf("%d doors, %d locked", doors, locked)
	}
	if first := index.directory.First(index.directory.Numbered()[0]); first == nil || first.Locked || !first.Partial {
		t.Error("the first article of a chapter ends at a wall")
	}
	if err := s.store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorTitle, Doors: content.VisitorTitle}); err != nil {
		t.Fatal(err)
	}
	s.handler.Invalidate()
	if index, _ = s.handler.index(); len(lockedSet(index)) == 0 || index.directory.First(index.directory.Numbered()[0]).Partial {
		t.Error("the administrator can close them")
	}
}
