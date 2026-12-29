package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// The bare address shows the blog to whoever never signed in here. Everything
// else, and a session that has run out, still leads to the form.
func TestTheBareAddressOpensTheBlog(t *testing.T) {
	s, _, editor, _, _, _ := accountServer(t)
	old := &http.Cookie{Name: cookieName, Value: "long-gone"}
	for _, one := range []struct {
		uri    string
		cookie *http.Cookie
		code   int
		to     string
	}{
		{"/", nil, 302, "/blog/"},
		{"/", old, 302, "/login/?next=%2F"},
		{"/", editor, 204, ""},
		{"/manage/", nil, 302, "/login/?next=%2Fmanage%2F"},
		{"/?capture=1", nil, 302, "/login/?next=%2F%3Fcapture%3D1"},
	} {
		r := httptest.NewRequest("GET", "https://space.example/auth/verify", nil)
		r.Header.Set("X-Forwarded-Uri", one.uri)
		if one.cookie != nil {
			r.AddCookie(one.cookie)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != one.code || w.Header().Get("Location") != one.to {
			t.Errorf("%s: %d %q, want %d %q", one.uri, w.Code, w.Header().Get("Location"), one.code, one.to)
		}
	}
}
