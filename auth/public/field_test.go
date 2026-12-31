package public

import (
	"encoding/json"
	"html"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"asher.space/auth/content"
)

// bench publishes articles with public cards, one for each project given.
func bench(t *testing.T, projects ...string) (*Handler, *content.Store, string, []string) {
	t.Helper()
	root := t.TempDir()
	store, err := content.NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	for _, project := range projects {
		id := publish(t, store, content.Content{Title: project + " 实测 01｜写到 445.14 Gb/s", Date: "2026-11-20", Visibility: "public", Source: "正文"})
		facts := content.FieldFacts{Kinds: []string{"实测记录"}, Project: project, Components: []string{"RDMA " + project}, Evidence: []string{"真机实测"}, Origin: "作者亲历",
			Conditions: "64 KiB", Result: "平均 445.14 Gb/s，约为标称的 55.6%", Limits: "多 QP 没有测", Status: "待验证", Anchor: "#heading-1"}
		body, _ := json.Marshal(map[string]any{"version": 0, "facts": facts, "note": "给编辑看的"})
		editor(t, store, "PUT", id, string(body))
		editor(t, store, "POST", id+"/show", `{"version":1}`)
		ids = append(ids, id)
	}
	_ = store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorWhole})
	return New(store, Site{Origin: "https://blog.example"}), store, root, ids
}

func editor(t *testing.T, store *content.Store, method, path, body string) {
	t.Helper()
	r, w := httptest.NewRequest(method, "/api/field/"+path, strings.NewReader(body)), httptest.NewRecorder()
	r.Header.Set("Content-Type", "application/json")
	if store.FieldHTTP(w, r); w.Code != 200 {
		t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body)
	}
}

func mustHold(t *testing.T, body string, want ...string) {
	t.Helper()
	for _, part := range want {
		if !strings.Contains(body, part) {
			t.Errorf("without %q", part)
		}
	}
}

func lacks(t *testing.T, body string, unwanted ...string) {
	t.Helper()
	for _, part := range unwanted {
		if strings.Contains(body, part) {
			t.Errorf("with %q", part)
		}
	}
}

const benchFigure = `{"part":"网口","read":[{"value":"445.14","unit":"Gb/s","note":"平均"}],"calc":[{"text":"约为标称的 55.6%"}]}`

func TestFieldPageWithAndWithoutFigures(t *testing.T) {
	h, store, root, ids := bench(t, "B300", "GB300")
	plain := get(t, h, "/blog/field/").Body.String()
	mustHold(t, plain, "在两种机器前", "八台服务器", `<a href="/blog/field/" aria-current="true">全部 2</a>`, `<a href="/blog/field/?project=B300">B300 1</a>`,
		`aria-label="跳到：内容类型"><a href="#p1">实测记录 <span>2</span></a>`, `class="figure sentence"`, "没有覆盖", "这张卡没有写", "记录时间：未注明", "来源：作者亲历",
		`href="/blog/`+ids[0]+`/#heading-1">核对原始记录</a>`, `<p class="kick">B300 实测 01</p>`)
	lacks(t, plain, "算得", "横条", "给编辑看的", "<style", "style=", "onclick")

	editor(t, store, "PUT", ids[0]+"/chart", benchFigure)
	h.Invalidate()
	drawn := get(t, h, "/blog/field/").Body.String()
	mustHold(t, drawn, `aria-label="跳到：量的是哪一段"><a href="#p2">网口 <span>1</span></a><a href="#p6">其他 <span>1</span></a>`, `<b>445.14</b>`, `class="figure sentence"`)

	// The card says something else now, so its figure is no longer true.
	facts := content.FieldFacts{Kinds: []string{"实测记录"}, Project: "B300", Evidence: []string{"真机实测"}, Origin: "作者亲历", Conditions: "64 KiB", Result: "重测后更高", Limits: "没有", Status: "已复测"}
	body, _ := json.Marshal(map[string]any{"version": 2, "facts": facts})
	editor(t, store, "PUT", ids[0], string(body))
	editor(t, store, "POST", ids[0]+"/show", `{"version":3}`)
	h.Invalidate()
	lacks(t, get(t, h, "/blog/field/").Body.String(), "<b>445.14</b>")

	if err := os.WriteFile(root+"/state/field-charts.json", []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	h.Invalidate()
	if w := get(t, h, "/blog/field/"); w.Code != 200 || !strings.Contains(w.Body.String(), "重测后更高") {
		t.Errorf("a broken file: %d", w.Code)
	}

	article, err := store.Get(ids[1], "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Action(ids[1], "unpublish", article.Version); err != nil {
		t.Fatal(err)
	}
	h.Invalidate()
	lacks(t, get(t, h, "/blog/field/").Body.String(), ids[1], "GB300")
}

func TestFieldChoices(t *testing.T) {
	h, _, _, ids := bench(t, "B300", "GB300")
	one := get(t, h, "/blog/field/?project=B300&junk=1")
	body := one.Body.String()
	mustHold(t, body, `<a href="/blog/field/?project=B300" aria-current="true">B300 1</a>`, "m-"+ids[0][:8])
	lacks(t, body, "m-"+ids[1][:8], "field-chosen", "junk") // the strip already says which machine
	if one.Header().Get("X-Robots-Tag") == "" {
		t.Error("a narrowed page is not one for search engines")
	}

	body = get(t, h, "/blog/field/?project=B300&component=RDMA+B300&component=RDMA+GB300").Body.String()
	mustHold(t, html.UnescapeString(body), `<a href="/blog/field/?component=RDMA+B300&component=RDMA+GB300">全部 2</a>`, // a machine keeps the other choices
		`<a href="/blog/field/?component=RDMA+GB300&project=B300" aria-label="去掉条件 RDMA B300">`, "查看 1 张")

	body = get(t, h, "/blog/field/?project=B300&component=RDMA+GB300").Body.String()
	mustHold(t, body, "没有同时符合这些条件的卡", "符合条件的 0 张，共 2 张")
	mustHold(t, get(t, h, "/blog/field/?project=%22%3E%3Cscript%3E").Body.String(), "去掉条件 &#34;&gt;&lt;script&gt;")
}

func TestFieldWithOtherMachines(t *testing.T) {
	h, _, _, _ := bench(t, "B300", "GB300", "H200")
	body := get(t, h, "/blog/field/").Body.String()
	mustHold(t, body, "八台服务器", "H200 1", "在机器前") // two are drawn, but they are not all
	lacks(t, body, "两种机器前")

	h, _, _, _ = bench(t, "H200", "")
	body = get(t, h, "/blog/field/").Body.String()
	mustHold(t, body, "全部 2", "H200 1")
	lacks(t, body, "八台服务器", `class="domains"`)

	h, _, _, _ = bench(t, "")
	lacks(t, get(t, h, "/blog/field/").Body.String(), "pick-m")

	h, _, _, _ = bench(t, "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8")
	if n := strings.Count(get(t, h, "/blog/field/").Body.String(), `<a href="/blog/field/?project=`); n != fieldMachines {
		t.Errorf("%d machines in the strip", n)
	}
}
