package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func TestDirectoryAndFieldRoles(t *testing.T) {
	s, _, editor, reader, _, _ := accountServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.directory, s.field = &directoryAPI{store: store, usage: store.Usage()}, http.HandlerFunc(store.FieldHTTP)
	publish := func(title, source string) content.Detail {
		d, err := store.Create(content.Content{Title: title, Date: "2026-11-20", Visibility: "public", Source: source}, "", nil)
		if err != nil {
			t.Fatal(err)
		}
		done, err := store.Action(d.ID, "publish", d.Version)
		if err != nil {
			t.Fatal(err)
		}
		return done
	}
	a, b := publish("甲", "正文\n\n## 小节\n\n内容"), publish("乙", "正文")
	stray := publish("没人收录", "正文")
	list := func(x, y content.Detail) string {
		return "## 01.01 开始\n\n- [甲](/articles/" + x.ID + "/)\n- [乙](/articles/" + y.ID + "/)\n\n**直达小节**　[在](/articles/" + a.ID + "/#heading) · [不在](/articles/" + a.ID + "/#没有这一节)\n"
	}
	guide := publish("技术目录 01｜开始", list(a, b))
	publish("技术栈索引｜全部", "**基础**\n\n- [01　开始](/articles/"+guide.ID+"/)\n")

	for path, want := range map[string]int{"/api/catalog/page": 200, "/api/catalog/around?id=" + a.ID: 200, "/api/catalog/tree/01/": 200, "/api/catalog/page?chapter=77": 404, "/api/catalog/check": 403, "/api/field": 403} {
		if w := call(s, "GET", path, "", reader); w.Code != want {
			t.Errorf("reader %s: %d, want %d", path, w.Code, want)
		}
		if w := call(s, "GET", path, "", nil); w.Code != 401 {
			t.Errorf("signed out %s: %d", path, w.Code)
		}
	}
	if w := call(s, "POST", "/api/field/"+a.ID+"/show", `{"version":0}`, reader); w.Code != 403 {
		t.Errorf("reader approves: %d", w.Code)
	}
	if to := verifyPage(s, reader, "/field/").Header().Get("Location"); to != "/blog/field/" {
		t.Errorf("reader opens the desk: %q", to)
	}

	// The working copy of a guide swaps two articles; readers do not see it yet.
	current, err := store.Get(guide.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Update(guide.ID, content.Content{Title: current.Title, Date: current.Date, Visibility: "public", Source: list(b, a)}, current.Version); err != nil {
		t.Fatal(err)
	}
	w := call(s, "GET", "/api/catalog/check", "", editor)
	var check struct {
		Data struct {
			Problems []struct{ Kind, ID string }
			Edited   string
			Changed  int
			Changes  []struct{ Before, After string }
		}
	}
	if err := json.Unmarshal(w.Body.Bytes(), &check); err != nil || w.Code != 200 {
		t.Fatalf("check: %d %v", w.Code, err)
	}
	kinds := map[string]string{}
	for _, p := range check.Data.Problems {
		kinds[p.Kind] = p.ID
	}
	if kinds["没有归类"] != stray.ID || kinds["速查落点失效"] != a.ID || len(check.Data.Problems) != 2 {
		t.Errorf("problems %+v", check.Data.Problems)
	}
	if check.Data.Edited != guide.Title || check.Data.Changed != 2 || !strings.Contains(check.Data.Changes[0].Before+check.Data.Changes[1].Before, "第 1 篇；下一篇《乙》") {
		t.Errorf("preview %+v", check.Data)
	}
	if w := call(s, "GET", "/api/catalog/around?id="+a.ID, "", reader); !strings.Contains(w.Body.String(), b.ID) || !strings.Contains(w.Body.String(), "下一篇") {
		t.Errorf("the published order still leads on: %s", w.Body.String())
	}
}
