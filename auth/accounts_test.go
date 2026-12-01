package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func loginAs(t *testing.T, s *authServer, username, password string) *http.Cookie {
	t.Helper()
	data, _ := json.Marshal(map[string]any{"username": username, "password": password})
	w := call(s, "POST", "/auth/login", string(data), nil)
	if w.Code != 200 {
		t.Fatalf("login %s: status %d %s", username, w.Code, w.Body.String())
	}
	return w.Result().Cookies()[0]
}

func decodeData(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode %q: %v", w.Body.String(), err)
	}
	return body.Data
}

func verifyPage(s *authServer, cookie *http.Cookie, uri string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", "https://space.example/auth/verify", nil)
	r.Header.Set("X-Forwarded-Uri", uri)
	r.AddCookie(cookie)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

// accountServer has an admin (legacy "asher"), an editor and a reader, plus a
// content store with one published and one draft document.
func accountServer(t *testing.T) (s *authServer, admin, editor, reader *http.Cookie, published, draft string) {
	t.Helper()
	s = testServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.api = content.NewHandler(store)
	admin = login(t, s, false)
	for _, spec := range [][2]string{{"Editor-1", "editor"}, {"reader-1", "reader"}} {
		body, _ := json.Marshal(map[string]string{"username": spec[0], "role": spec[1], "password": "password-" + spec[1]})
		if w := call(s, "POST", "/api/users", string(body), admin); w.Code != 201 {
			t.Fatalf("create %s: %d %s", spec[0], w.Code, w.Body.String())
		}
	}
	editor = loginAs(t, s, "editor-1", "password-editor") // usernames are case-insensitive
	reader = loginAs(t, s, "reader-1", "password-reader")

	create := func(title, source string) (string, int) {
		body, _ := json.Marshal(map[string]any{"title": title, "date": "2026-11-30", "tags": []string{}, "source": source})
		w := call(s, "POST", "/api/documents", string(body), editor)
		if w.Code != 201 {
			t.Fatalf("editor create: %d %s", w.Code, w.Body.String())
		}
		d := decodeData(t, w)
		return d["id"].(string), int(d["version"].(float64))
	}
	published, version := create("Published note", "visible body")
	if w := call(s, "POST", "/api/documents/"+published+"/publish", `{"version":`+itoa(version)+`}`, editor); w.Code != 200 {
		t.Fatalf("publish: %d %s", w.Code, w.Body.String())
	}
	draft, _ = create("Secret draft", "draft-only-xyzzy")
	return
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func TestLegacyCredentialBecomesPersistentAdmin(t *testing.T) {
	path := filepath.Join(t.TempDir(), "accounts", "users.json")
	legacy := testServer(t).credentials
	store, err := openUserStore(path, legacy)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("account file missing or not 0600: %v %v", info, err)
	}
	if user, ok := store.Authenticate("asher", "test-only-password"); !ok || user.Role != roleAdmin {
		t.Fatal("legacy login must become the admin")
	}
	if _, err := store.Create("second", roleReader, "long-enough-pw"); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	if strings.Contains(string(raw), "long-enough-pw") {
		t.Fatal("plaintext password persisted")
	}
	reopened, err := openUserStore(path, credentials{})
	if err != nil || len(reopened.List()) != 2 {
		t.Fatalf("reopen: %v %d", err, len(reopened.List()))
	}
	if _, ok := reopened.Authenticate("SECOND", "long-enough-pw"); !ok {
		t.Fatal("persisted account cannot log in")
	}
}

func TestReaderSeesOnlyPublishedContent(t *testing.T) {
	s, _, _, reader, published, draft := accountServer(t)
	w := call(s, "GET", "/api/documents?status=all&limit=100", "", reader)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "Published note") || strings.Contains(w.Body.String(), "Secret draft") {
		t.Fatalf("reader list must be published-only: %d %s", w.Code, w.Body.String())
	}
	if w := call(s, "GET", "/api/documents/"+draft, "", reader); w.Code != 404 || strings.Contains(w.Body.String(), "xyzzy") {
		t.Fatalf("reader must not read drafts: %d", w.Code)
	}
	if w := call(s, "GET", "/api/documents/"+published+"?view=working", "", reader); w.Code != 200 {
		t.Fatalf("reader published read: %d", w.Code)
	}
	for _, path := range []string{"/api/dashboard", "/api/inbox", "/api/reading-state", "/api/annotations?documentId=" + published,
		"/api/documents/" + published + "/history", "/api/documents/" + published + "/export", "/api/learning-paths", "/api/workspaces"} {
		if got := call(s, "GET", path, "", reader).Code; got != 403 {
			t.Errorf("reader GET %s: got %d, want 403", path, got)
		}
	}
	for _, path := range []string{"/api/documents", "/api/documents/" + published + "/unpublish", "/api/preview", "/api/ai/reindex", "/api/ai/related"} {
		if got := call(s, "POST", path, `{}`, reader).Code; got != 403 {
			t.Errorf("reader POST %s: got %d, want 403", path, got)
		}
	}
	if got := call(s, "PUT", "/api/documents/"+published, `{}`, reader).Code; got != 403 {
		t.Errorf("reader PUT: got %d", got)
	}
	if got := call(s, "GET", "/api/graph?view=working", "", reader).Code; got != 200 {
		t.Errorf("reader graph: %d", got)
	}
}

func TestRolePagesAndAccountAdministration(t *testing.T) {
	s, admin, editor, reader, _, _ := accountServer(t)
	for uri, want := range map[string]string{"/": "/articles/", "/manage/": "/articles/", "/inbox/x": "/articles/", "/learn/": "/articles/", "/articles/": "", "/ask/": "", "/account/": ""} {
		w := verifyPage(s, reader, uri)
		if got := w.Header().Get("Location"); got != want || (want == "" && w.Code != 204) {
			t.Errorf("reader %s: %d %q, want %q", uri, w.Code, got, want)
		}
	}
	if w := verifyPage(s, editor, "/manage/"); w.Code != 204 {
		t.Fatalf("editor manage page: %d", w.Code)
	}
	for _, cookie := range []*http.Cookie{editor, reader} {
		if got := call(s, "GET", "/api/users", "", cookie).Code; got != 403 {
			t.Fatalf("non-admin listed users: %d", got)
		}
	}
	w := call(s, "GET", "/api/users", "", admin)
	if w.Code != 200 || strings.Contains(w.Body.String(), "password_hash") || strings.Contains(w.Body.String(), "salt") {
		t.Fatalf("user list leaks verifiers or failed: %d %s", w.Code, w.Body.String())
	}
	var list struct {
		Data struct {
			Accounts []publicAccount `json:"accounts"`
			Self     string          `json:"self"`
		} `json:"data"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &list)
	ids := map[string]string{}
	for _, a := range list.Data.Accounts {
		ids[a.Role] = a.ID
	}
	if got := call(s, "POST", "/api/users", `{"username":"READER-1","role":"reader","password":"another-pass"}`, admin).Code; got != 409 {
		t.Fatalf("duplicate username: %d", got)
	}
	if got := call(s, "POST", "/api/users", `{"username":"short","role":"reader","password":"short"}`, admin).Code; got != 400 {
		t.Fatalf("weak password accepted: %d", got)
	}
	// The only admin cannot lock themselves out.
	for _, body := range []string{`{"role":"reader"}`, `{"disabled":true}`} {
		if got := call(s, "PATCH", "/api/users/"+list.Data.Self, body, admin).Code; got != 409 {
			t.Fatalf("self lockout %s: %d", body, got)
		}
	}
	if got := call(s, "DELETE", "/api/users/"+list.Data.Self, "", admin).Code; got != 409 {
		t.Fatalf("self delete: %d", got)
	}
	// Role changes apply on the next request; disabling ends sessions.
	if got := call(s, "PATCH", "/api/users/"+ids["editor"], `{"role":"reader"}`, admin).Code; got != 200 {
		t.Fatalf("demote editor: %d", got)
	}
	if got := call(s, "POST", "/api/documents", `{"title":"x","date":"2026-11-30","tags":[],"source":"x"}`, editor).Code; got != 403 {
		t.Fatalf("demoted editor can still write: %d", got)
	}
	if got := call(s, "PATCH", "/api/users/"+ids["reader"], `{"disabled":true}`, admin).Code; got != 200 {
		t.Fatalf("disable reader: %d", got)
	}
	if got := call(s, "GET", "/api/documents", "", reader).Code; got != 401 {
		t.Fatalf("disabled account kept access: %d", got)
	}
	if got := call(s, "POST", "/auth/login", `{"username":"reader-1","password":"password-reader"}`, nil).Code; got != 401 {
		t.Fatalf("disabled account logged in: %d", got)
	}
	if got := call(s, "DELETE", "/api/users/"+ids["reader"], "", admin).Code; got != 200 {
		t.Fatalf("delete reader: %d", got)
	}
	// Admin reset revokes the target's sessions and sets a new password.
	if got := call(s, "PATCH", "/api/users/"+ids["editor"], `{"password":"reset-by-admin"}`, admin).Code; got != 200 {
		t.Fatalf("reset: %d", got)
	}
	if got := call(s, "GET", "/api/account", "", editor).Code; got != 401 {
		t.Fatalf("reset did not revoke sessions: %d", got)
	}
	loginAs(t, s, "Editor-1", "reset-by-admin")
}

func TestSelfServicePasswordChange(t *testing.T) {
	s := testServer(t)
	first := login(t, s, false)
	second := login(t, s, true)
	if w := call(s, "GET", "/api/account", "", first); w.Code != 200 || decodeData(t, w)["role"] != roleAdmin {
		t.Fatalf("account info: %d %s", w.Code, w.Body.String())
	}
	if got := call(s, "POST", "/api/account/password", `{"currentPassword":"wrong-password","newPassword":"brand-new-password"}`, first).Code; got != 403 {
		t.Fatalf("wrong current password accepted: %d", got)
	}
	if got := call(s, "POST", "/api/account/password", `{"currentPassword":"test-only-password","newPassword":"brand-new-password"}`, first).Code; got != 200 {
		t.Fatalf("change: %d", got)
	}
	if got := call(s, "GET", "/api/account", "", first).Code; got != 200 {
		t.Fatal("current session must survive its own password change")
	}
	if got := call(s, "GET", "/api/account", "", second).Code; got != 401 {
		t.Fatal("other sessions must be revoked")
	}
	if got := call(s, "POST", "/auth/login", `{"username":"asher","password":"test-only-password"}`, nil).Code; got != 401 {
		t.Fatal("old password still works")
	}
	loginAs(t, s, "asher", "brand-new-password")
	if w := call(s, "GET", "/auth/session", "", first); !strings.Contains(w.Body.String(), `"role":"admin"`) {
		t.Fatalf("session endpoint must expose role: %s", w.Body.String())
	}
}

func TestAdminCannotDemoteSelfEvenWithAnotherAdmin(t *testing.T) {
	s := testServer(t)
	self := s.users.List()[0].ID
	if _, err := s.users.Create("second-admin", roleAdmin, "second-admin-pw"); err != nil {
		t.Fatal(err)
	}
	for _, change := range []accountChange{{Role: ptr(roleEditor)}, {Disabled: ptr(true)}} {
		if _, err := s.users.Update(self, self, change); err == nil {
			t.Fatalf("self change %+v allowed", change)
		}
	}
}

func TestDisabledAccountRejectedEvenWithLiveSession(t *testing.T) {
	s := testServer(t)
	created, err := s.users.Create("someone", roleEditor, "someone-password")
	if err != nil {
		t.Fatal(err)
	}
	cookie := loginAs(t, s, "someone", "someone-password")
	// Bypass the HTTP handler so no revocation happens: the per-request
	// account lookup alone must end access.
	if _, err := s.users.Update(s.users.List()[0].ID, created.ID, accountChange{Disabled: ptr(true)}); err != nil {
		t.Fatal(err)
	}
	if got := call(s, "GET", "/api/account", "", cookie).Code; got != 401 {
		t.Fatalf("disabled account still served: %d", got)
	}
}

func ptr[T any](v T) *T { return &v }
