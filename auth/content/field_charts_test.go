package content

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const goodChart = `{"part":"网口","layer":"net","charts":[{"title":"64 KiB 消息","unit":"Gb/s","rows":[{"name":"标称","value":"800","role":"ref"},{"name":"写","value":"1,445.10","role":"main"}],"ref":{"name":"草稿线 640","value":"640"}}],"calc":[{"of":"写","text":"约为标称的 55.6%"}]}`

func TestAFigureRepeatsItsCard(t *testing.T) {
	card := &FieldFacts{Result: "写到 1445.10 Gb/s，约为标称的 55.6%，12/16 个通过", Cost: "低于 640 草稿线", Conditions: "64 KiB、NCCL 2.32.3", Limits: "没有测 7,200 秒"}
	for name, c := range map[string]struct {
		body string
		ok   bool
	}{
		"bars":                   {goodChart, true},
		"only the part":          {`{"part":"多卡通信"}`, true},
		"readings":               {`{"read":[{"value":"12/16","unit":"","note":"通过"},{"value":"7200","unit":"秒","note":"时长"}],"blank":{"value":"16","unit":"个","note":"未测"}}`, true},
		"a number of its own":    {strings.Replace(goodChart, "1,445.10", "1,446.10", 1), false},
		"a shortened number":     {strings.Replace(goodChart, "1,445.10", "1,445.1", 1), false},
		"part of a number":       {strings.Replace(goodChart, `"value":"640"`, `"value":"40"`, 1), false},
		"part of a version":      {`{"read":[{"value":"32.3","unit":"","note":"读数"}]}`, false},
		"halves put together":    {`{"read":[{"value":"16/12","unit":"","note":"通过"}]}`, false},
		"a number in a label":    {strings.Replace(goodChart, "64 KiB", "65 KiB", 1), false},
		"a sentence of its own":  {strings.Replace(goodChart, "约为标称的", "达到标称的", 1), false},
		"an unknown layer":       {strings.Replace(goodChart, `"net"`, `"sky"`, 1), false},
		"an unknown part":        {strings.Replace(goodChart, "网口", "天线", 1), false},
		"an unknown role":        {strings.Replace(goodChart, `"main"`, `"best"`, 1), false},
		"one bar":                {`{"layer":"net","charts":[{"title":"写","unit":"Gb/s","rows":[{"name":"标称","value":"800","role":"ref"}]}]}`, false},
		"bars and readings":      {strings.Replace(goodChart, `"calc"`, `"read":[{"value":"800","unit":"","note":"标称"}],"calc"`, 1), false},
		"worked out of nothing":  {`{"calc":[{"text":"约为标称的 55.6%"}]}`, false},
		"words instead of value": {strings.Replace(goodChart, "1,445.10", "很快", 1), false},
	} {
		figure := FieldFigure{}
		if err := json.Unmarshal([]byte(c.body), &figure); err != nil {
			t.Fatal(name, err)
		}
		if err := figure.Check("800 Gb/s 的端口", card); (err == nil) != c.ok {
			t.Errorf("%s: %v", name, err)
		}
	}
	five := FieldFigure{Layer: "net", Charts: []FieldChart{{Title: "写", Unit: "Gb/s", Rows: make([]FieldBar, 5)}}}
	for i := range five.Charts[0].Rows {
		five.Charts[0].Rows[i] = FieldBar{"标称", "800", "main"}
	}
	if five.Check("800 Gb/s", card) == nil {
		t.Error("five bars")
	}
}

func TestFiguresLieBesideTheRecords(t *testing.T) {
	root := t.TempDir()
	s, err := NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	d, err := s.Create(Content{Title: "800 Gb/s 的端口", Date: "2026-11-20", Visibility: "public", Source: "正文"}, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Action(d.ID, "publish", d.Version); err != nil {
		t.Fatal(err)
	}
	chart := "/" + d.ID + "/chart"
	fieldCall(t, s, "PUT", chart, goodChart, 422) // the card is not public yet
	fieldCall(t, s, "PUT", "/"+d.ID, fieldBody(0, func(f *FieldFacts) {
		f.Result, f.Cost, f.Conditions = "写到 1,445.10 Gb/s，约为标称的 55.6%", "低于 640 草稿线", "64 KiB"
	}), 200)
	fieldCall(t, s, "POST", "/"+d.ID+"/show", `{"version":1}`, 200)
	records, _ := os.ReadFile(filepath.Join(root, "state", "field.json"))

	fieldCall(t, s, "PUT", chart, goodChart, 200)
	fieldCall(t, s, "PUT", chart, strings.Replace(goodChart, "1,445.10", "2,000", 1), 422)
	fieldCall(t, s, "PUT", chart, `{"part":"网口","colour":"red"}`, 400)
	fieldCall(t, s, "PUT", "/"+strings.Repeat("0", 32)+"/chart", goodChart, 404)
	fieldCall(t, s, "PUT", "/not-an-id/chart", goodChart, 400)
	fieldCall(t, s, "GET", chart, "", http.StatusMethodNotAllowed)
	if got := s.FieldFigures()[d.ID]; got.Charts[0].Rows[1].Value != "1,445.10" {
		t.Fatalf("kept as written: %+v", got)
	}
	if after, _ := os.ReadFile(filepath.Join(root, "state", "field.json")); string(after) != string(records) {
		t.Fatal("the records changed")
	}

	// A broken file means no figures, and is not written over.
	file := filepath.Join(root, "state", "field-charts.json")
	if err := os.WriteFile(file, []byte(`{"charts":`), 0o600); err != nil {
		t.Fatal(err)
	}
	if len(s.FieldFigures()) != 0 {
		t.Fatal("figures out of a broken file")
	}
	fieldCall(t, s, "PUT", chart, goodChart, 500)
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	fieldCall(t, s, "PUT", chart, goodChart, 200)
	fieldCall(t, s, "PUT", chart, `{}`, 200)
	if len(s.FieldFigures()) != 0 {
		t.Fatal("an empty figure takes the old one away")
	}
}
