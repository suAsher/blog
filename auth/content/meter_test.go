package content

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestMeterCountsAndForgetsTheRest(t *testing.T) {
	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 28, 14, 30, 0, 0, time.UTC)
	store.now = func() time.Time { return now }
	m := store.Meter()
	article := strings.Repeat("a", 32)
	page := Hit{Kind: "文章", Article: article, From: "搜索引擎", Device: "手机", Status: 200, Took: 3 * time.Millisecond, Page: true}
	robot, member, failed, wrong := page, page, page, Hit{Kind: "登录", Status: 401}
	robot.Robot, member.Member, failed.Status = true, true, 503
	for _, h := range []Hit{page, page, robot, member, failed, wrong, {Kind: "接口", Status: 200, Took: 40 * time.Millisecond}} {
		m.Add(h)
	}
	since, days := m.Series(2)
	if d := days[1]; since == "" || days[0].Requests != 0 || d.Date != "2026-12-28" || d.Views != 2 || d.Robots != 1 || d.Members != 1 || d.Errors != 1 || d.Refused != 1 || d.Requests != 7 || d.P50 < 2 || d.P50 > 5 || d.P95 < 20 || d.P95 > 50 {
		t.Fatalf("since %q days %+v", since, days)
	}
	articles, from, device := m.Totals(7)
	if articles[article] != 2 || from["搜索引擎"] != 2 || device["手机"] != 2 {
		t.Fatal(articles, from, device)
	}
	if week := m.Week(); week[0][22] != 2 { // Monday, ten in the evening in Shanghai
		t.Fatal(week)
	}
	live := m.Live(2)
	if live.Total != 7 || live.Failed != 1 || live.Views[59] != 2 || len(live.Events) != 4 || live.Events[0].Seq != 3 {
		t.Fatalf("%+v", live)
	}
	m.Flush()
	raw, err := os.ReadFile(store.root + "/state/meter.json")
	if err != nil || strings.Contains(string(raw), "events") || strings.Contains(string(raw), "14:30") && strings.Count(string(raw), "14:30") > 1 {
		t.Fatalf("%v %s", err, raw)
	}

	// A restart keeps the days, a day out of reach of the lists drops its articles, an old one goes.
	now = now.AddDate(0, 0, 40)
	again := store.Meter()
	again.Add(page)
	if first, all := again.Series(60); first != since || all[19].Views != 2 || all[59].Views != 1 {
		t.Fatalf("%q %+v", first, all)
	}
	if again.days["2026-12-28"].Articles != nil {
		t.Error("an old day still knows its articles")
	}
	if again.Live(0).Total != 1 {
		t.Error("the last hour outlived the restart")
	}
	now = now.AddDate(0, 0, 60)
	again.Add(page)
	if again.days["2026-12-28"] != nil {
		t.Error("a day older than the limit is still there")
	}
}
