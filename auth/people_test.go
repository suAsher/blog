package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func readingOf(t *testing.T, s *authServer, who *http.Cookie) map[string]struct {
	Bookmarked bool    `json:"bookmarked"`
	Progress   float64 `json:"progress"`
} {
	t.Helper()
	w := call(s, "GET", "/api/reading-state", "", who)
	var body struct {
		Data struct {
			Entries map[string]struct {
				Bookmarked bool    `json:"bookmarked"`
				Progress   float64 `json:"progress"`
			} `json:"entries"`
		} `json:"data"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil {
		t.Fatalf("reading state: %d %s", w.Code, w.Body.String())
	}
	return body.Data.Entries
}

func keep(t *testing.T, s *authServer, who *http.Cookie, n int, key string, progress int) {
	t.Helper()
	op := fmt.Sprintf(`{"operations":[{"opId":"00000000-0000-4000-8000-%012d","key":"%s","base":{"bookmarked":0,"progress":0},"patch":{"bookmarked":true,"progress":%d}}]}`, n, key, progress)
	if w := call(s, "POST", "/api/reading-state", op, who); w.Code != 200 || !strings.Contains(w.Body.String(), `"conflicts":[]`) {
		t.Fatalf("keeping: %d %s", w.Code, w.Body.String())
	}
}

func TestEveryAccountHasItsOwnRecord(t *testing.T) {
	s, admin, editor, reader, published, draft := accountServer(t)
	keep(t, s, admin, 1, published, 40)
	for name, who := range map[string]*http.Cookie{"editor": editor, "reader": reader} {
		if got := readingOf(t, s, who); len(got) != 0 {
			t.Errorf("a new %s begins with %v", name, got)
		}
	}
	keep(t, s, reader, 2, published, 70)
	if a, r, e := readingOf(t, s, admin)[published], readingOf(t, s, reader)[published], readingOf(t, s, editor); a.Progress != 40 || r.Progress != 70 || len(e) != 0 {
		t.Errorf("records run together: %v %v %v", a, r, e)
	}
	note := func(who *http.Cookie, document string) int {
		return call(s, "POST", "/api/annotations", `{"documentId":"`+document+`","quote":{"exact":"句","prefix":"","suffix":""},"body":"记"}`, who).Code
	}
	if note(reader, published) != 201 {
		t.Error("a reader may mark a published article")
	}
	if note(reader, draft) != 404 {
		t.Error("a draft must look as if it did not exist")
	}
	list := func(who *http.Cookie) string {
		return call(s, "GET", "/api/annotations?documentId="+published, "", who).Body.String()
	}
	if !strings.Contains(list(reader), `"body":"记"`) || strings.Contains(list(admin), `"body":"记"`) || strings.Contains(list(editor), `"body":"记"`) {
		t.Error("marks belong to who made them")
	}
}

// The administrators who shared the common record keep it, each a copy; an
// account that comes later has none of it, and none can inherit the first one's.
func TestADeletedMarkCanComeBack(t *testing.T) {
	s, admin, _, reader, published, _ := accountServer(t)
	made := decodeData(t, call(s, "POST", "/api/annotations", `{"documentId":"`+published+`","quote":{"exact":"句","prefix":"","suffix":""},"body":"留着"}`, reader))
	id := made["id"].(string)
	pulse := func(who *http.Cookie) string { return call(s, "GET", "/api/pulse", "", who).Body.String() }
	mine, theirs := pulse(reader), pulse(admin)
	if call(s, "DELETE", "/api/annotations/"+id, `{"version":1}`, reader).Code != 200 {
		t.Fatal("delete")
	}
	if pulse(reader) == mine || pulse(admin) != theirs {
		t.Error("only one's own pulse moves")
	}
	bin := func(who *http.Cookie) string { return call(s, "GET", "/api/annotations/trash", "", who).Body.String() }
	if !strings.Contains(bin(reader), "留着") || strings.Contains(bin(admin), "留着") {
		t.Error("what was deleted is there for its owner only")
	}
	if call(s, "POST", "/api/annotations/"+id+"/restore", "", admin).Code != 404 {
		t.Error("nobody restores the mark of another")
	}
	for range 2 {
		if back := call(s, "POST", "/api/annotations/"+id+"/restore", "", reader); back.Code != 200 || !strings.Contains(back.Body.String(), `"version":2`) {
			t.Fatal("restore", back.Code, back.Body.String())
		}
	}
	if strings.Contains(bin(reader), "留着") || !strings.Contains(call(s, "GET", "/api/annotations?all=1", "", reader).Body.String(), "留着") {
		t.Error("restored, it is a mark again and no longer deleted")
	}
	call(s, "DELETE", "/api/annotations/"+id, `{"version":2}`, reader)
	if call(s, "DELETE", "/api/annotations/trash", "", reader).Code != 200 || strings.Contains(bin(reader), "留着") {
		t.Error("the bin can be emptied")
	}
}

func TestARouteIsSharedAndItsExercisesAreNot(t *testing.T) {
	s, admin, editor, reader, published, draft := accountServer(t)
	made := call(s, "POST", "/api/learning-paths", `{"title":"路线","description":"","accent":"mint","chapters":[{"id":"one","title":"一","description":"","documentIds":["`+published+`","`+draft+`"],"exercise":"做一遍"}]}`, editor)
	if made.Code != 201 {
		t.Fatal(made.Body.String())
	}
	id := decodeData(t, made)["id"].(string)
	seen := func(who *http.Cookie) string { return call(s, "GET", "/api/learning-paths/"+id, "", who).Body.String() }
	if got := seen(reader); !strings.Contains(got, published) || strings.Contains(got, draft) {
		t.Error("a reader sees the published part of a route:", got)
	}
	tick := func(who *http.Cookie) int {
		return call(s, "PUT", "/api/learning-paths/"+id+"/practice", `{"chapterId":"one","practiced":true}`, who).Code
	}
	if tick(reader) != 200 || !strings.Contains(seen(reader), `"practiced":true`) {
		t.Error("a reader ticks an exercise for themselves")
	}
	if strings.Contains(seen(editor), `"practiced":true`) || strings.Contains(seen(admin), `"practiced":true`) {
		t.Error("an exercise done by one is shown as done by others")
	}
	if got := call(s, "PUT", "/api/learning-paths/"+id, `{}`, reader).Code; got != 403 {
		t.Error("a reader must not change a route:", got)
	}
	if got := call(s, "POST", "/api/learning-paths", `{}`, reader).Code; got != 403 {
		t.Error("a reader must not make a route:", got)
	}
}

func TestAPlaceKeepsItsRoute(t *testing.T) {
	s, admin, _, reader, published, _ := accountServer(t)
	put := func(who *http.Cookie, at int, trail string) int {
		return call(s, "PUT", "/api/places", fmt.Sprintf(`{"visits":{"%s":{"at":%d,"slug":"s-2","part":"第二节","trail":"%s","step":"abcd1234"}}}`, published, at, trail), who).Code
	}
	get := func(who *http.Cookie) string { return call(s, "GET", "/api/places", "", who).Body.String() }
	if put(reader, 200, "helm") != 200 || put(reader, 100, "older") != 200 {
		t.Fatal("a reader keeps their place")
	}
	if got := get(reader); !strings.Contains(got, `"trail":"helm"`) || !strings.Contains(got, `"part":"第二节"`) {
		t.Error("an older visit must not replace a later one:", got)
	}
	if got := get(admin); !strings.Contains(got, `"visits":{}`) {
		t.Error("places run together:", got)
	}
	if put(reader, 300, "../x") != 400 {
		t.Error("a trail is a plain name")
	}
}

func TestTheCommonRecordIsHandedOverOnce(t *testing.T) {
	s := testServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.api = content.NewHandler(store)
	admin, published := login(t, s, false), "0123456789abcdef0123456789abcdef"
	keep(t, s, admin, 1, published, 55)
	second, err := s.users.Create("second", roleAdmin, "a long password 12")
	if err != nil {
		t.Fatal(err)
	}
	first := s.users.Oldest()
	if s.first, s.elders, err = store.SharePast(first, []string{second.ID}); err != nil {
		t.Fatal(err)
	}
	cookie := loginAs(t, s, "second", "a long password 12")
	if got := readingOf(t, s, cookie)[published]; got.Progress != 55 {
		t.Fatalf("the second administrator lost the record: %v", got)
	}
	third, _ := s.users.Create("third", roleAdmin, "a long password 13")
	// Another start changes nothing, whoever is an administrator by then.
	if s.first, s.elders, err = store.SharePast(third.ID, []string{third.ID}); err != nil || s.first != first || s.elders[third.ID] {
		t.Fatal("handed over twice", s.first, s.elders, err)
	}
	if got := readingOf(t, s, loginAs(t, s, "third", "a long password 13")); len(got) != 0 {
		t.Error("a later administrator begins with", got)
	}
	if err := s.users.Delete(second.ID, first); err != nil {
		t.Fatal(err)
	}
	if got := s.personOf(publicAccount{ID: second.ID}); got.Key != second.ID {
		t.Error("the record of a removed account went to the next one")
	}
}

func TestWritingIsCountedForWhoWrote(t *testing.T) {
	// The fixture's article and draft were written by the first editor.
	s, admin, first, _, _, _ := accountServer(t)
	if w := call(s, "POST", "/api/users", `{"username":"editor-2","role":"editor","password":"password-second"}`, admin); w.Code != 201 {
		t.Fatal(w.Body.String())
	}
	editor := loginAs(t, s, "editor-2", "password-second")
	stats := func(who *http.Cookie) (out struct {
		Data struct {
			Drafts []struct{ Title string } `json:"drafts"`
			Stats  struct{ Draft, Published int }
			Streak struct{ Current int }
		}
	}) {
		_ = json.Unmarshal(call(s, "GET", "/api/dashboard", "", who).Body.Bytes(), &out)
		return
	}
	if got := stats(editor).Data; got.Stats.Draft != 0 || len(got.Drafts) != 0 || got.Streak.Current != 0 || got.Stats.Published != 1 {
		t.Errorf("a new editor is shown the work of others: %+v", got)
	}
	made := call(s, "POST", "/api/documents", `{"title":"编辑的草稿","description":"","date":"2026-12-29","tags":[],"category":"","cover":"","visibility":"private","source":"正文"}`, editor)
	if made.Code != 201 {
		t.Fatal(made.Body.String())
	}
	if got := stats(editor).Data; got.Stats.Draft != 1 || got.Streak.Current != 1 {
		t.Errorf("own work is missing: %+v", got)
	}
	if got := stats(first).Data; got.Stats.Draft != 1 || got.Drafts[0].Title == "编辑的草稿" {
		t.Errorf("the draft of another is counted as one's own: %+v", got)
	}
	for who, want := range map[*http.Cookie]int{editor: 1, first: 2, admin: 0} {
		body := call(s, "GET", "/api/documents?status=all&mine=1", "", who).Body.String()
		if strings.Count(body, `"createdAt"`) != want {
			t.Errorf("own documents: %d, want %d: %s", strings.Count(body, `"createdAt"`), want, body)
		}
	}
}
