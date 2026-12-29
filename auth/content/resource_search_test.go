package content

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func findResources(t *testing.T, s *Store, scope, query string) resourcePage {
	t.Helper()
	w := apiCall(NewHandler(s), "GET", "/api/search/"+scope+"?q="+url.QueryEscape(query), nil)
	var response struct{ Data resourcePage }
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &response) != nil || response.Data.Items == nil {
		t.Fatalf("search %d: %s", w.Code, w.Body.String())
	}
	return response.Data
}
func TestResourceSearchAnnotationSnapshots(t *testing.T) {
	s := testStore(t)
	d := mustCreate(t, s, input("原文摘录"))
	d, err := s.Action(d.ID, "publish", d.Version)
	if err != nil {
		t.Fatal(err)
	}
	body := strings.Repeat("内容", 300) + "TestMarker"
	a, err := s.createAnnotation("", annotationRequest{DocumentID: d.ID, Quote: &TextQuote{Exact: "原文摘录"}, Body: &body})
	if err != nil {
		t.Fatal(err)
	}
	changed := input("新内容")
	changed.Title = "工作稿新标题"
	d, err = s.Update(d.ID, changed, d.Version)
	if err != nil {
		t.Fatal(err)
	}
	page := findResources(t, s, "annotations", "testＭarker 原文 真实")
	if page.Total != 1 || page.Items[0].AnnotationID != a.ID || page.Items[0].Title != "真实文档" || page.Items[0].Quote != "原文摘录" || !strings.Contains(page.Items[0].Body, "TestMarker") {
		t.Fatal(page)
	}
	if findResources(t, s, "annotations", changed.Title).Total != 0 {
		t.Fatal("working title leaked")
	}
	if _, err = s.Action(d.ID, "unpublish", d.Version); err != nil {
		t.Fatal(err)
	}
	if findResources(t, s, "annotations", "原文摘录").Total != 0 {
		t.Fatal("unpublished annotation leaked")
	}
}
func TestResourceSearchImagesByVersionAndPlacement(t *testing.T) {
	s := testStore(t)
	name := strings.Repeat("b", 64) + ".jpg"
	uri := "/api/assets/" + name
	if err := os.WriteFile(filepath.Join(s.root, "assets", name), []byte("image"), 0600); err != nil {
		t.Fatal(err)
	}
	source := "![主机图](images/a%20map.jpg)\n\n`![伪图片](" + uri + ")`\n\n![远程](https://example.invalid/image.jpg)"
	c := input(source)
	c.Cover = uri
	d, err := s.Create(c, "article.md", map[string]string{"images/a%20map.jpg": uri})
	if err != nil {
		t.Fatal(err)
	}
	page := findResources(t, s, "attachments", "真实 map JPEG 正文")
	if page.Total != 1 || page.Items[0].Status != "draft" || page.Items[0].Asset != name || !page.Items[0].Available || !strings.Contains(page.Items[0].Caption, "主机图") {
		t.Fatal(page)
	}
	page = findResources(t, s, "attachments", "封面")
	if page.Total != 1 || !strings.Contains(page.Items[0].Caption, "a map.jpg") {
		t.Fatal(page)
	}
	if findResources(t, s, "attachments", "伪图片").Total != 0 || findResources(t, s, "attachments", "远程").Total != 0 {
		t.Fatal("non-image matched")
	}
	d, err = s.Action(d.ID, "publish", d.Version)
	if err != nil {
		t.Fatal(err)
	}
	changed := input("![变化图](/api/assets/" + strings.Repeat("a", 64) + ".png)")
	changed.Cover = uri
	d, err = s.Update(d.ID, changed, d.Version)
	if err != nil {
		t.Fatal(err)
	}
	page = findResources(t, s, "attachments", "变化图")
	if page.Total != 1 || page.Items[0].Status != "working" || page.Items[0].Available {
		t.Fatal(page)
	}
	page = findResources(t, s, "attachments", "主机图")
	if page.Total != 1 || page.Items[0].Status != "published" {
		t.Fatal(page)
	}
	if page = findResources(t, s, "attachments", "真实"); page.Total != 3 {
		t.Fatal(page)
	}
	if _, err = s.Action(d.ID, "trash", d.Version); err != nil {
		t.Fatal(err)
	}
	if findResources(t, s, "attachments", "真实").Total != 0 {
		t.Fatal("trash exposed")
	}
}
func TestResourceSearchEndpointParameters(t *testing.T) {
	s := testStore(t)
	for _, scope := range []string{"annotations", "attachments"} {
		endpoint := "/api/search/" + scope + "?"
		for _, query := range []string{"", "q=a&q=b", "q=a&limit=0", "q=a&offset=-1", "q=a&tag=x", "q=a&pathId=", "q=a&status=all", "q=%09"} {
			if w := apiCall(NewHandler(s), "GET", endpoint+query, nil); w.Code != 400 {
				t.Fatalf("%s status %d", query, w.Code)
			}
		}
		if w := apiCall(NewHandler(s), "POST", endpoint+"q=x", nil); w.Code != 405 {
			t.Fatal(w.Code)
		}
	}
}

func TestResourceSearchStablePaginationAndDedup(t *testing.T) {
	s := testStore(t)
	uri := "/api/assets/" + strings.Repeat("f", 64) + ".png"
	mustCreate(t, s, input("![第一张]("+uri+")\n\n![第二张]("+uri+")\n\n![第二张]("+uri+")"))
	for i, caption := range []string{"第一张", "第二张", ""} {
		w := apiCall(NewHandler(s), "GET", "/api/search/attachments?q=PNG&limit=1&offset="+strconv.Itoa(i), nil)
		var response struct{ Data resourcePage }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &response) != nil {
			t.Fatal(w.Body.String())
		}
		page := response.Data
		if page.Total != 2 || page.HasMore != (i == 0) || page.Truncated {
			t.Fatal(page)
		}
		if caption == "" && len(page.Items) != 0 || caption != "" && (len(page.Items) != 1 || page.Items[0].Caption != caption) {
			t.Fatal(page)
		}
	}
}
