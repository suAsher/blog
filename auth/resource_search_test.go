package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func TestResourceSearchRoleBoundary(t *testing.T) {
	s, admin, editor, reader, _, _ := accountServer(t)
	for _, endpoint := range []string{"/api/search/annotations?q=example", "/api/search/attachments?q=example"} {
		for _, verb := range []string{"GET", "HEAD"} {
			for _, tc := range []struct {
				cookie *http.Cookie
				want   int
			}{{nil, 401}, {reader, 403}, {editor, 200}, {admin, 200}} {
				w := call(s, verb, endpoint, "", tc.cookie)
				if w.Code != tc.want || w.Code == 200 && w.Header().Get("Cache-Control") != "no-store" {
					t.Fatalf("%s %s status %d, want %d", verb, endpoint, w.Code, tc.want)
				}
			}
		}
	}
}
func TestReaderOnlyOpensPublishedImageReferences(t *testing.T) {
	s, _, editor, reader, _, _ := accountServer(t)
	root := t.TempDir()
	store, err := content.NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	s.api = content.NewHandler(store)
	name := strings.Repeat("a", 64) + ".png"
	uri := "/api/assets/" + name
	if err := os.WriteFile(filepath.Join(root, "assets", name), []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	c := content.Content{Title: "稿件", Date: "2026-11-30", Source: "![示意图](img.png)"}
	d, err := store.Create(c, "article.md", map[string]string{"img.png": uri})
	if err != nil {
		t.Fatal(err)
	}
	check := func(want int) {
		t.Helper()
		if w := call(s, "GET", uri, "", reader); w.Code != want {
			t.Fatalf("reader got %d want %d", w.Code, want)
		}
		if w := call(s, "GET", uri, "", editor); w.Code != 200 {
			t.Fatalf("editor got %d", w.Code)
		}
	}
	check(404)
	d, err = store.Action(d.ID, "publish", d.Version)
	if err != nil {
		t.Fatal(err)
	}
	check(200)
	c.Source = "示例代码 `![图](img.png)`"
	d, err = store.Update(d.ID, c, d.Version)
	if err != nil {
		t.Fatal(err)
	}
	check(200)
	if _, err = store.Action(d.ID, "publish", d.Version); err != nil {
		t.Fatal(err)
	}
	check(404)
}
