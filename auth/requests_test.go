package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestARequestBecomesAnAccountOnlyWhenGranted(t *testing.T) {
	s, admin, _, _, _, _ := accountServer(t)
	path := filepath.Join(t.TempDir(), "requests.json")
	var err error
	if s.requests, err = openRequestStore(path); err != nil {
		t.Fatal(err)
	}
	said := make(chan string, 4)
	s.requests.send = func(address, text, link string) error { said <- address + " " + text + " " + link; return nil }
	ask := func(name, password, contact string) *httptest.ResponseRecorder {
		s.attempts = map[string]attempt{}
		return call(s, "POST", "/auth/join", `{"username":"`+name+`","password":"`+password+`","contact":"`+contact+`","note":"想读实测"}`, nil)
	}
	const secret = "a-long-password"
	if w := call(s, "PUT", "/api/requests/notice", `{"address":"https://open.feishu.cn/open-apis/bot/v2/hook/abc"}`, admin); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	<-said
	for _, wrong := range [][3]string{{"", secret, "mail"}, {"新 人", secret, "mail"}, {"新人", "short", "mail"}, {"新人", secret, "x"}} {
		if w := ask(wrong[0], wrong[1], wrong[2]); w.Code != 400 {
			t.Errorf("%v: %d", wrong, w.Code)
		}
	}
	if w := ask("新人", secret, "me@example.com"); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	select {
	case message := <-said:
		if !strings.Contains(message, "有人申请账号：新人") || strings.Contains(message, "example.com") || strings.Contains(message, "想读实测") {
			t.Errorf("the notice says %q", message)
		}
	case <-time.After(3 * time.Second):
		t.Error("nobody was told")
	}
	if ask("新人", secret, "other").Code != 409 || ask("ASHER", secret, "other").Code != 409 {
		t.Error("a name is taken once it is asked for")
	}
	raw, _ := os.ReadFile(path)
	if strings.Contains(string(raw), secret) {
		t.Error("the password itself is on disk")
	}
	login := func(password string) *httptest.ResponseRecorder {
		s.attempts = map[string]attempt{}
		return call(s, "POST", "/auth/login", `{"username":"新人","password":"`+password+`","remember":false,"next":"/"}`, nil)
	}
	if w := login(secret); w.Code != 403 || !strings.Contains(w.Body.String(), "PENDING") {
		t.Errorf("waiting: %d %s", w.Code, w.Body)
	}
	if w := login("some-other-password"); w.Code != 401 || strings.Contains(w.Body.String(), "PENDING") {
		t.Error("only the right password hears of the request")
	}
	if w := call(s, "GET", "/auth/session", "", admin); !strings.Contains(w.Body.String(), `"waiting":1`) {
		t.Error("the administrator is not told")
	}
	list := call(s, "GET", "/api/requests", "", admin).Body.String()
	if !strings.Contains(list, "me@example.com") || !strings.Contains(list, `"notice":"飞书"`) || strings.Contains(list, "hook/abc") || strings.Contains(list, "salt") {
		t.Errorf("the list shows %s", list)
	}
	// Everything is still there after a start.
	if again, err := openRequestStore(path); err != nil || again.Count() != 1 || again.address() == "" {
		t.Error("a request is lost with the process")
	}
	id := s.requests.List()[0].ID
	if w := call(s, "POST", "/api/requests/"+id, "", admin); w.Code != 201 || !strings.Contains(w.Body.String(), `"role":"reader"`) {
		t.Fatal(w.Code, w.Body)
	}
	if login(secret).Code != 200 || s.requests.Count() != 0 || call(s, "POST", "/api/requests/"+id, "", admin).Code != 404 {
		t.Error("granted once, and the person can sign in")
	}
	ask("另一位", secret, "13800000000")
	id = s.requests.List()[0].ID
	if call(s, "DELETE", "/api/requests/"+id, "", admin).Code != 200 {
		t.Error("a refusal")
	}
	if raw, _ := os.ReadFile(path); strings.Contains(string(raw), "13800000000") {
		t.Error("a refused person's contact is kept")
	}
	if login(secret).Code != 200 {
		t.Error("the other account is untouched")
	}
}

func TestOnlyAdministratorsSettleRequests(t *testing.T) {
	s, _, editor, reader, _, _ := accountServer(t)
	for role, cookie := range map[string]*http.Cookie{roleEditor: editor, roleReader: reader} {
		for _, path := range []string{"/api/requests", "/api/visitor", "/api/requests/notice"} {
			if w := call(s, "GET", path, "", cookie); w.Code != http.StatusForbidden {
				t.Errorf("%s as %s: %d", path, role, w.Code)
			}
		}
		if strings.Contains(call(s, "GET", "/auth/session", "", cookie).Body.String(), "waiting") {
			t.Error("others hear how many wait")
		}
	}
	if call(s, "GET", "/api/requests", "", nil).Code != 401 {
		t.Error("nobody at all")
	}
}

func TestNoticesGoToKnownRobotsOnly(t *testing.T) {
	for address, fine := range map[string]bool{
		"https://open.feishu.cn/open-apis/bot/v2/hook/x": true, "https://oapi.dingtalk.com/robot/send?access_token=x": true,
		"https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x": true, "https://api.day.app/x": true, "https://sctapi.ftqq.com/x.send": true,
		"http://open.feishu.cn/open-apis/bot/v2/hook/x": false, "https://open.feishu.cn/": false, "https://open.feishu.cn.evil.example/open-apis/bot/v2/hook/x": false,
		"https://127.0.0.1/open-apis/bot/v2/hook/x": false, "https://a@api.day.app/x": false, "https://api.day.app:8080/x": false, "https://api.day.app/": false, "file:///etc/passwd": false,
	} {
		if _, err := noticeKind(address); (err == nil) != fine {
			t.Errorf("%s: %v", address, err)
		}
	}
}
