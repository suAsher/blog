package public

import (
	"encoding/xml"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"asher.space/auth/content"
)

const asset = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.png"
const privateAsset = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210.png"

type fixture struct {
	store                           *content.Store
	handler                         *Handler
	public, private, draft, changed string
}

func publish(t *testing.T, store *content.Store, c content.Content) string {
	t.Helper()
	detail, err := store.Create(c, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Action(detail.ID, "publish", detail.Version); err != nil {
		t.Fatal(err)
	}
	return detail.ID
}

func setup(t *testing.T) fixture {
	t.Helper()
	root := t.TempDir()
	store, err := content.NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{asset, privateAsset} {
		if err := os.WriteFile(filepath.Join(root, "assets", name), []byte("\x89PNG\r\n\x1a\nfake"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	f := fixture{store: store}
	f.private = publish(t, store, content.Content{Title: "私密规划", Date: "2026-11-01", Source: "内部计划 ![x](/api/assets/" + privateAsset + ")"})
	f.public = publish(t, store, content.Content{Title: "公开文章", Description: "一篇公开文章", Date: "2026-11-20", Tags: []string{"Go"},
		Visibility: "public", Source: "正文 [[私密规划]] 与 [[第二篇]] ![图](/api/assets/" + asset + ")\n\n[手写链接](/articles/" + f.private + "/)"})
	publish(t, store, content.Content{Title: "第二篇", Date: "2025-01-02", Visibility: "public", Source: "第二篇正文 ]]> 结束"})
	draft, err := store.Create(content.Content{Title: "公开草稿", Date: "2026-11-21", Visibility: "public", Source: "草稿"}, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	f.draft = draft.ID
	// Public snapshot with private working changes: only the snapshot is visible.
	f.changed = publish(t, store, content.Content{Title: "已发布版本", Date: "2026-10-01", Visibility: "public", Source: "旧正文"})
	current, _ := store.Get(f.changed, "")
	if _, err := store.Update(f.changed, content.Content{Title: "未发布的新标题", Date: "2026-10-01", Visibility: "public", Source: "秘密修改"}, current.Version); err != nil {
		t.Fatal(err)
	}
	_ = store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorWhole})
	f.handler = New(store, Site{Origin: "https://blog.example", Title: "测试站", Author: "asher"})
	return f
}

func get(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	recorder := httptest.NewRecorder()
	h.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
	return recorder
}

// known asks from an address somebody has signed in from.
func known(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	recorder := httptest.NewRecorder()
	h.ServeHTTP(recorder, WithGuard(httptest.NewRequest(http.MethodGet, path, nil), Guard{Known: true}))
	return recorder
}

func TestListShowsOnlyPublicSnapshots(t *testing.T) {
	f := setup(t)
	response := get(t, f.handler, "/blog/")
	body := response.Body.String()
	if response.Code != 200 {
		t.Fatalf("status %d", response.Code)
	}
	for _, want := range []string{"公开文章", "第二篇", "已发布版本", `rel="alternate" type="application/rss+xml"`} {
		if !strings.Contains(body, want) {
			t.Errorf("list misses %q", want)
		}
	}
	for _, leak := range []string{"私密规划", "公开草稿", "未发布的新标题"} {
		if strings.Contains(body, leak) {
			t.Errorf("list leaks %q", leak)
		}
	}
	if csp := response.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'none'") || !strings.Contains(csp, "script-src 'self';") || strings.Contains(csp, "unsafe") {
		t.Errorf("unexpected CSP %q", csp)
	}
	if tagged := get(t, f.handler, "/blog/?tag=go").Body.String(); !strings.Contains(tagged, "公开文章") || strings.Contains(tagged, "第二篇") {
		t.Error("tag filter did not narrow the list")
	}
	if get(t, f.handler, "/blog/?tag=nope").Code != 404 {
		t.Error("unknown tag should be 404")
	}
}

func TestArticleHidesPrivateLinksAndRewritesAssets(t *testing.T) {
	f := setup(t)
	response := get(t, f.handler, "/blog/"+f.public+"/")
	body := response.Body.String()
	if response.Code != 200 {
		t.Fatalf("status %d", response.Code)
	}
	if !strings.Contains(body, `<span class="wiki-link wiki-link--plain">私密规划</span>`) {
		t.Error("link to a private document must render as plain text")
	}
	if strings.Contains(body, "/articles/") || strings.Contains(body, "/manage/") || strings.Contains(body, "/api/assets/") {
		t.Error("public page exposes private paths")
	}
	if !strings.Contains(body, `src="/blog/assets/`+asset+`"`) {
		t.Error("asset URL was not rewritten for public access")
	}
	if !strings.Contains(body, `property="og:title" content="公开文章"`) || !strings.Contains(body, `rel="canonical" href="https://blog.example/blog/`+f.public+`/"`) {
		t.Error("missing share metadata")
	}
	for _, id := range []string{f.private, f.draft, "0123456789abcdef0123456789abcdef"} {
		if code := get(t, f.handler, "/blog/"+id+"/").Code; code != 404 {
			t.Errorf("%s: got %d, want 404", id, code)
		}
	}
	changed := get(t, f.handler, "/blog/"+f.changed+"/").Body.String()
	if !strings.Contains(changed, "旧正文") || strings.Contains(changed, "秘密修改") || strings.Contains(changed, "未发布的新标题") {
		t.Error("public page must show the published snapshot, not the working draft")
	}
	if code := get(t, f.handler, "/blog/"+f.public).Code; code != http.StatusMovedPermanently {
		t.Errorf("missing trailing slash redirect, got %d", code)
	}
}

func TestAssetsOnlyWhenReferencedByPublicSnapshot(t *testing.T) {
	f := setup(t)
	response := get(t, f.handler, "/blog/assets/"+asset)
	if response.Code != 200 || response.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("public asset: %d %q", response.Code, response.Header().Get("Content-Type"))
	}
	for _, name := range []string{privateAsset, "../documents/x.json", "nope.png"} {
		if code := get(t, f.handler, "/blog/assets/"+name).Code; code != 404 {
			t.Errorf("%s: got %d, want 404", name, code)
		}
	}
}

func TestFeedSitemapRobots(t *testing.T) {
	f := setup(t)
	feed := get(t, f.handler, "/feed.xml")
	if !strings.HasPrefix(feed.Header().Get("Content-Type"), "application/rss+xml") {
		t.Fatalf("feed content type %q", feed.Header().Get("Content-Type"))
	}
	var parsed struct {
		Channel struct {
			Items []struct {
				Title   string `xml:"title"`
				Link    string `xml:"link"`
				Content string `xml:"http://purl.org/rss/1.0/modules/content/ encoded"`
			} `xml:"item"`
		} `xml:"channel"`
	}
	if err := xml.Unmarshal(feed.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("feed is not valid XML: %v", err)
	}
	if len(parsed.Channel.Items) != 3 {
		t.Fatalf("feed has %d items, want 3", len(parsed.Channel.Items))
	}
	first := parsed.Channel.Items[0]
	if first.Title != "公开文章" || first.Link != "https://blog.example/blog/"+f.public+"/" {
		t.Errorf("unexpected first item %+v", first)
	}
	if first.Content != "" || strings.Contains(feed.Body.String(), "encoded") {
		t.Error("a feed names the articles; their text is read on the site")
	}
	if get(t, f.handler, "/sitemap.xml").Code != 404 {
		t.Error("the list of all addresses is for the owner's own tools")
	}
	sitemap := known(t, f.handler, "/sitemap.xml").Body.String()
	if !strings.Contains(sitemap, "https://blog.example/blog/"+f.public+"/") || strings.Contains(sitemap, f.private) {
		t.Error("sitemap content is wrong")
	}
	robots := get(t, f.handler, "/robots.txt").Body.String()
	if robots != "User-agent: *\nDisallow: /\n" {
		t.Errorf("robots.txt: %q", robots)
	}
}

func TestOnlyReadMethods(t *testing.T) {
	f := setup(t)
	recorder := httptest.NewRecorder()
	f.handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/blog/", nil))
	if recorder.Code != http.StatusMethodNotAllowed {
		t.Fatalf("got %d", recorder.Code)
	}
}

func TestMatches(t *testing.T) {
	for path, want := range map[string]bool{"/blog/": true, "/blog": true, "/feed.xml": true, "/robots.txt": true,
		"/sitemap.xml": true, "/api/documents": false, "/blogger/": false, "/articles/x/": false} {
		if Matches(path) != want {
			t.Errorf("Matches(%q) = %v", path, !want)
		}
	}
}

func TestAutomaticSummaryKeepsAliasedPrivateTitlesOut(t *testing.T) {
	f := setup(t)
	id := publish(t, f.handler.store, content.Content{Title: "别名文章", Date: "2026-12-01", Visibility: "public",
		Source: "## 小节\n\n见 [[私密规划|内部资料]]。"})
	for _, path := range []string{"/blog/", "/blog/" + id + "/", "/feed.xml"} {
		body := get(t, New(f.handler.store, Site{Origin: "https://blog.example", Title: "测试站"}), path).Body.String()
		if !strings.Contains(body, "见 内部资料。") {
			t.Errorf("%s misses the plain summary", path)
		}
		if path == "/blog/"+id+"/" && strings.Contains(body, "私密规划") || strings.Contains(body, "[[") || strings.Contains(body, "## ") {
			t.Errorf("%s exposes link targets or Markdown", path)
		}
	}
}
