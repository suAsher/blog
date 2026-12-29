package catalog

import (
	"strings"
	"testing"
)

var visitors = Site{Public: true, Article: "/blog/", Catalog: "/blog/catalog/", Paths: true, Tree: "/blog/catalog/tree/", List: "/blog/", Topic: "/blog/?topic=", Latest: "/blog/?view=latest"}

func TestPublicPagesHaveTheirOwnLook(t *testing.T) {
	c := Build(sample())
	for _, ask := range []Request{{}, {Chapter: "01"}, {Chapter: "02"}, {View: "components"}, {View: "trails"}, {Query: "service"}, {Query: "没有这个词"}} {
		page, found, err := c.Page(visitors, ask)
		if err != nil || !found {
			t.Fatalf("%+v: %v", ask, err)
		}
		body := string(page.Body)
		if page.Side != "" || strings.Contains(body, "data-stage") || strings.Contains(body, "style=") || strings.Contains(body, "/articles/") {
			t.Errorf("%+v: a piece of the signed-in site", ask)
		}
		if strings.Contains(body, "<h2>课程") {
			t.Errorf("%+v: numbered series are not called a course here", ask)
		}
		if strings.Count(body, "<h1") != 1 {
			t.Errorf("%+v: one heading", ask)
		}
	}
}

func TestRulerIsAsLongAsTheDirectory(t *testing.T) {
	c := Build(sample())
	texts, marks := 0, c.ruler("01")
	for _, m := range marks {
		texts += m.Chapter.Texts
		if m.Here != (m.Chapter.Key == "01") {
			t.Error("the chapter of the page is marked, and no other")
		}
	}
	if len(marks) == 0 || texts != c.Counts().Texts || marks[0].X != "0" {
		t.Errorf("%d of %d texts", texts, c.Counts().Texts)
	}
	if Build(nil).ruler("") != nil {
		t.Error("nothing to measure")
	}
}
