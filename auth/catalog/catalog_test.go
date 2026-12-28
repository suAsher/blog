package catalog

import (
	"fmt"
	"strings"
	"testing"
)

func id(n int) string { return fmt.Sprintf("%032x", n) }
func to(n int, text string) string {
	return "- [" + text + "](https://blog.example/blog/" + id(n) + "/)\n"
}

// sample is a small space with a course, a plain chapter, a tool and a route.
func sample() []Doc {
	docs := []Doc{
		{ID: id(1), Title: "技术栈索引｜都在这里", Source: "**编程**\n\n" + to(2, "01　Go") + "\n**平台**\n\n" + strings.TrimSuffix(to(3, "02　Kubernetes"), "\n") + "　把应用部署到集群。\n\n---\n\n## 阅读路线\n\n### 1 · Service 从原理到排障\n\n先看对象。\n\n1. [先画对象](/blog/" + id(201) + "/)\n2. [写代码验证](/blog/" + id(12) + "/)\n3. [最后看网关](/blog/" + id(203) + "/)\n"},
	}
	course := "课程。\n"
	for part := 0; part < 6; part++ {
		course += fmt.Sprintf("\n## 01.%02d 第 %d 段\n\n为什么要学这一段？\n\n", part+1, part+1)
		for i := 1; i <= 10; i++ {
			n := part*10 + i
			course += to(n+9, fmt.Sprintf("Go %03d｜第 %d 课", n, n))
			docs = append(docs, Doc{ID: id(n + 9), Title: fmt.Sprintf("Go %03d｜第 %d 课", n, n)})
		}
	}
	course += "\n## 01.07 补充\n\n" + to(101, "Go 01｜旧练习") + to(102, "工程补充")
	docs = append(docs, Doc{ID: id(101), Title: "Go 01｜旧练习"}, Doc{ID: id(102), Title: "工程补充"})
	docs = append(docs, Doc{ID: id(2), Title: "技术目录 01｜Go，从头学", Source: course})
	docs = append(docs, Doc{ID: id(3), Title: "技术目录 02｜Kubernetes，读懂集群", Source: "## 02.01 对象\n\n从对象开始。\n\n" + to(201, "对象怎么工作") + to(1, "总索引") + "\n## 02.02 Service\n\n流量去哪里？\n\n" + to(202, "Kubernetes Service 详解｜端口") + to(203, "网关与 Service 的灰度") + to(999, "一篇私密文章") + to(201, "重复的一行") +
		"\n**直达小节**　[EndpointSlice](https://blog.example/blog/" + id(201) + "/#endpointslice) · [etcd 监听](/blog/" + id(202) + "/#etcd-)\n\n## 02.03 复用\n\n" + to(204, "json.dumps 的末尾") + "\n**直达小节**　[etcd 监听](/blog/" + id(202) + "/#etcd-)\n"})
	return append(docs, Doc{ID: id(201), Title: "对象怎么工作"}, Doc{ID: id(202), Title: "Kubernetes Service 详解｜端口", Tags: []string{"Service"}},
		Doc{ID: id(203), Title: "网关与 Service 的灰度"}, Doc{ID: id(204), Title: "json.dumps 的末尾"}, Doc{ID: id(300), Title: "还没有归类"})
}

func neighbours(w *Way) string {
	name := func(n *Neighbour) string {
		if n == nil {
			return "—"
		}
		return n.Article.Title
	}
	return name(w.Prev) + " | " + name(w.Next)
}

func TestStructureComesFromTheArticles(t *testing.T) {
	c := Build(sample())
	n := c.Counts()
	if n.Chapters != 2 || n.Sections != 10 || n.Texts != 66 || n.Tools != 1 || n.Jumps != 2 || n.Places != 3 || n.Trails != 1 {
		t.Fatalf("counts %+v", n)
	}
	if g := c.Groups; len(g) != 2 || g[1].Title != "平台" || g[1].Chapters[0].Title != "Kubernetes" || g[1].Chapters[0].Note != "把应用部署到集群。" {
		t.Fatalf("groups %+v", g[1].Chapters[0])
	}
	kinds := map[string]int{}
	for _, p := range c.Problems {
		kinds[p.Kind]++
	}
	if kinds["没有归类"] != 1 || kinds["重复归类"] != 1 || kinds["文章不可见"] != 1 || len(c.Problems) != 3 {
		t.Errorf("problems %+v", c.Problems)
	}
	if again := Build(sample()); again.Revision != c.Revision {
		t.Error("the same articles gave another revision")
	}
}

func TestEveryArticleHasOneOrder(t *testing.T) {
	c := Build(sample())
	for _, check := range []struct {
		id                int
		trail, step, kind string
		want              string
	}{
		{12, "", "", "course", "Go 002｜第 2 课 | Go 004｜第 4 课"},
		{19, "", "", "course", "Go 009｜第 9 课 | Go 011｜第 11 课"},
		{69, "", "", "course", "Go 059｜第 59 课 | —"},
		{101, "", "", "extra", "— | 工程补充"},
		{201, "", "", "chapter", "— | Kubernetes Service 详解｜端口"}, // the index in between is a tool
		{12, "service", id(12)[:8], "trail", "对象怎么工作 | 网关与 Service 的灰度"},
		{12, "service", "", "course", "Go 002｜第 2 课 | Go 004｜第 4 课"},  // half an address
		{12, "nowhere", "x", "course", "Go 002｜第 2 课 | Go 004｜第 4 课"}, // unknown route
		{202, "service", "x", "chapter", "对象怎么工作 | 网关与 Service 的灰度"},  // not on that route
	} {
		w := c.Way(id(check.id), check.trail, check.step)
		if w == nil || w.Kind != check.kind || neighbours(w) != check.want {
			t.Errorf("%d %s/%s: %+v %s", check.id, check.trail, check.step, w, neighbours(w))
		}
	}
	if c.Way(id(300), "", "") != nil || c.Way(id(1), "", "") != nil || c.Way(id(3), "", "") != nil {
		t.Error("an unplaced article, the index and a guide have no reading order")
	}
	for key, ids := range c.sequences {
		for i, one := range ids {
			if w := c.Way(one, "", ""); (w.Prev == nil) != (i == 0) || w.Next != nil && c.Way(w.Next.Article.ID, "", "").Prev.Article.ID != one {
				t.Errorf("%s breaks at %d", key, i)
			}
		}
	}
	off := Build(sample()).Without(func(name string) bool { return name == "trails" })
	if w := off.Way(id(12), "service", "x"); w.Kind != "course" {
		t.Error("a route that is switched off still leads the reader")
	}
}

func TestSearchFindsTheRightThingFirst(t *testing.T) {
	c := Build(sample())
	if r := c.Search("ｇｏ　３"); len(r.Lessons) != 1 || r.Lessons[0].Article.Lesson != 3 {
		t.Errorf("lesson %+v", r.Lessons)
	}
	if r := c.Search("Go 61"); len(r.Lessons) != 0 || !strings.Contains(r.Note, "共 60 节") || len(r.Sections) != 1 {
		t.Errorf("a lesson that does not exist: %+v", r)
	}
	if r := c.Search("k8s svc"); len(r.Articles) != 2 || r.Articles[0].Why != "主讲" || len(r.Sections) != 1 || len(r.Trails) != 1 {
		t.Errorf("service %+v", r)
	}
	if r := c.Search("mps"); r.Total() != 0 {
		t.Errorf("mps is not a word in json.dumps: %+v", r)
	}
	if r := c.Search("etcd 监听"); len(r.Jumps) != 1 || strings.Join(r.Jumps[0].Sections, " ") != "02.02 02.03" {
		t.Errorf("one passage listed twice: %+v", r.Jumps)
	}
}

func TestPagesEscapeAndPlace(t *testing.T) {
	docs := sample()
	for i := range docs {
		if docs[i].ID == id(202) {
			docs[i].Title = `<script>alert(1)</script>`
		}
	}
	c := Build(docs)
	site := Site{Article: "/blog/", Catalog: "/blog/catalog/", Paths: true, Tree: "/blog/catalog/tree/", List: "/blog/"}
	for _, ask := range []Request{{}, {Chapter: "02"}, {View: "components"}, {View: "trails"}, {Query: `"><img src=x>`}, {Query: "Service"}} {
		page, ok, err := c.Page(site, ask)
		if err != nil || !ok || strings.Contains(string(page.Body), "<script>") || strings.Contains(string(page.Body), "<img") {
			t.Errorf("%+v: %v %v", ask, ok, err)
		}
	}
	if _, ok, _ := c.Page(site, Request{Chapter: "99"}); ok {
		t.Error("a chapter that does not exist was found")
	}
	around, err := c.Around(site, id(12), "service", "x")
	if err != nil || !around.Following || !strings.Contains(string(around.Pager), "第 2 / 3 步") || strings.Join(around.Defaults, " ") != id(11)+" "+id(13) {
		t.Errorf("on a route: %v %v %s", err, around.Defaults, around.Pager)
	}
	if strings.Count(string(around.Pager), `rel="next"`) != 1 || strings.Count(string(around.Pager), `rel="prev"`) != 1 {
		t.Error("a page shows exactly one pair of reading links")
	}
	last, _ := c.Around(site, id(204), "", "")
	if strings.Contains(string(last.Pager), `rel="next"`) || !strings.Contains(string(last.Pager), "本章读到这里") {
		t.Errorf("end of a chapter: %s", last.Pager)
	}
	if AnchorName("#%E6%A0%87%E9%A2%98") != "标题" || Anchors(`<h2 id="a&amp;b">`)[0] != "a&b" {
		t.Error("anchors")
	}
}

func TestTheWidestIndexLeads(t *testing.T) {
	members := Doc{ID: id(500), Title: "技术栈索引｜成员导航", Source: "**课程**\n\n" + to(501, "91　研习室") + "\n**编程**\n\n" + to(2, "01　Go") + "\n**平台**\n\n" + to(3, "02　Kubernetes")}
	guide := Doc{ID: id(501), Title: "技术目录 91｜研习室", Source: "## 91.01 开始\n\n" + to(502, "第一课")}
	docs := append(sample(), members, guide, Doc{ID: id(502), Title: "001｜第一课"})
	c := Build(docs)
	if c.Index != id(500) || len(c.Groups) != 3 || c.Groups[0].Title != "课程" || !c.IsIndex(id(1)) {
		t.Fatalf("index %s, %d groups", c.Index, len(c.Groups))
	}
	for i := range docs[:len(docs)/2] {
		docs[i], docs[len(docs)-1-i] = docs[len(docs)-1-i], docs[i]
	}
	if other := Build(docs); other.Index != c.Index || other.Groups[0].Title != "课程" {
		t.Error("another order of articles gave another index")
	}
	for _, p := range c.Problems {
		if p.ID == id(1) || p.ID == id(500) {
			t.Errorf("an index is no stray article: %+v", p)
		}
	}
}

func TestDivisionsUnitsAndCards(t *testing.T) {
	index := "**课程 / 研习室**\n\n"
	docs := []Doc{}
	for k := 21; k < 29; k++ {
		guide := id(k * 10)
		index += to(k*10, fmt.Sprintf("%d　第 %d 类", k, k))
		docs = append(docs, Doc{ID: guide, Title: fmt.Sprintf("技术目录 %d｜第 %d 类", k, k), Source: fmt.Sprintf("## %d.01 开始\n\n", k) + to(k*10+1, "甲") + to(k*10+2, "乙")},
			Doc{ID: id(k*10 + 1), Title: fmt.Sprintf("%03d｜旧册 · 从这里开始", k)}, Doc{ID: id(k*10 + 2), Title: fmt.Sprintf("%03d｜别的册 · 从这里开始", k+100)})
	}
	index += "\n**技术专题 / 平台**\n\n" + to(3, "02　Kubernetes")
	docs = append(docs, Doc{ID: id(900), Title: "技术栈索引｜全部", Source: index}, Doc{ID: id(901), Title: "技术目录 91｜旧册", Source: "## 91.01 旧\n\n" + to(211, "甲")},
		Doc{ID: id(3), Title: "技术目录 02｜Kubernetes", Source: "## 02.01 对象\n\n" + to(201, "对象")}, Doc{ID: id(201), Title: "对象"})
	c := Build(docs)
	divisions := c.Divisions()
	if len(divisions) != 2 || divisions[0].Title != "课程" || !divisions[0].Groups[0].Unit() || divisions[1].Groups[0].Unit() {
		t.Fatalf("divisions %+v", divisions)
	}
	// A guide the index leaves out gives no place, and its name is dropped from titles.
	if c.Chapter("91") != nil || c.Place(id(211)).Chapter.Key != "21" || c.Place(id(901)) != nil {
		t.Error("an unlisted guide still arranges articles")
	}
	if got := c.Place(id(211)).Article.Short; got != "从这里开始" {
		t.Errorf("short title %q", got)
	}
	if got := c.Place(id(212)).Article.Short; got != "别的册 · 从这里开始" {
		t.Errorf("a prefix that is no unused guide stays: %q", got)
	}
	if w := c.Way(id(212), "", ""); w.NextChapter == nil || w.NextChapter.Key != "22" {
		t.Errorf("the course goes on: %+v", w)
	}
	if w := c.Way(id(282), "", ""); w.NextChapter != nil {
		t.Error("a course does not run into another field")
	}
	site := Site{Article: "/articles/", Catalog: "/catalog/", List: "/articles/", Topic: "/articles/?topic=", Latest: "/articles/?view=latest"}
	// The course is one entry, drawn with a ring for each of its chapters.
	items := c.Items()
	if len(items) != 2 || items[1].Title != "研习室" || len(items[1].Parts) != 8 || items[1].Rings() != "2,2,2,2,2,2,2,2" || items[0].Title != "Kubernetes" || items[0].Number != "02" || c.Hue("02") != items[0].Tone {
		t.Fatalf("items %+v", items)
	}
	for key, want := range map[string]string{"": `data-rings="2,2,2,2,2,2,2,2"`, "课程": "第 28 类", "研习室": "第 28 类", "平台": "Kubernetes", "22": "从这里开始"} {
		page, ok, err := c.Browse(site, key)
		if err != nil || !ok || page.Front != (key == "" || key == "平台") || page.Title == "课程" || !strings.Contains(string(page.Body), want) {
			t.Errorf("%q: %v %v without %q", key, ok, err, want)
		}
		if strings.Contains(string(page.Body), ">课程<") {
			t.Errorf("%q shows the name of a division", key)
		}
	}
	if page, _, _ := c.Browse(site, "平台"); strings.Contains(string(page.Body), "研习室") {
		t.Error("an old address shows more than it names")
	}
	if _, ok, _ := c.Browse(site, "没有"); ok {
		t.Error("an unknown topic was found")
	}
	menu, err := c.Menu(site)
	if err != nil || strings.Count(string(menu), "<details") != 1 || !strings.Contains(string(menu), `data-hue="0" data-title="研习室"`) || !strings.Contains(string(menu), `href="/articles/?topic=02"`) || strings.Contains(string(menu), ">课程<") {
		t.Errorf("menu %v %s", err, menu)
	}
}

func TestAnIndexWithoutDivisionsStaysReadable(t *testing.T) {
	index, docs := "", []Doc{}
	for k := 1; k < 8; k++ {
		index += fmt.Sprintf("**分组 %d**\n\n", k) + to(k*10, fmt.Sprintf("%02d　第 %d 章", k, k)) + "\n"
		docs = append(docs, Doc{ID: id(k * 10), Title: fmt.Sprintf("技术目录 %02d｜第 %d 章", k, k), Source: fmt.Sprintf("## %02d.01 开始\n\n", k) + to(k*10+1, "甲")}, Doc{ID: id(k*10 + 1), Title: "甲"})
	}
	c := Build(append(docs, Doc{ID: id(900), Title: "技术栈索引｜全部", Source: index}))
	site := Site{Article: "/a/", Catalog: "/c/", List: "/a/", Topic: "/a/?topic=", Latest: "/a/?view=latest"}
	menu, _ := c.Menu(site)
	if strings.Count(string(menu), "data-rings=") != 7 {
		t.Errorf("seven chapters are seven entries: %s", menu)
	}
}

func TestSearchSplitsWhereChineseMeetsLatin(t *testing.T) {
	c := Build([]Doc{
		{ID: id(900), Title: "技术栈索引｜全部", Source: "**平台**\n\n" + to(1, "15　实测")},
		{ID: id(1), Title: "技术目录 15｜实测", Source: "## 15.01 记录\n\n" + to(2, "a") + to(3, "b") + to(4, "c")},
		{ID: id(2), Title: "演示 · 先看单位"}, {ID: id(3), Title: "GB300 实测 06｜吞吐"}, {ID: id(4), Title: "B300 实测 06｜带宽"},
	})
	for query, want := range map[string]string{"GB300实测06": id(3), "GB300 实测 06": id(3), "b300实测": id(4)} {
		if r := c.Search(query); len(r.Articles) != 1 || r.Articles[0].Article.ID != want {
			t.Errorf("%q found %+v", query, r.Articles)
		}
	}
	// A demonstration does not stand for a chapter that has records.
	if peek := c.Items()[0].Peek; len(peek) != 3 || peek[0].ID != id(3) || peek[2].ID != id(2) {
		t.Errorf("first articles %+v", peek)
	}
	site := Site{Article: "/a/", Catalog: "/c/", List: "/a/"}
	page, _, err := c.Page(site, Request{View: "components", Query: "吞吐"})
	if err != nil || !strings.Contains(string(page.Body), `name="view" value="components"`) {
		t.Errorf("a search forgets where it began: %v", err)
	}
	if page, _, _ := c.Page(site, Request{View: "components"}); !strings.Contains(string(page.Results), "个知识点") {
		t.Error("an emptied search does not return to its view")
	}
}
