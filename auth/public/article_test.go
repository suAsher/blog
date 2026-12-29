package public

import (
	"net/http/httptest"
	"strings"
	"testing"

	"asher.space/auth/catalog"
	"asher.space/auth/content"
)

func TestArticleSaysWhereItStands(t *testing.T) {
	s := shelve(t, nil)
	body := get(t, s.handler, "/blog/"+s.second+"/").Body.String()
	for _, want := range []string{
		`<nav class="crumb" aria-label="位置"><a href="/blog/catalog/">文章</a>`, `data-catalog-panel>章节</a>`, `<div class="cat-side" hidden>`,
		`<li class="here" aria-current="page">`, `同一小节`, `<div class="pager">`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("article misses %q", want)
		}
	}
	// The list of the section repeats the neighbours; only the pair says prev and next.
	if strings.Count(body, `rel="prev"`) != 1 || strings.Count(body, `rel="next"`) != 1 || strings.Contains(body, "data-leave-trail") || strings.Contains(body, "style=") {
		t.Error("one pair of reading links, no route, no inline style")
	}
	route := get(t, s.handler, "/blog/"+s.second+"/?trail=service&step="+s.second[:8]).Body.String()
	if strings.Count(route, "第 2 / 2 步") != 2 || strings.Count(route, "data-leave-trail") != 2 || !strings.Contains(route, `class="dots"`) || !strings.Contains(route, "这条路线读完了") {
		t.Error("a route is named above and below the text, and can be left at both")
	}
}

func TestRouteDots(t *testing.T) {
	got := string((&catalog.Way{At: 2, Of: 3}).Dots())
	if strings.Count(got, "<rect") != 3 || !strings.Contains(got, `x="17" y="1" width="8" height="8" class="on"`) || !strings.Contains(got, `viewBox="0 0 42 10"`) {
		t.Error(got)
	}
}

func TestMeasuredArticleShowsItsCard(t *testing.T) {
	f := setup(t)
	id := publish(t, f.handler.store, content.Content{Title: "B300 实测 01｜一次测量", Date: "2026-12-02", Visibility: "public", Source: "正文。"})
	ask := func(method, path, body string) {
		w, r := httptest.NewRecorder(), httptest.NewRequest(method, "/api/field/"+id+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		f.handler.store.FieldHTTP(w, r)
		if w.Code != 200 {
			t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body)
		}
	}
	ask("PUT", "", `{"version":0,"facts":{"kinds":["实测记录"],"project":"B300","components":[],"evidence":["真机实测"],"origin":"作者亲历","date":"","conditions":"并发 16 <b>","result":"增加到 624.84 GB/s","cost":"","limits":"只测了一种长度","status":"待验证","anchor":"","related":"","pick":false},"note":""}`)
	ask("POST", "/show", `{"version":1}`)
	body := get(t, New(f.handler.store, Site{Origin: "https://blog.example"}), "/blog/"+id+"/").Body.String()
	for _, want := range []string{`class="article has-fig"`, `<span>待验证</span>`, `<span class="nb">624.84 GB/s</span>`, `这张卡没有写`, `并发 16 &lt;b&gt;`} {
		if !strings.Contains(body, want) {
			t.Errorf("misses %q", want)
		}
	}
	void, conditions, text := strings.Index(body, "只测了一种长度"), strings.Index(body, "并发 16"), strings.Index(body, `<div class="prose">`)
	if void < 0 || void > conditions || conditions > text {
		t.Error("what was not covered comes first, and both before the text")
	}
	if plain := get(t, f.handler, "/blog/"+f.public+"/").Body.String(); strings.Contains(plain, `class="side"`) || strings.Contains(plain, "has-side") {
		t.Error("an ordinary article has no card")
	}
}
