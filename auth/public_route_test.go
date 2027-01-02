package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"asher.space/auth/content"
	"asher.space/auth/public"
)

func TestPublicRoutesBypassSessionButAPIDoesNot(t *testing.T) {
	s := testServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.api = content.NewHandler(store)
	_ = store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorWhole})
	s.public = public.New(store, public.Site{Origin: s.credentials.origin})
	for path, want := range map[string]int{"/blog/": 200, "/feed.xml": 200, "/sitemap.xml": 404, "/robots.txt": 200, "/api/documents": 401} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != want {
			t.Errorf("%s: got %d, want %d", path, w.Code, want)
		}
	}
}

func TestPublicLimiterIsSeparateAndBounded(t *testing.T) {
	s := testServer(t)
	for i := 0; i < 120; i++ {
		if !s.allowPublic("203.0.113.9") {
			t.Fatalf("request %d refused early", i)
		}
	}
	if s.allowPublic("203.0.113.9") {
		t.Fatal("per-IP public limit not enforced")
	}
	if !s.allowAPI("203.0.113.9") {
		t.Fatal("public traffic must not consume the API budget")
	}
	for i := 0; i < 5000; i++ {
		s.allowPublic("198.51.100." + string(rune('a'+i%26)) + string(rune('a'+i/26%26)) + string(rune('a'+i/676)))
	}
	if len(s.publicRequests) > 4096 || !s.allowPublic("192.0.2.1") {
		t.Fatal("public limiter must stay bounded and keep admitting new clients")
	}
}

// A page that is let through must not arrive without its styles: the two small
// files every page needs are fixed parts of the program, like the reader's.
func TestStylesOutlastThePageBudget(t *testing.T) {
	s := testServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	_ = store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorWhole})
	s.public = public.New(store, public.Site{Origin: "https://space.example"})
	limited := 0
	for range 130 {
		if call(s, "GET", "/blog/", "", nil).Code == 429 {
			limited++
		}
	}
	if limited != 10 {
		t.Fatalf("%d pages were refused, want 10", limited)
	}
	for _, path := range []string{"/blog/style.css", "/blog/theme.js"} {
		if w := call(s, "GET", path, "", nil); w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
}
