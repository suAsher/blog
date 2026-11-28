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
	s.public = public.New(store, public.Site{Origin: s.credentials.origin})
	for path, want := range map[string]int{"/blog/": 200, "/feed.xml": 200, "/sitemap.xml": 200, "/robots.txt": 200, "/api/documents": 401} {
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
