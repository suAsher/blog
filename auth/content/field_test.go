package content

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func fieldCall(t *testing.T, s *Store, method, path, body string, want int) FieldRecord {
	t.Helper()
	r := httptest.NewRequest(method, "/api/field"+path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	s.FieldHTTP(w, r)
	if w.Code != want {
		t.Fatalf("%s %s: %d, want %d: %s", method, path, w.Code, want, w.Body)
	}
	var answer struct{ Data FieldRecord }
	_ = json.Unmarshal(w.Body.Bytes(), &answer)
	return answer.Data
}

func fieldBody(version int, change func(*FieldFacts)) string {
	facts := FieldFacts{Kinds: []string{"实测记录"}, Project: "GB300", Components: []string{"SGLang"}, Evidence: []string{"真机实测"}, Origin: "资料整理",
		Conditions: "并发 16", Result: "增加 17.6%", Limits: "只测了一种长度", Status: "待验证"}
	if change != nil {
		change(&facts)
	}
	body, _ := json.Marshal(map[string]any{"version": version, "facts": facts, "note": "请核对日期"})
	return string(body)
}

func TestFieldShowsOnlyWhatWasApproved(t *testing.T) {
	root := t.TempDir()
	s, err := NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	make := func(visibility string, publish bool) string {
		d, err := s.Create(Content{Title: "实测", Date: "2026-11-20", Visibility: visibility, Source: "正文"}, "", nil)
		if err != nil {
			t.Fatal(err)
		}
		if publish {
			if _, err := s.Action(d.ID, "publish", d.Version); err != nil {
				t.Fatal(err)
			}
		}
		return d.ID
	}
	id, private, draft := make("public", true), make("", true), make("public", false)
	shown := func() []FieldRecord {
		records, err := s.ShownField()
		if err != nil {
			t.Fatal(err)
		}
		return records
	}

	// A draft shows nothing, and neither does one that lacks a statement.
	fieldCall(t, s, "PUT", "/"+id, fieldBody(0, func(f *FieldFacts) { f.Origin = "" }), 200)
	fieldCall(t, s, "POST", "/"+id+"/show", `{"version":1}`, 422)
	if len(shown()) != 0 {
		t.Fatal("shown without approval")
	}
	fieldCall(t, s, "PUT", "/"+id, fieldBody(1, nil), 200)
	fieldCall(t, s, "POST", "/"+id+"/show", `{"version":2}`, 200)
	if got := shown(); len(got) != 1 || got[0].Shown.Result != "增加 17.6%" || got[0].Note != "" || got[0].Draft.Result != "" {
		t.Fatalf("shown %+v", got)
	}

	// Editing an approved record leaves readers with the approved one.
	fieldCall(t, s, "PUT", "/"+id, fieldBody(3, func(f *FieldFacts) { f.Result = "改过的结果" }), 200)
	if shown()[0].Shown.Result != "增加 17.6%" {
		t.Fatal("a draft reached readers")
	}
	fieldCall(t, s, "PUT", "/"+id, fieldBody(3, nil), 409)
	fieldCall(t, s, "POST", "/"+id+"/show", `{"version":4}`, 200)
	if shown()[0].Shown.Result != "改过的结果" {
		t.Fatal("the replacement was not shown")
	}
	fieldCall(t, s, "POST", "/"+id+"/hide", `{"version":5}`, 200)
	if len(shown()) != 0 {
		t.Fatal("still shown after it was taken down")
	}

	for _, one := range []string{private, draft} {
		fieldCall(t, s, "PUT", "/"+one, fieldBody(0, nil), 200)
		fieldCall(t, s, "POST", "/"+one+"/show", `{"version":1}`, 422)
	}
	for _, change := range []func(*FieldFacts){
		func(f *FieldFacts) { f.Evidence = []string{"听说"} },
		func(f *FieldFacts) { f.Status = "永远正确" },
		func(f *FieldFacts) { f.Date = "上个月" },
		func(f *FieldFacts) { f.Anchor = `#"><script>` },
		func(f *FieldFacts) { f.Limits = strings.Repeat("长", 301) },
	} {
		fieldCall(t, s, "PUT", "/"+id, fieldBody(6, change), 400)
	}
	fieldCall(t, s, "PUT", "/"+strings.Repeat("0", 32), fieldBody(0, nil), 404)
	fieldCall(t, s, "PUT", "/../../etc", fieldBody(0, nil), http.StatusMethodNotAllowed)
	fieldCall(t, s, "PUT", "/not-an-id", fieldBody(0, nil), 400)
	fieldCall(t, s, "DELETE", "/"+id, "", http.StatusMethodNotAllowed)
	info, err := os.Stat(filepath.Join(root, "state", "field.json"))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("file: %v %v", info, err)
	}
}

func TestUsageKeepsTotalsAcrossRestarts(t *testing.T) {
	root := t.TempDir()
	s, err := NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	u := s.Usage()
	u.Count("打开技术目录")
	u.Count("打开技术目录")
	u.Flush()
	raw, err := os.ReadFile(filepath.Join(root, "state", "usage.json"))
	if err != nil || strings.Count(string(raw), ":") != 2 {
		t.Fatalf("a day, a name and a number: %s %v", raw, err)
	}
	if rows := s.Usage().Rows(); len(rows) != 1 || rows[0].Week != 2 || rows[0].Month != 2 {
		t.Fatalf("rows %+v", rows)
	}
}
