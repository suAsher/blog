package public

import (
	"fmt"
	"html"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func plain(value string) string { return html.UnescapeString(markup.ReplaceAllString(value, "")) }

func TestHighlightKeepsTextAndEscapes(t *testing.T) {
	samples := map[string]string{
		"python":     "import os  # 说明\nif x < 1 and s == f\"<b>{x}</b>\":\n    print('''a\nb''', 0.5, v1_2)\n",
		"bash":       "set -eu # run\nfor i in 0 1; do echo \"$HOME ${x#y} $i\" 'it'; done\ncurl http://127.0.0.1:8000/v1 # it's fine\n",
		"yaml":       "apiVersion: v1\nspec:\n  - name: \"a<b\"   # note\n    image: busybox:1.36.1\n    port: 8000\n    ok: true\n",
		"json":       "{\"a\": [1, 2.5e3, null], \"b\": \"</code><script>\"}",
		"go":         "func main() { x := `raw` /* c */ + \"s\" // end\n}",
		"sql":        "SELECT a FROM t WHERE b = 'x' -- c\n",
		"promql":     "sum by (le) (rate(x_bucket{job=\"a\"}[5m]))",
		"dockerfile": "FROM alpine:3 # base\nRUN echo \"a\"\n",
		"ini":        "[main]\nkey = \"v\" ; note\n",
		"js":         "const a = `x ${b}`; // c\n",
		"c":          "#include <stdio.h>\nint main(void) { return 0; }",
		"text":       "<plain> & text",
		"python3":    "'unterminated\n\"\"\"open",
	}
	for language, code := range samples {
		got := highlight(language, code)
		if plain(got) != code {
			t.Errorf("%s changed the text:\n%q\n%q", language, code, plain(got))
		}
		if strings.Contains(got, "<script") || strings.Contains(got, "<b>") || strings.Contains(got, "<plain") {
			t.Errorf("%s left markup unescaped: %s", language, got)
		}
	}
	for _, c := range []struct{ language, code, want string }{
		{"python", "if x: # hi", `<span class="hl-k">if</span> x: <span class="hl-c"># hi</span>`},
		{"yaml", "port: 8000", `<span class="hl-a">port</span>: <span class="hl-n">8000</span>`},
		{"yaml", "image: busybox:1.36.1", `<span class="hl-a">image</span>: busybox:1.36.1`},
		{"bash", `echo "$A" $B`, `echo <span class="hl-s">&#34;$A&#34;</span> <span class="hl-a">$B</span>`},
		{"SQL", "select 1", `<span class="hl-k">select</span> <span class="hl-n">1</span>`},
		{"mermaid", "if a", "if a"},
	} {
		if got := highlight(c.language, c.code); got != c.want {
			t.Errorf("highlight(%q, %q) = %s", c.language, c.code, got)
		}
	}
	long := strings.Repeat("if ", maxHighlightBytes)
	if highlight("python", long) != long {
		t.Error("very long code should stay plain")
	}
}

func TestLead(t *testing.T) {
	long := strings.Repeat("很长的一句话", 30)
	for input, want := range map[string]string{
		"": "", "短摘要": "短摘要", "没有句号的摘要但是也不算长": "没有句号的摘要但是也不算长",
		"两个副本负载不均。按流量给各自的分位数加权，能算出服务整体的尾延迟吗？第三句。": "两个副本负载不均。按流量给各自的分位数加权，能算出服务整体的尾延迟吗？",
		"一台 16 核节点上的容器限额 2 核，用了 1.5 个核。第二句不出现。":   "一台 16 核节点上的容器限额 2 核，用了 1.5 个核。",
		"有两条轨迹最后都返回同一个结论，“吞吐一共提升了百分之十。”后面不出现。":    "有两条轨迹最后都返回同一个结论，“吞吐一共提升了百分之十。”",
		long: string([]rune(long)[:maxLeadRunes]) + "…",
	} {
		if got := lead(input); got != want {
			t.Errorf("lead(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestRepeatsOpening(t *testing.T) {
	body := "<p>同一个容器的三张 <code>CPU</code> 面板，读数差了一个数量级。</p><pre><code>完全不同的代码内容</code></pre>"
	if !repeatsOpening("同一个容器的三张 CPU 面板读数差了很多。", body) {
		t.Error("a restated opening should be recognised")
	}
	if repeatsOpening("用一张表讲清分母的选择，适合值班同学阅读。", body) || repeatsOpening("完全不同的代码内容", body) {
		t.Error("a summary with its own content should stay")
	}
}

func TestArticlePresentation(t *testing.T) {
	f := setup(t)
	source := "开头一句话。\n\n## 第一节\n\n| 名称 | 数量 |\n|---|---:|\n| a | 12 |\n\n### 细节\n\n```python\nreturn 1\n```\n\n## 第二节\n\n结束。"
	id := publish(t, f.handler.store, content.Content{Title: "排版", Date: "2026-12-02", Visibility: "public", Source: source,
		Description: "这一句摘要与正文没有任何重合，应当显示在标题下方。这第二句只留给搜索引擎。"})
	h := New(f.handler.store, Site{Origin: "https://blog.example", Author: "作者甲"})
	body := get(t, h, "/blog/"+id+"/").Body.String()
	for _, want := range []string{`<td class="align-right">12</td>`, `<span class="hl-k">return</span>`, `<nav class="toc contents-side" aria-label="本文目录">`,
		`<li class="is-sub">`, `<p class="sub lede">这一句摘要与正文没有任何重合，应当显示在标题下方。这第二句`, `<svg class="section"`} {
		if !strings.Contains(body, want) {
			t.Errorf("article misses %q", want)
		}
	}
	if strings.Contains(body, "style=") {
		t.Error("inline styles are blocked by the page's own CSP")
	}
	feed := get(t, h, "/feed.xml").Body.String()
	if strings.Contains(feed, "hl-k") || !strings.Contains(feed, "text-align:right") {
		t.Error("feeds should keep plain code and inline alignment")
	}
	short := get(t, h, "/blog/"+f.changed+"/").Body.String()
	if strings.Contains(short, "contents-side") || strings.Contains(short, `class="section"`) {
		t.Error("a short article needs no table of contents")
	}
	if strings.Contains(short, `lede"`) {
		t.Error("an automatic summary must not repeat the text")
	}
}

func TestStylesheetURLFollowsContent(t *testing.T) {
	f := setup(t)
	body := get(t, f.handler, "/blog/").Body.String()
	_, rest, found := strings.Cut(body, `rel="stylesheet" href="`)
	href, _, _ := strings.Cut(rest, `"`)
	if !found || !strings.HasPrefix(href, "/blog/site.css?v=") || get(t, f.handler, href).Code != 200 {
		t.Fatalf("stylesheet %q", href)
	}
}

func TestAppearanceSwitchIsSelfHostedAndOptional(t *testing.T) {
	f := setup(t)
	body := get(t, f.handler, "/blog/").Body.String()
	_, rest, found := strings.Cut(body, `<script src="`)
	src, _, _ := strings.Cut(rest, `"`)
	if !found || !strings.HasPrefix(src, "/blog/theme.js?v=") || strings.Count(body, "<script src=") != 2 || !strings.Contains(body, `<script src="`+names["turn.js"]+`">`) {
		t.Fatalf("expected the versioned appearance script first, got %q", src)
	}
	script := get(t, f.handler, src)
	if script.Code != 200 || !strings.HasPrefix(script.Header().Get("Content-Type"), "text/javascript") || !strings.Contains(script.Body.String(), "asher-theme") {
		t.Fatalf("theme script: %d %q", script.Code, script.Header().Get("Content-Type"))
	}
	// The control stays hidden until the script can make it work.
	if !strings.Contains(body, "data-tone") || !strings.Contains(string(f.handler.css), "html:not([data-theme]) :is([data-tone]") || strings.Contains(body, "onclick") {
		t.Error("the appearance switch must depend on the script only")
	}
}

func TestAboutPage(t *testing.T) {
	f := setup(t)
	if get(t, f.handler, "/blog/about/").Code != 404 || strings.Contains(get(t, f.handler, "/blog/").Body.String(), "/blog/about/") {
		t.Fatal("no about page should be offered before one is published")
	}
	private := publish(t, f.handler.store, content.Content{Title: "关于", Date: "2026-12-03", Source: "私有介绍"})
	h := New(f.handler.store, Site{Origin: "https://blog.example", Title: "测试站"})
	if get(t, h, "/blog/about/").Code != 404 {
		t.Fatalf("private document %s must not become the about page", private)
	}
	id := publish(t, f.handler.store, content.Content{Title: "关于", Date: "2026-12-04", Visibility: "public",
		Source: "写 AI 基础设施的工程师。\n\n[写信](mailto:a@blog.example)"})
	linked := publish(t, f.handler.store, content.Content{Title: "带链接", Date: "2026-12-05", Visibility: "public", Source: "见 [[关于]] 。"})
	h = New(f.handler.store, Site{Origin: "https://blog.example", Title: "测试站"})
	about := get(t, h, "/blog/about/")
	if about.Code != 200 || !strings.Contains(about.Body.String(), `href="mailto:a@blog.example"`) || strings.Contains(about.Body.String(), "2026-12-04") {
		t.Errorf("about page: %d", about.Code)
	}
	if get(t, h, "/blog/about").Code != 301 {
		t.Error("about page without slash should redirect")
	}
	if moved := get(t, h, "/blog/"+id+"/"); moved.Code != 302 || moved.Header().Get("Location") != "/blog/about/" {
		t.Errorf("document address: %d", moved.Code)
	}
	list := get(t, h, "/blog/").Body.String()
	if strings.Contains(list, id) || !strings.Contains(list, `<a href="/blog/about/">`) {
		t.Error("the list should lead to the author without listing the page as an article")
	}
	if strings.Contains(get(t, h, "/feed.xml").Body.String(), "<title>关于</title>") {
		t.Error("the about page is not a feed item")
	}
	if sitemap := get(t, h, "/sitemap.xml").Body.String(); !strings.Contains(sitemap, "https://blog.example/blog/about/") || strings.Contains(sitemap, id) {
		t.Error("sitemap should list the about page once")
	}
	if article := get(t, h, "/blog/"+linked+"/").Body.String(); !strings.Contains(article, `class="author-note"`) {
		t.Error("articles should introduce the author")
	}
}

func TestListOffersNoWallOfTagsAndNoDates(t *testing.T) {
	f := setup(t)
	tags := []string{}
	for i := 0; i < 20; i++ {
		tags = append(tags, fmt.Sprintf("甲%02d", i))
	}
	first := publish(t, f.handler.store, content.Content{Title: "多标签", Date: "2026-12-06", Visibility: "public", Source: "x", Tags: tags})
	h := New(f.handler.store, Site{Origin: "https://blog.example"})
	if body := get(t, h, "/blog/").Body.String(); strings.Contains(body, "甲00") || strings.Contains(body, "2026") {
		t.Error("the list shows tags or a date")
	}
	if rare := get(t, h, "/blog/?tag=甲19").Body.String(); !strings.Contains(rare, "多标签") || strings.Contains(rare, "第二篇") {
		t.Error("a tag still leads to its articles")
	}
	cover, rest, _ := strings.Cut(get(t, h, "/blog/"+first+"/").Body.String(), `<div class="prose">`)
	_, cover, _ = strings.Cut(cover, "<main")
	if strings.Contains(cover, `class="tag"`) || strings.Contains(cover, "2026") || strings.Count(rest, `<li><a class="tag"`) != shownTags || strings.Count(rest, `<li hidden><a class="tag"`) != len(tags)-shownTags {
		t.Error("the cover carries no tags and no date; three tags follow the text, the others are put away")
	}
}

func TestLongListsTurnPages(t *testing.T) {
	f := setup(t)
	for i := 0; i < pageSize+5; i++ {
		publish(t, f.handler.store, content.Content{Title: fmt.Sprintf("连载%02d", i), Date: "2026-12-06", Visibility: "public", Source: "x", Tags: []string{"连载"}})
	}
	h := New(f.handler.store, Site{Origin: "https://blog.example"})
	first, second := get(t, h, "/blog/?tag=连载").Body.String(), get(t, h, "/blog/?page=2&tag=连载").Body.String()
	if strings.Count(first, `class="row"`) != pageSize || strings.Count(second, `class="row"`) != 5 {
		t.Error("articles are missing or repeated between pages")
	}
	if !strings.Contains(first, `rel="next" href="/blog/?page=2`) || strings.Contains(first, `rel="prev"`) || !strings.Contains(second, `rel="prev"`) || strings.Contains(second, `rel="next"`) {
		t.Error("links between pages")
	}
	if get(t, h, "/blog/?page=99&tag=连载").Code != 200 {
		t.Error("a page past the end shows the last one")
	}
}
