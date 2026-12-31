package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Opening an article and reading on in it are two things, and the account keeps both.
func TestALookIsRememberedAndTakesNoPlaceAway(t *testing.T) {
	s, _, _, reader, published, _ := accountServer(t)
	put := func(body string) int {
		return call(s, "PUT", "/api/places", fmt.Sprintf(`{"visits":{"%s":{%s}}}`, published, body), reader).Code
	}
	type visit struct {
		At, Seen int64
		Slug     string
	}
	get := func() visit {
		var answer struct {
			Data struct{ Visits map[string]visit }
		}
		if err := json.Unmarshal(call(s, "GET", "/api/places", "", reader).Body.Bytes(), &answer); err != nil {
			t.Fatal(err)
		}
		return answer.Data.Visits[published]
	}
	if put(`"at":0,"seen":100`) != 200 || get() != (visit{Seen: 100}) {
		t.Fatal("a look alone is kept:", get())
	}
	if put(`"at":200,"slug":"s-2"`) != 200 || get() != (visit{200, 100, "s-2"}) {
		t.Error("a place leaves the look:", get())
	}
	if put(`"at":0,"seen":300`) != 200 || get() != (visit{200, 300, "s-2"}) {
		t.Error("a later look leaves the place:", get())
	}
	if put(`"at":0,"seen":50`) != 200 || get().Seen != 300 {
		t.Error("an older look changes nothing:", get())
	}
	if put(`"at":0`) != 400 || put(`"at":0,"seen":-1`) != 400 {
		t.Error("a visit has a time")
	}
}

// After two months a request is gone from the disk, not only from the list.
func TestOldRequestsLeaveTheDisk(t *testing.T) {
	path := filepath.Join(t.TempDir(), "requests.json")
	store, err := openRequestStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store.now = func() time.Time { return time.Now().Add(-requestExpiry - time.Hour) }
	if err := store.add(joinRequest{ID: newAccountID(), Username: "旧人", Contact: "13800000000", Salt: make([]byte, 16), Hash: make([]byte, 32), Iterations: passwordIterations, At: store.now()}); err != nil {
		t.Fatal(err)
	}
	if raw, _ := os.ReadFile(path); !strings.Contains(string(raw), "13800000000") {
		t.Fatal("it was not kept at all")
	}
	if _, err := openRequestStore(path); err != nil {
		t.Fatal(err)
	}
	if raw, _ := os.ReadFile(path); strings.Contains(string(raw), "13800000000") {
		t.Error("a way to reach somebody outlives the request")
	}
	store.now = time.Now
	for i := range 9 {
		if store.few("10.0.0.1") != (i < 8) {
			t.Error("one address asks eight times a day at most:", i)
		}
	}
	if !store.few("10.0.0.2") {
		t.Error("another address may still ask")
	}
}
