package catalog

import (
	"strings"
	"testing"
)

func TestThreeLevelsOpenWhereTheyAreAsked(t *testing.T) {
	c := Build([]Doc{
		{ID: id(900), Title: "技术栈索引｜全部", Source: "**语言**\n\n" + to(1, "01　Go") + to(2, "02　Python") + "\n**平台**\n\n" + to(3, "03　容器")},
		{ID: id(1), Title: "技术目录 01｜Go", Source: "## 01.01 开始\n\n" + to(11, "甲")},
		{ID: id(2), Title: "技术目录 02｜Python", Source: "## 02.01 开始\n\n" + to(12, "乙") + "\n## 02.02 继续\n\n" + to(13, "丙")},
		{ID: id(3), Title: "技术目录 03｜容器", Source: "## 03.01 镜像\n\n" + to(14, "丁")},
		{ID: id(11), Title: "甲"}, {ID: id(12), Title: "乙"}, {ID: id(13), Title: "丙"}, {ID: id(14), Title: "丁"},
	})
	on := func(group, chapter string) string {
		out := ""
		for _, level := range c.levels(group, chapter) {
			for _, ch := range level.Chapters {
				if level.On && ch.On {
					out += level.Title + "/" + ch.Title
				}
			}
		}
		return out
	}
	for ask, want := range map[[2]string]string{{"", ""}: "语言/Go", {"平台", ""}: "平台/容器", {"", "02"}: "语言/Python", {"没有", ""}: "语言/Go"} {
		if got := on(ask[0], ask[1]); got != want {
			t.Errorf("%v opens %q, want %q", ask, got, want)
		}
	}
	for _, site := range []Site{{Catalog: "/catalog/"}, {Catalog: "/blog/catalog/", Paths: true, Public: true}} {
		page, _, err := c.Page(site, Request{Group: "平台"})
		body := string(page.Body)
		if err != nil || page.Canonical != site.Catalog {
			t.Fatal(err, page.Canonical)
		}
		// Every step is a link, and all of them are in the page: nothing waits for a script.
		for _, want := range []string{`?group=%E8%AF%AD%E8%A8%80" data-lv="g1"`, `data-lv="g2" aria-current="true"`, `data-lv="03" aria-current="true"`, `#02.02"><span>继续</span>`, `<section data-lv-of="01" hidden`} {
			if !strings.Contains(body, want) {
				t.Errorf("%s misses %s", site.Catalog, want)
			}
		}
	}
}
