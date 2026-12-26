package content

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestPlainLinksKeepWordsAndDropAddresses(t *testing.T) {
	for source, want := range map[string]string{
		"见 [`pool_mode`](https://www.pgbouncer.org/config.html#pool_mode) 的说明": "见 `pool_mode` 的说明",
		"默认[最多重试 10 次](https://example.com/a_(b)/c \"标题\")，之后":                 "默认最多重试 10 次，之后",
		"![架构图](/api/assets/x.png) 与 [![图](/a.png)](https://example.com)":      "架构图 与 图",
		"[站内](/articles/x/)、[小节](#part)、[邮件](mailto:a@b.c)":                    "站内、小节、邮件",
		"取值 `handlers[i](request)`，数组 a[0] (说明) 不变":                            "取值 `handlers[i](request)`，数组 a[0] (说明) 不变",
		"没写完的 [链接](https://example.com/very/long":                              "没写完的 [链接](https://example.com/very/long",
		"[[wiki|别名]] 和 [外层 [内层]](https://example.com)":                         "[[wiki|别名]] 和 外层 [内层]",
	} {
		if got := plainLinks(source); got != want {
			t.Errorf("%q\n got %q\nwant %q", source, got, want)
		}
	}
}

func TestSearchExcerptHasNoHalfAddress(t *testing.T) {
	s := testStore(t)
	address := "https://docs.example.com/" + strings.Repeat("section/", 20) + "hidden-word"
	publishPassage(t, s, strings.Repeat("前文。", 30)+"[配置参考]("+address+") 超时以后要重试，见 [文档]("+address+")。"+strings.Repeat("后文。", 60))
	list, err := s.List(ListOptions{Status: "published", Query: "超时 重试", Limit: 5})
	if err != nil || len(list.Documents) != 1 {
		t.Fatal(list, err)
	}
	body := list.Documents[0].Body
	if strings.Contains(body, "http") || strings.Contains(body, "](") || strings.Contains(body, "section/") ||
		!strings.Contains(body, "配置参考 超时以后要重试，见 文档") {
		t.Fatal("address left in excerpt:", body)
	}
	list, err = s.List(ListOptions{Status: "published", Query: "docs.example.com", Limit: 5})
	if err != nil || len(list.Documents) != 1 || !strings.Contains(list.Documents[0].Body, "docs.example.com") {
		t.Fatal("a searched address must stay visible", list, err)
	}
}

func TestRefusedReferencesAreNotAMissingTopicOrRoute(t *testing.T) {
	s := testStore(t)
	h := NewHandler(s)
	create := func(title string) map[string]any {
		return metadataResult(t, apiCall(h, "POST", "/api/documents", map[string]any{"title": title, "source": "x", "date": "2026-12-26"}))
	}
	trash := func(d map[string]any) {
		apiCall(h, "POST", "/api/documents/"+d["id"].(string)+"/trash", map[string]any{"version": d["version"]})
	}
	saved, late := create("先加入"), create("后加入")
	topic := map[string]any{"title": "专题", "description": "", "documentIds": []any{saved["id"]}, "questions": []any{}, "positions": []any{}}
	route := map[string]any{"title": "路线", "description": "", "accent": "mint", "chapters": []any{map[string]any{"id": "c1", "title": "一", "description": "", "documentIds": []any{saved["id"]}}}}
	workspace := metadataResult(t, apiCall(h, "POST", "/api/workspaces", topic))
	path := metadataResult(t, apiCall(h, "POST", "/api/learning-paths", route))
	trash(saved)
	trash(late)
	topic["documentIds"] = []any{saved["id"], late["id"]}
	route["chapters"].([]any)[0].(map[string]any)["documentIds"] = []any{saved["id"], late["id"]}
	for url, change := range map[string]map[string]any{
		"/api/workspaces/" + workspace["id"].(string): topic, "/api/learning-paths/" + path["id"].(string): route,
	} {
		change["version"] = 1
		w := apiCall(h, "PUT", url, change)
		var body struct {
			Code string
			Data struct{ Unavailable []unavailableDocument }
		}
		if json.Unmarshal(w.Body.Bytes(), &body) != nil || body.Code != "DOCUMENTS_UNAVAILABLE" ||
			len(body.Data.Unavailable) != 1 || body.Data.Unavailable[0].ID != late["id"] || body.Data.Unavailable[0].State != "trash" {
			t.Fatal(url, w.Code, w.Body.String())
		}
		missing := apiCall(h, "PUT", url[:len(url)-32]+strings.Repeat("a", 32), change)
		if missing.Code != 404 || strings.Contains(missing.Body.String(), "DOCUMENTS_UNAVAILABLE") {
			t.Fatal("a missing record must not look like a missing document", missing.Body.String())
		}
	}
}

func TestInboxReportsTheStateOfSelectedDocuments(t *testing.T) {
	s := testStore(t)
	h := NewHandler(s)
	kept := mustCreate(t, s, input("保留"))
	gone := mustCreate(t, s, input("移走"))
	if _, err := s.Action(gone.ID, "trash", gone.Version); err != nil {
		t.Fatal(err)
	}
	absent := strings.Repeat("a", 32)
	data, err := s.listInbox(inboxOptions{Filter: inboxFilter{View: "verified"}, Limit: 50, Selected: []string{kept.ID, gone.ID, absent}})
	if err != nil || len(data.Documents) != 0 || len(data.Selected) != 3 || data.Selected[0].State != "available" || data.Selected[0].Title != kept.Title ||
		data.Selected[1].State != "trash" || data.Selected[2].State != "deleted" {
		t.Fatalf("%+v %v", data, err)
	}
	if w := apiCall(h, "GET", "/api/inbox?selected=nope", nil); w.Code != 400 {
		t.Fatal("invalid identifier accepted", w.Code)
	}
	if w := apiCall(h, "GET", "/api/inbox", nil); strings.Contains(w.Body.String(), `"selected"`) {
		t.Fatal("unasked states returned")
	}
}
