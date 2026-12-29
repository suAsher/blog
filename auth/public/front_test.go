package public

import (
	"strings"
	"testing"

	"asher.space/auth/content"
)

func TestFiguresAreFoundWhole(t *testing.T) {
	for text, want := range map[string]bool{"到 336.72 tok/s": true, "336.72": true, "共 336.72。": true, "end 336.72.": true, "1336.72": false, "336.721": false, "0.336.72": false, "": false} {
		if holds(text, "336.72") != want {
			t.Errorf("holds(%q) is not %v", text, want)
		}
	}
	if !holds("1336.72 与 336.72", "336.72") {
		t.Error("a longer figure before the right one hides it")
	}
}

func shown(id, title, result, cost string) fieldCard {
	return fieldCard{ID: id, Title: title, FieldFacts: content.FieldFacts{Result: result, Cost: cost, Conditions: "条件", Limits: "没有测的"}}
}

func TestTheLeadIsDrawnOnlyWhileItsArticleSaysSo(t *testing.T) {
	lead := shown(leadCase, "GB300 实测 05｜铺满整柜", "从 336.72 增至 2185.85 tok/s，为 6.49 倍", "每卡变慢")
	index := library{field: []fieldCard{shown(rowCases[1], "GB300 实测 06｜吞吐", "快了", "首字更慢"), lead}}
	yes, no := func(string, ...string) bool { return true }, func(string, ...string) bool { return false }

	var view frontPage
	view.cases(index, yes)
	if view.Lead == nil || view.Lead.Series() != "GB300 实测 05" || !strings.Contains(string(view.Lead.Head()), "铺满整柜") || view.Factor != "总输出为 6.49 倍" || len(view.Row) != 1 {
		t.Errorf("%+v", view)
	}
	for _, picture := range []string{string(view.Wide), string(view.Small)} {
		if strings.Count(picture, `class="port-on"`) != 1+2+4+8+16+18 || strings.Count(picture, `class="port-o`) != len(leadSteps)*cabinet || strings.Count(picture, `class="b-main"`) != 2 || !strings.Contains(picture, "72 卡 2185.85") {
			t.Error("each run shows its trays out of the cabinet's eighteen")
		}
	}

	view = frontPage{}
	view.cases(index, no)
	if view.Lead == nil || view.Wide != "" || view.Factor != "" {
		t.Error("without its figures the card stands with its own words")
	}

	// Nothing chosen is public: the first that names a cost stands in.
	view = frontPage{}
	view.cases(library{field: []fieldCard{shown("a", "甲", "快", ""), shown("b", "乙", "快", "更贵")}}, yes)
	if view.Lead != nil || len(view.Row) != 1 || view.Row[0].ID != "b" {
		t.Errorf("%+v", view.Row)
	}
}

func TestEveryPickIsAnArticleID(t *testing.T) {
	ids := append([]string{leadCase}, rowCases...)
	for _, p := range paths {
		ids = append(ids, p.article)
	}
	for _, p := range problems {
		ids = append(ids, p.articles...)
	}
	for _, id := range ids {
		if len(id) != 32 || strings.Trim(id, "0123456789abcdef") != "" {
			t.Errorf("%q", id)
		}
	}
}
