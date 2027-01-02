package public

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"asher.space/auth/content"
)

type tally map[string]int

func (c tally) Count(name string) { c[name]++ }

type shelf struct {
	handler              *Handler
	store                *content.Store
	index, guide         string
	first, second, third string
	secret               string
	count                tally
}

// shelve publishes a small directory: one chapter with two sections, a route,
// and one private article that the guide mentions as well.
func shelve(t *testing.T, off func(string) bool) shelf {
	t.Helper()
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	public := func(title, source string) string {
		return publish(t, store, content.Content{Title: title, Description: title + "的摘要", Date: "2026-11-20", Visibility: "public", Source: source})
	}
	s := shelf{store: store, count: tally{}}
	s.first = public("先认识对象", "正文一。\n\n## 小节\n\n内容。")
	s.third = public("最后看网关", "正文三。")
	s.second = public("Kubernetes Service 详解｜端口", fmt.Sprintf("正文二。\n\n---\n\n[上一节　对象](/articles/%s/) · [下一节　网关](/articles/%s/)", s.first, s.third))
	s.secret = publish(t, store, content.Content{Title: "私密笔记", Date: "2026-11-20", Source: "不公开"})
	link := func(id, text string) string { return "- [" + text + "](/articles/" + id + "/)\n" }
	s.guide = public("技术目录 01｜Kubernetes，读懂集群", "## 01.01 对象与流量\n\n从对象开始。\n\n"+link(s.first, "对象")+link(s.second, "Service")+link(s.secret, "机密标题")+link(s.third, "网关")+
		"\n**直达小节**　[小节在这里](/articles/"+s.first+"/#小节)\n")
	s.index = public("技术栈索引｜都在这里", "**平台**\n\n"+link(s.guide, "01　Kubernetes")+"\n---\n\n## 阅读路线\n\n### 1 · Service 从原理到排障\n\n"+
		"1. [先看网关](/articles/"+s.third+"/)\n2. [再看端口](/articles/"+s.second+"/)\n")
	_ = store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorWhole})
	s.handler = New(store, Site{Origin: "https://blog.example", Title: "测试站", Author: "asher", Off: off})
	s.handler.Count(s.count)
	return s
}

func TestDirectoryIsPublicAndHidesPrivateArticles(t *testing.T) {
	s := shelve(t, nil)
	for path, want := range map[string]string{
		"/blog/catalog/":                 "Kubernetes",
		"/blog/catalog/01/":              "先认识对象",
		"/blog/catalog/?view=components": "小节在这里",
		"/blog/catalog/?view=trails":     "Service 从原理到排障",
		"/blog/catalog/?q=k8s+svc":       "Service 详解",
		"/blog/catalog/tree/01/":         "最后看网关",
	} {
		response := get(t, s.handler, path)
		body := response.Body.String()
		if response.Code != 200 || !strings.Contains(body, want) {
			t.Errorf("%s: %d without %q", path, response.Code, want)
		}
		for _, leak := range []string{s.secret, "机密标题", "私密笔记"} {
			if strings.Contains(body, leak) {
				t.Errorf("%s leaks %q", path, leak)
			}
		}
	}
	for path, code := range map[string]int{"/blog/catalog/99/": 404, "/blog/catalog/tree/99/": 404, "/blog/catalog/01": 301, "/blog/field/": 404} {
		if got := get(t, s.handler, path).Code; got != code {
			t.Errorf("%s: %d, want %d", path, got, code)
		}
	}
	if part := get(t, s.handler, "/blog/catalog/?q=service&part=body").Body.String(); strings.Contains(part, "<html") || !strings.Contains(part, "cat-found") {
		t.Error("results while typing are a piece of the page")
	}
}

func TestDirectoryPolicyAndIndexing(t *testing.T) {
	s := shelve(t, nil)
	page := get(t, s.handler, "/blog/catalog/")
	policy := page.Header().Get("Content-Security-Policy")
	if !strings.Contains(policy, "connect-src 'self'") || !strings.Contains(policy, "default-src 'none'") || strings.Contains(policy, "unsafe") {
		t.Errorf("policy %q", policy)
	}
	// The search fields are plain forms: they have to be allowed to reach this site.
	if !strings.Contains(policy, "form-action 'self'") || !strings.Contains(get(t, s.handler, "/blog/").Header().Get("Content-Security-Policy"), "form-action 'self'") {
		t.Error("searching with Enter is refused by the page's own policy")
	}
	for _, path := range []string{"/blog/catalog/", "/blog/catalog/?q=x", "/blog/", "/blog/" + s.second + "/", "/feed.xml", "/blog/me/"} {
		if tag := get(t, s.handler, path).Header().Get("X-Robots-Tag"); !strings.Contains(tag, "noindex") || !strings.Contains(tag, "noarchive") {
			t.Errorf("%s may be collected: %q", path, tag)
		}
	}
	// Every page has the search over it, which asks this site and no other.
	if !strings.Contains(get(t, s.handler, "/blog/").Header().Get("Content-Security-Policy"), "connect-src 'self';") {
		t.Error("the search over the front page cannot ask for anything")
	}
}

func TestArticleHasOnePairOfReadingLinks(t *testing.T) {
	s := shelve(t, nil)
	plain := get(t, s.handler, "/blog/"+s.second+"/").Body.String()
	if strings.Contains(plain, "上一节　对象") || strings.Count(plain, `rel="prev"`) != 1 || strings.Count(plain, `rel="next"`) != 1 {
		t.Error("the hand-written line says the same and is folded into the page's own links")
	}
	if !strings.Contains(plain, `rel="canonical" href="https://blog.example/blog/`+s.second+`/"`) {
		t.Error("canonical address")
	}
	route := get(t, s.handler, "/blog/"+s.second+"/?trail=service&step="+s.second[:8]).Body.String()
	if !strings.Contains(route, "第 2 / 2 步") || strings.Contains(route, `rel="next"`) || !strings.Contains(route, `rel="canonical" href="https://blog.example/blog/`+s.second+`/"`) {
		t.Error("the route decides, and the canonical address stays that of the article")
	}
	if feed := get(t, s.handler, "/feed.xml").Body.String(); strings.Contains(feed, "上一节　对象") || !strings.Contains(feed, "<title>") {
		t.Error("the feed names the articles and does not carry them")
	}
}

func TestOwnPagerStaysWhenItSaysSomethingElse(t *testing.T) {
	a, b, c := strings.Repeat("a", 32), strings.Repeat("b", 32), strings.Repeat("c", 32)
	line := func(x, y string) string {
		return `<p>正文</p><hr><p><a href="https://blog.example/blog/` + x + `/">上一节　甲</a> · <a href="/blog/` + y + `/">下一节　乙</a></p>`
	}
	if got := dropOwnPager(line(a, b), []string{a, b}); got != "<p>正文</p>" {
		t.Errorf("same: %s", got)
	}
	for _, other := range [][]string{{a, c}, {b, a}, {a}, nil} {
		if got := dropOwnPager(line(a, b), other); got != line(a, b) {
			t.Errorf("%v: %s", other, got)
		}
	}
	mixed := `<p>参考 <a href="https://go.dev/">官方文档</a>，<a href="/blog/` + a + `/">上一节</a></p>`
	if dropOwnPager(mixed, []string{a}) != mixed {
		t.Error("a paragraph with other links is not a pager")
	}
}

func TestFeaturesCanBeSwitchedOffAlone(t *testing.T) {
	s := shelve(t, func(name string) bool { return name == "catalog" })
	if get(t, s.handler, "/blog/catalog/").Code != 404 {
		t.Error("the directory is off")
	}
	article := get(t, s.handler, "/blog/"+s.second+"/")
	if article.Code != 200 || strings.Contains(article.Body.String(), "/blog/catalog/") || !strings.Contains(article.Body.String(), "上一节　对象") {
		t.Error("the article reads as before when the directory is off")
	}
	s = shelve(t, func(name string) bool { return name == "trails" })
	if body := get(t, s.handler, "/blog/"+s.second+"/?trail=service&step="+s.second[:8]).Body.String(); strings.Contains(body, "步") || !strings.Contains(body, `rel="next"`) {
		t.Error("without routes the chapter's own order is used")
	}
}

func TestTotalsHoldNamesAndNothingElse(t *testing.T) {
	s := shelve(t, nil)
	visit := func(path, from, agent string) {
		r := httptest.NewRequest(http.MethodGet, "https://blog.example"+path, nil)
		r.Header.Set("User-Agent", agent)
		if from != "" {
			r.Header.Set("Referer", from)
		}
		s.handler.ServeHTTP(httptest.NewRecorder(), r)
	}
	const person = "Mozilla/5.0 Safari"
	visit("/blog/catalog/", "", person)
	visit("/blog/catalog/", "", "Googlebot/2.1")
	visit("/blog/catalog/?q=service", "", person)
	visit("/blog/catalog/?q=service&part=body", "", person)
	visit("/blog/catalog/?q=zzzz", "", person)
	visit("/blog/"+s.first+"/", "https://blog.example/blog/catalog/01/", person)
	visit("/blog/"+s.second+"/", "https://blog.example/blog/"+s.first+"/", person)
	visit("/blog/"+s.second+"/", "https://elsewhere.example/blog/catalog/", person)
	want := tally{"打开技术目录": 1, "目录搜索，有结果": 1, "目录搜索，没找到": 1, "从目录进入文章": 1, "用上一篇、下一篇翻页": 1}
	if fmt.Sprint(s.count) != fmt.Sprint(want) {
		t.Errorf("got %v, want %v", s.count, want)
	}
}

func TestFrontPagePutsChaptersAtTheirPart(t *testing.T) {
	s := shelve(t, nil)
	front := get(t, s.handler, "/blog/").Body.String()
	for _, want := range []string{`class="plate plate-wide"`, `class="plate plate-medium"`, `class="plate plate-narrow"`, `<a href="/blog/catalog/01/" class="lk lk-m"`,
		`data-note="01"`, "Kubernetes，3 篇", "最近发布", "先认识对象", `<body class="home">`} {
		if !strings.Contains(front, want) {
			t.Errorf("front page misses %q", want)
		}
	}
	if strings.Contains(front, "私密笔记") || strings.Contains(front, s.secret) || strings.Contains(front, "技术栈索引") {
		t.Error("the front page shows a private article or an index among the newest")
	}
	// None of the chosen articles exists here, so their parts are left out as a whole.
	for _, gone := range []string{"data-path=", "data-trace=", "代表作", "从遇到的问题进", "图上还没有位置", "787.79", "style=", "<script>"} {
		if strings.Contains(front, gone) {
			t.Errorf("front page has %q", gone)
		}
	}
	topic := get(t, s.handler, "/blog/?topic=平台").Body.String()
	if !strings.Contains(topic, `href="/blog/catalog/01/"`) || !strings.Contains(topic, "对象与流量") || strings.Contains(topic, "data-stage") {
		t.Error("the old address of a topic lists its chapters")
	}
	if !strings.Contains(get(t, s.handler, "/blog/?view=latest").Body.String(), `class="row"`) || get(t, s.handler, "/blog/?topic=没有").Code != 404 {
		t.Error("latest list or unknown topic")
	}
}

func TestChapterPageKeepsReadingOrder(t *testing.T) {
	s := shelve(t, nil)
	chapter := get(t, s.handler, "/blog/catalog/01/").Body.String()
	first, second, third := strings.Index(chapter, s.first), strings.Index(chapter, "Service 详解"), strings.Index(chapter, "最后看网关")
	if first < 0 || first > second || second > third {
		t.Error("the order of the guide")
	}
	for _, want := range []string{`data-current><summary>主题</summary>`, `data-here="01"`, `id="01.01"`, `href="#01.01" data-s="01.01"`, `class="ch" data-chapter data-tone="blue"`, `class="ch-cut"`, "从第一篇读起", "从对象开始。", "直达段落", "#%E5%B0%8F%E8%8A%82", "1 个小节，3 篇"} {
		if !strings.Contains(chapter, want) {
			t.Errorf("chapter misses %q", want)
		}
	}
	if strings.Contains(chapter, "cat-tree") || strings.Contains(chapter, "data-stage") || strings.Contains(chapter, `id="in-q"`) {
		t.Error("no tree, no rings, and no field for three articles")
	}
	if strings.Contains(chapter, "band-w") {
		t.Error("the machine stands only above the chapters that are about it")
	}
	if empty := get(t, s.handler, "/blog/catalog/?q=没有这个词").Body.String(); !strings.Contains(empty, "没有找到") || !strings.Contains(empty, `href="/blog/#problems"`) {
		t.Error("an empty answer leads on")
	}
	if missing := get(t, s.handler, "/blog/nothing/"); missing.Code != 404 || !strings.Contains(missing.Body.String(), `action="/blog/catalog/"`) {
		t.Error("a missing page offers the search")
	}
}

func TestFrontPageWithoutADirectory(t *testing.T) {
	f := setup(t)
	front := get(t, f.handler, "/blog/").Body.String()
	for _, want := range []string{`class="plate band is-tall"`, "右边是同一个集群", `class="row"`, `<body class="home">`} {
		if !strings.Contains(front, want) {
			t.Errorf("misses %q", want)
		}
	}
	for _, gone := range []string{"/blog/catalog/", "plate-wide", "图外的工具"} {
		if strings.Contains(front, gone) {
			t.Errorf("leads to a directory that is not there: %q", gone)
		}
	}
	if missing := get(t, f.handler, "/blog/nothing/").Body.String(); strings.Contains(missing, "/blog/catalog/") {
		t.Error("nor does a missing page")
	}
}

func TestLinesBackToTheDirectoryAreLeftOut(t *testing.T) {
	body := `<p id="p-1"><a href="/blog/a/">返回分章目录</a>　·　第 40 章 · 第 3 节</p>` + "\n<p>正文。</p>\n" +
		`<blockquote>` + "\n" + `<p id="p-2">第 40 章 · 综合实战　·　<code>go run main.go</code></p>` + "\n</blockquote>\n<p>结尾。</p>\n<hr>\n" + `<p><a href="/blog/b/">返回技术栈索引 · Go 工程实践</a></p>`
	got := quietNav(body)
	if strings.Contains(got, "返回") || strings.Contains(got, "<hr>") || !strings.Contains(got, "正文。") || !strings.Contains(got, "结尾。") || !strings.Contains(got, `class="run-line"`) || !strings.Contains(got, "go run main.go") {
		t.Errorf("%s", got)
	}
	for _, keep := range []string{`<p><a href="/blog/a/">返回值</a>要检查</p>`, `<p><a href="/blog/a/">返回分章目录</a>以前，先看 <a href="/x">这里</a></p>`} {
		if quietNav(keep) != keep {
			t.Errorf("changed: %s", quietNav(keep))
		}
	}
}
