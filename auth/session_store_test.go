package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// restarted returns a fresh process reading the same accounts and sessions.
func restarted(s *authServer, path string) *authServer {
	next := newAuthServer(s.credentials)
	next.users, next.now = s.users, s.now
	next.openSessions(path)
	return next
}

func signedIn(s *authServer, cookie *http.Cookie) bool {
	return call(s, "GET", "/auth/verify", "", cookie).Code == 204
}

func persistentServer(t *testing.T) (*authServer, string) {
	t.Helper()
	s := testServer(t)
	path := filepath.Join(t.TempDir(), "accounts", "sessions.json")
	s.openSessions(path)
	return s, path
}

func TestSignInSurvivesRestartUntilItExpires(t *testing.T) {
	s, path := persistentServer(t)
	now := time.Now()
	s.now = func() time.Time { return now }
	short, long := login(t, s, false), login(t, s, true)
	raw, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(raw), short.Value) || strings.Contains(string(raw), long.Value) {
		t.Fatalf("the file must exist without any token: %v", err)
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
		t.Fatal("session file must be private")
	}
	next := restarted(s, path)
	if !signedIn(next, short) || !signedIn(next, long) {
		t.Fatal("restart ended a valid sign-in")
	}
	now = now.Add(13 * time.Hour)
	next = restarted(s, path)
	if signedIn(next, short) || !signedIn(next, long) {
		t.Fatal("restart changed the lifetime of a sign-in")
	}
	now = now.Add(7 * 24 * time.Hour)
	if signedIn(restarted(s, path), long) {
		t.Fatal("expired sign-in came back")
	}
}

func TestRevokedSignInStaysRevokedAfterRestart(t *testing.T) {
	s, path := persistentServer(t)
	out, other, own := login(t, s, true), login(t, s, true), login(t, s, true)
	call(s, "POST", "/auth/logout", "", out)
	if next := restarted(s, path); signedIn(next, out) || !signedIn(next, other) {
		t.Fatal("sign-out was not kept")
	}
	r, _ := http.NewRequest("POST", "https://space.example/", nil)
	r.AddCookie(own)
	s.revokeUser(s.users.List()[0].ID, r)
	if next := restarted(s, path); signedIn(next, other) || !signedIn(next, own) {
		t.Fatal("changing the password must keep only the current sign-in")
	}
}

func TestFailedSaveNeverRestoresRevokedSignIn(t *testing.T) {
	s, path := persistentServer(t)
	cookie := login(t, s, true)
	// A directory in its place makes the atomic replacement fail.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	call(s, "POST", "/auth/logout", "", cookie)
	if signedIn(s, cookie) {
		t.Fatal("sign-out must work even when it cannot be saved")
	}
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		t.Fatalf("outdated session file was kept: %v", err)
	}
	if signedIn(restarted(s, path), cookie) {
		t.Fatal("revoked sign-in came back")
	}
}

func TestUnusableSessionFilesOnlyRequireSigningInAgain(t *testing.T) {
	s, path := persistentServer(t)
	cookie := login(t, s, true)
	valid, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Sessions []storedSession `json:"sessions"`
	}
	if json.Unmarshal(valid, &file) != nil || len(file.Sessions) != 1 {
		t.Fatal("unexpected file")
	}
	file.Sessions[0].Expiry = time.Now().Add(365 * 24 * time.Hour)
	endless, _ := json.Marshal(file)
	for name, prepare := range map[string]func(){
		"damaged":  func() { _ = os.WriteFile(path, []byte("{"), 0o600) },
		"endless":  func() { _ = os.WriteFile(path, endless, 0o600) },
		"bad key":  func() { _ = os.WriteFile(path, []byte(`{"sessions":[{"key":"zz","user":"a"}]}`), 0o600) },
		"readable": func() { _ = os.WriteFile(path, valid, 0o600); _ = os.Chmod(path, 0o644) },
	} {
		_ = os.Remove(path)
		prepare()
		next := restarted(s, path)
		if signedIn(next, cookie) {
			t.Errorf("%s: sign-in must not be restored", name)
		}
		if fresh := login(t, next, false); !signedIn(restarted(next, path), fresh) {
			t.Errorf("%s: a new sign-in must replace the file", name)
		}
	}
}
