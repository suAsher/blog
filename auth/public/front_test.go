package public

import (
	"slices"
	"strings"
	"testing"

	"asher.space/auth/catalog"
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
	index := library{measured: []fieldCard{shown("a", "GB300 实测 06｜吞吐", "快了", "首字更慢"), lead}}
	yes, no := func(string, ...string) bool { return true }, func(string, ...string) bool { return false }

	var view frontPage
	view.lead(index, yes)
	if view.Lead == nil || view.Lead.Series() != "GB300 实测 05" || !strings.Contains(string(view.Lead.Head()), "铺满整柜") || view.Factor != "总输出为 6.49 倍" {
		t.Errorf("%+v", view)
	}
	for _, picture := range []string{string(view.Wide), string(view.Small)} {
		if strings.Count(picture, `class="port-on"`) != 1+2+4+8+16+18 || strings.Count(picture, `class="port-o`) != len(leadSteps)*cabinet || strings.Count(picture, `class="b-main"`) != 2 || !strings.Contains(picture, "72 卡 2185.85") {
			t.Error("each run shows its trays out of the cabinet's eighteen")
		}
	}

	view = frontPage{}
	view.lead(index, no)
	if view.Lead == nil || view.Wide != "" || view.Factor != "" {
		t.Error("without its figures the card stands with its own words")
	}

	view = frontPage{}
	if view.lead(library{measured: index.measured[:1]}, yes); view.Lead != nil {
		t.Error("no other measurement stands in for it")
	}
}

func TestWorksShowOnlyWhatIsPublicAndSaid(t *testing.T) {
	known := map[string]listRow{}
	add := func(id, title string) {
		row := listRow{Place: "一章"}
		row.ID, row.Title = id, title
		known[id] = row
	}
	first, second := measuredWorks[0].picks[0], measuredWorks[1].picks[0]
	add(first.id, "GB300 实测 12｜九十二个测点")
	add(second.id, "GB300 实测 03｜回落")
	add(workedOut[0], "先算清缓存")
	asked := map[string][]string{}
	var view frontPage
	view.works(known, func(id string, figures ...string) bool { asked[id] = figures; return id == first.id })
	if len(view.Works) != 2 || len(view.Works[0].Works) != 1 || len(view.Works[1].Works) != 1 || view.Measured != 2 || len(view.Worked) != 1 {
		t.Fatalf("%+v", view)
	}
	drawn := view.Works[0].Works[0]
	if drawn.Series() != "GB300 实测 12" || strings.Count(string(drawn.Bars), "<rect") != 2 || !strings.Contains(string(drawn.Bars), first.main[1]) {
		t.Errorf("%+v", drawn)
	}
	if bare := view.Works[1].Works[0]; bare.Bars != "" || bare.Of != "" {
		t.Error("figures the article does not say are not drawn")
	}
	if len(asked[first.id]) != 2 || asked[first.id][0] != first.base[1] {
		t.Error("both values are looked for as they are shown")
	}
	view = frontPage{}
	if view.works(map[string]listRow{}, nil); view.Works != nil || view.Worked != nil || view.Measured != 0 {
		t.Error("nothing public, nothing shown")
	}
}

func TestEveryPickIsAnArticleID(t *testing.T) {
	works := append([]string{leadCase}, workedOut...)
	for _, group := range measuredWorks {
		for _, p := range group.picks {
			works = append(works, p.id)
		}
	}
	if len(works) != 20 {
		t.Errorf("%d works were chosen", len(works))
	}
	ids := slices.Clone(works)
	for _, p := range paths {
		ids = append(ids, p.article)
	}
	for _, p := range catalog.Symptoms {
		ids = append(ids, p.Articles...)
	}
	for i, id := range ids {
		if i < len(works) && slices.Contains(ids[:i], id) || slices.Contains(works, id) && i >= len(works)+len(paths) {
			t.Errorf("%q stands on the page twice", id)
		}
		if len(id) != 32 || strings.Trim(id, "0123456789abcdef") != "" {
			t.Errorf("%q", id)
		}
	}
}
