package catalog

import (
	"strings"
	"testing"
)

// fields is an index in the six fields it was written in, two chapters in each
// but the last, and a seventh group of its own.
func fields() []Doc {
	index := "**课程 / 编程语言**\n\n" + to(4, "04　Go") + to(3, "03　Python") + "\n**技术专题 / 系统与网络**\n\n" + to(1, "01　Linux 与 Shell") + to(2, "02　网络与高可用") +
		"\n**技术专题 / 平台与交付**\n\n" + to(8, "08　Kubernetes") + to(7, "07　Docker 与容器") + "\n**技术专题 / 数据与可靠性**\n\n" + to(9, "09　数据库与缓存") + to(11, "11　可观测性与 SRE") +
		"\n**技术专题 / GPU 与 AI 平台**\n\n" + to(12, "12　GPU、互联与 RDMA") + "\n**工程现场 / 实测与复盘**\n\n" + to(15, "15　实测、交付与复盘") + to(16, "16　内部留档") + "\n**研习室**\n\n" + to(21, "21　入门")
	docs := []Doc{{ID: id(900), Title: "技术栈索引｜全部", Source: index}}
	for _, n := range []int{1, 2, 3, 4, 7, 8, 9, 11, 12, 15, 16, 21} {
		key := string(rune('0'+n/10)) + string(rune('0'+n%10))
		docs = append(docs, Doc{ID: id(n), Title: "技术目录 " + key + "｜章", Source: "## " + key + ".01 开始\n\n" + to(100+n, "文")}, Doc{ID: id(100 + n), Title: "第 " + key + " 章的文"})
	}
	return docs
}

func TestChaptersStandUnderSubjectsReadersKnow(t *testing.T) {
	c := Build(fields())
	var got []string
	for _, s := range c.Subjects() {
		names := []string{}
		for _, ch := range s.Chapters {
			names = append(names, ch.Title)
		}
		got = append(got, s.Title+"："+strings.Join(names, "，"))
	}
	want := []string{"AI 基础设施：GPU、互联与 RDMA", "云原生：Kubernetes，Docker 与容器", "系统运维：Linux 与 Shell，网络与高可用，可观测性与 SRE", "数据：数据库与缓存", "编程：Python，Go", "实测：实测、交付与复盘，内部留档", "研习室：入门"}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("subjects:\n%s", strings.Join(got, "\n"))
	}
	// Every address from before still leads somewhere.
	for old, now := range map[string]string{"GPU 与 AI 平台": "AI 基础设施", "编程语言": "编程", "数据": "数据", "技术专题": "技术专题"} {
		if topic := c.Topic(old); topic == nil || topic.Title != now {
			t.Errorf("%s leads to %v", old, topic)
		}
	}
	for _, site := range []Site{{Article: "/articles/", Catalog: "/catalog/"}, {Article: "/blog/", Catalog: "/blog/catalog/", Paths: true, Public: true}} {
		page, _, err := c.Page(site, Request{Group: "平台与交付"})
		body := string(page.Body)
		if err != nil || page.Subject != "云原生" || !strings.Contains(page.Canonical, "?group=%E4%BA%91%E5%8E%9F%E7%94%9F") {
			t.Fatal(err, page.Subject, page.Canonical)
		}
		if !strings.Contains(body, ">云原生</h1>") || !strings.Contains(body, id(108)) || strings.Contains(body, id(112)) {
			t.Error("the page of a subject leads to its own articles", body)
		}
		all, _, _ := c.Page(site, Request{})
		for _, ch := range c.Chapters {
			if !strings.Contains(string(all.Body), ">"+ch.Title+"</span>") {
				t.Errorf("%s is missing from the wall", ch.Title)
			}
		}
	}
	// An index in another order is left as it was written.
	if other := Build(sample()); other.arranged || other.Subjects()[0].Title != "编程" || other.Called("编程语言") != "编程语言" {
		t.Error("another index was rearranged")
	}
}

func TestEveryNameInTheBarUnfolds(t *testing.T) {
	c := Build(fields())
	site := Site{Article: "/blog/", Catalog: "/blog/catalog/", Paths: true, Public: true}
	for key, want := range map[string][]string{
		"08": {`data-tone="blue"`, `href="/blog/catalog/08/#08.01" data-s="08.01"`, `data-of="08.01"`, `href="/blog/` + id(108) + `/"`, `href="/blog/catalog/08/"`},
		"15": {`href="/blog/field/"`},
	} {
		body, found, err := c.Cascade(site, key)
		if err != nil || !found {
			t.Fatal(key, found, err)
		}
		for _, part := range want {
			if !strings.Contains(string(body), part) {
				t.Errorf("%s misses %s in %s", key, part, body)
			}
		}
	}
	if _, found, _ := c.Cascade(site, "99"); found {
		t.Error("an unknown chapter unfolds")
	}
	if name := c.Chapter("11").Name(); name != "监控" {
		t.Error("the bar says", name)
	}
}

func TestAGlanceStaysShort(t *testing.T) {
	c := Build(sample())
	first := c.Chapter("01")
	at := glanceAt(c.view(Site{Catalog: "/catalog/"}), first)
	if len(at.Sections) > shownSections || len(at.Sections)+at.Rest != len(first.Sections) {
		t.Errorf("%d sections and %d more, of %d", len(at.Sections), at.Rest, len(first.Sections))
	}
	if s := at.Sections[0]; len(s.Some) != shownArticles || s.More != 7 {
		t.Errorf("%d articles and %d more", len(s.Some), s.More)
	}
}
