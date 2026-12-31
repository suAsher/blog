package main

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"asher.space/auth/content"
	"asher.space/auth/public"
)

func TestBoardBelongsToTheAdministrator(t *testing.T) {
	s, admin, editor, reader, _, _ := accountServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	created, err := store.Create(content.Content{Title: "一篇公开的文章", Date: "2026-11-20", Visibility: "public", Source: "正文"}, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Action(created.ID, "publish", created.Version); err != nil {
		t.Fatal(err)
	}
	s.meter = store.Meter()
	directory := &directoryAPI{store: store, usage: store.Usage()}
	s.directory, s.board = directory, &boardAPI{server: s, store: store, directory: directory, machine: newMachine(t.TempDir())}
	_ = store.SetVisitorPolicy(content.VisitorPolicy{Other: content.VisitorWhole})
	s.public = public.New(store, public.Site{Origin: "https://space.example"})

	visit := func(path, agent, from string) int {
		r := httptest.NewRequest("GET", "https://space.example"+path, nil)
		r.Header.Set("User-Agent", agent)
		r.Header.Set("Referer", from)
		r.RemoteAddr = "203.0.113.77:4000"
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		return w.Code
	}
	const browser = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"
	if visit("/blog/"+created.ID+"/", browser, "https://www.google.com/search?q=secret-words") != 200 || visit("/blog/"+created.ID+"/", "Googlebot/2.1", "") != 200 || visit("/blog/"+strings.Repeat("0", 32)+"/", browser, "") != 404 {
		t.Fatal("the public page is not answered as before")
	}
	for _, path := range []string{"/api/board", "/api/board/live"} {
		if w := call(s, "GET", path, "", nil); w.Code != 401 {
			t.Errorf("signed out %s: %d", path, w.Code)
		}
		for name, cookie := range map[string]int{"reader": 0, "editor": 1} {
			who := reader
			if cookie == 1 {
				who = editor
			}
			if w := call(s, "GET", path, "", who); w.Code != 403 {
				t.Errorf("%s %s: %d", name, path, w.Code)
			}
		}
		if w := call(s, "POST", path, "{}", admin); w.Code != 403 {
			t.Errorf("writing %s: %d", path, w.Code)
		}
	}
	if to := verifyPage(s, reader, "/board/").Header().Get("Location"); to != "/articles/" {
		t.Errorf("reader opens the board: %q", to)
	}
	if to := verifyPage(s, editor, "/board/").Header().Get("Location"); to != "/" {
		t.Errorf("editor opens the board: %q", to)
	}
	if w := verifyPage(s, admin, "/board/"); w.Code != 204 {
		t.Errorf("administrator: %d", w.Code)
	}

	wide := call(s, "GET", "/api/board", "", admin).Body.String()
	live := call(s, "GET", "/api/board/live", "", admin).Body.String()
	for _, want := range []string{`"title":"一篇公开的文章"`, `"搜索引擎":1`, `"手机":1`, `"views":1,"robots":1`} {
		if !strings.Contains(wide, want) {
			t.Errorf("the board misses %s in %s", want, wide)
		}
	}
	if !strings.Contains(live, `"status":404`) || !strings.Contains(live, `"title":"一篇公开的文章"`) {
		t.Errorf("the last hour: %s", live)
	}
	for _, leak := range []string{"203.0.113.77", "secret-words", "google.com", "iPhone OS", "Googlebot"} {
		if strings.Contains(wide+live, leak) {
			t.Errorf("the board tells %q", leak)
		}
	}
}

func TestMachineReadsWhatLinuxTells(t *testing.T) {
	if busy, all := cpuTimes("cpu  100 5 45 800 50 0 10 0 7 0\ncpu0 1 1 1 1\n"); busy != 160 || all != 1010 {
		t.Errorf("busy %d of %d", busy, all)
	}
	if total, free := memInfo("MemTotal:  2048 kB\nMemFree: 10 kB\nMemAvailable: 1024 kB\n"); total != 2048<<10 || free != 1024<<10 {
		t.Error(total, free)
	}
	if n := inUse(119<<20, "anon 63963136\nfile 59768832\ninactive_file 57671680\nactive_file 1048576\n"); n != 64<<20 {
		t.Errorf("the service uses %d MB", n>>20)
	}
	if n := inUse(5, ""); n != 5 {
		t.Error(n)
	}
	m := newMachine(t.TempDir())
	m.read()
	if state := m.state(); state.DiskUsed < 0 || state.DiskFree <= 0 || state.Tasks == 0 || time.Since(m.started) > time.Minute {
		t.Errorf("%+v", state)
	}
}

func TestPagesBehindTheOfflineWorkerAreCounted(t *testing.T) {
	s, admin, _, _, _, _ := accountServer(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.meter = store.Meter()
	ask := func(uri, accept, dest string) {
		r := httptest.NewRequest("GET", "https://space.example/auth/verify", nil)
		r.Header.Set("X-Forwarded-Uri", uri)
		r.Header.Set("Accept", accept)
		r.Header.Set("Sec-Fetch-Dest", dest)
		r.Header.Set("User-Agent", "Mozilla/5.0 Chrome/140.0 Safari/537.36")
		r.AddCookie(admin)
		s.ServeHTTP(httptest.NewRecorder(), r)
	}
	ask("/board/", "text/html,application/xhtml+xml", "document")
	ask("/articles/", "text/html,application/xhtml+xml", "empty") // through the worker
	ask("/inbox/", "*/*", "empty")                                // fetched by a script
	ask("/_astro/app.js", "*/*", "script")
	if _, days := s.meter.Series(1); days[0].Members != 2 || days[0].Views != 0 {
		t.Errorf("%+v", days[0])
	}
}
