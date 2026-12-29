package main

import (
	"net/http"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func TestOnlyEditorsOfThisSiteChangeFigures(t *testing.T) {
	s, _, editor, reader, _, _ := accountServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.field = http.HandlerFunc(store.FieldHTTP)
	path := "/api/field/" + strings.Repeat("a", 32) + "/chart"
	for who, one := range map[string]struct {
		cookie *http.Cookie
		code   int
	}{"a visitor": {nil, 401}, "a reader": {reader, 403}, "an editor": {editor, 404}} {
		if w := call(s, "PUT", path, `{}`, one.cookie); w.Code != one.code {
			t.Errorf("%s: %d, want %d", who, w.Code, one.code)
		}
	}
}
