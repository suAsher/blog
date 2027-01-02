package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"asher.space/auth/content"
)

// Somebody without an account asks for one here. The password is chosen by the
// applicant and kept only as a verifier, so an administrator lets a person in
// without ever knowing or passing on a password. Nothing else than waiting
// happens until then.

const (
	maxRequests   = 100
	requestExpiry = 60 * 24 * time.Hour
)

type joinRequest struct {
	ID         string    `json:"id"`
	Username   string    `json:"username"`
	Contact    string    `json:"contact"`
	Note       string    `json:"note,omitempty"`
	Salt       []byte    `json:"salt"`
	Hash       []byte    `json:"password_hash"`
	Iterations int       `json:"iterations"`
	At         time.Time `json:"at"`
}

type requestStore struct {
	mu       sync.Mutex
	path     string // empty keeps them in memory only
	requests []joinRequest
	from     map[string][]time.Time // when an address has asked, for a day; in memory only
	notify   string                 // address of a chat robot; it is a secret and never leaves the server whole
	now      func() time.Time
	send     func(address, text, link string) error
}

func openRequestStore(path string) (*requestStore, error) {
	s := &requestStore{path: path, now: time.Now, send: sendNotice}
	if path == "" {
		return s, nil
	}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	var file struct {
		Requests []joinRequest `json:"requests"`
		Notify   string        `json:"notify"`
	}
	if json.Unmarshal(raw, &file) != nil {
		return nil, errors.New("request file is invalid")
	}
	for _, r := range file.Requests {
		if validUsername(r.Username) != nil || len(r.Salt) < 16 || len(r.Hash) != 32 || r.Iterations < passwordIterations || r.Iterations > 2000000 {
			return nil, errors.New("request file is invalid")
		}
	}
	s.requests, s.notify = file.Requests, file.Notify
	s.expireLocked()
	return s, nil
}

func (s *requestStore) saveLocked() error {
	if s.path == "" {
		return nil
	}
	data, err := json.MarshalIndent(map[string]any{"requests": append([]joinRequest{}, s.requests...), "notify": s.notify}, "", "  ")
	if err != nil {
		return err
	}
	return writePrivateFile(s.path, data)
}

// change applies one edit and takes it back when it cannot be kept.
func (s *requestStore) change(edit func()) error {
	requests, notify := append([]joinRequest{}, s.requests...), s.notify
	edit()
	if err := s.saveLocked(); err != nil {
		s.requests, s.notify = requests, notify
		return err
	}
	return nil
}

func (s *requestStore) expireLocked() {
	kept := s.requests[:0:0]
	for _, r := range s.requests {
		if s.now().Sub(r.At) < requestExpiry {
			kept = append(kept, r)
		}
	}
	if len(kept) == len(s.requests) {
		return
	}
	s.requests = kept
	// Gone from the disk as well, not only from the list.
	if err := s.saveLocked(); err != nil {
		log.Printf("an old request could not be removed: %v", err)
	}
}

func (s *requestStore) named(username string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expireLocked()
	for _, r := range s.requests {
		if strings.EqualFold(r.Username, username) {
			return true
		}
	}
	return false
}

func (s *requestStore) add(r joinRequest) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expireLocked()
	for _, known := range s.requests {
		if strings.EqualFold(known.Username, r.Username) {
			return accountFail(409, "USERNAME_TAKEN", "这个账号名已经有人用了，换一个试试。")
		}
	}
	if len(s.requests) >= maxRequests {
		return accountFail(503, "FULL", "等待处理的申请太多了，请过几天再来。")
	}
	return s.change(func() { s.requests = append(s.requests, r) })
}

// Waiting tells an applicant who tries to sign in that the answer is still due.
// Only the right password gets to know that there is a request at all.
func (s *requestStore) Waiting(username, password string) bool {
	s.mu.Lock()
	s.expireLocked()
	var found *joinRequest
	for i := range s.requests {
		if strings.EqualFold(s.requests[i].Username, username) {
			r := s.requests[i]
			found = &r
		}
	}
	s.mu.Unlock()
	return found != nil && account{Salt: found.Salt, Hash: found.Hash, Iterations: found.Iterations}.verifies(password)
}

func (s *requestStore) Count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expireLocked()
	return len(s.requests)
}

// few allows an address eight requests a day, so that one cannot fill the list.
func (s *requestStore) few(address string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	day := s.now().Add(-24 * time.Hour)
	for one, asked := range s.from {
		if !asked[len(asked)-1].After(day) {
			delete(s.from, one)
		}
	}
	recent := s.from[address][:0:0]
	for _, at := range s.from[address] {
		if at.After(day) {
			recent = append(recent, at)
		}
	}
	if len(recent) >= 8 || len(s.from) >= 4096 && len(recent) == 0 {
		return false
	}
	if s.from == nil {
		s.from = map[string][]time.Time{}
	}
	s.from[address] = append(recent, s.now())
	return true
}

type shownRequest struct {
	ID       string    `json:"id"`
	Username string    `json:"username"`
	Contact  string    `json:"contact"`
	Note     string    `json:"note"`
	At       time.Time `json:"at"`
}

func (s *requestStore) List() []shownRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expireLocked()
	out := make([]shownRequest, 0, len(s.requests))
	for _, r := range s.requests {
		out = append(out, shownRequest{r.ID, r.Username, r.Contact, r.Note, r.At})
	}
	return out
}

func (s *requestStore) find(id string) (joinRequest, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expireLocked()
	for _, r := range s.requests {
		if r.ID == id {
			return r, true
		}
	}
	return joinRequest{}, false
}

func (s *requestStore) remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.change(func() {
		kept := s.requests[:0:0]
		for _, r := range s.requests {
			if r.ID != id {
				kept = append(kept, r)
			}
		}
		s.requests = kept
	})
}

func (s *requestStore) address() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.notify
}

func (s *requestStore) setAddress(value string) error {
	if value != "" {
		if _, err := noticeKind(value); err != nil {
			return err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.change(func() { s.notify = value })
}

// robots are the only places a notice may be sent to. The list is closed: the
// address comes from a form, and this server must not be made to call others.
var robots = []struct{ host, path, kind, name string }{
	{"open.feishu.cn", "/open-apis/bot/v2/hook/", "feishu", "飞书"},
	{"oapi.dingtalk.com", "/robot/send", "dingtalk", "钉钉"},
	{"qyapi.weixin.qq.com", "/cgi-bin/webhook/send", "wecom", "企业微信"},
	{"api.day.app", "/", "bark", "Bark"},
	{"sctapi.ftqq.com", "/", "serverchan", "Server 酱"},
}

func noticeKind(address string) (int, error) {
	u, err := url.Parse(address)
	if err == nil && len(address) <= 500 && u.Scheme == "https" && u.User == nil && u.Fragment == "" {
		for i, r := range robots {
			if u.Host == r.host && strings.HasPrefix(u.Path, r.path) && len(u.Path)+len(u.RawQuery) > len(r.path) {
				return i, nil
			}
		}
	}
	return 0, accountFail(400, "INVALID_NOTICE", "只支持飞书、钉钉、企业微信、Bark 和 Server 酱的机器人地址，以 https 开头。")
}

var noticeClient = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// sendNotice speaks to each robot in its own words and reads its answer: some
// of them refuse with a friendly 200.
func sendNotice(address, text, link string) error {
	at, err := noticeKind(address)
	if err != nil {
		return err
	}
	var body []byte
	kind := "application/json; charset=utf-8"
	switch robots[at].kind {
	case "feishu":
		body, _ = json.Marshal(map[string]any{"msg_type": "text", "content": map[string]string{"text": text + "\n" + link}})
	case "dingtalk", "wecom":
		body, _ = json.Marshal(map[string]any{"msgtype": "text", "text": map[string]string{"content": text + "\n" + link}})
	case "bark":
		body, _ = json.Marshal(map[string]string{"title": "账号申请", "body": text, "url": link})
	case "serverchan":
		kind = "application/x-www-form-urlencoded"
		body = []byte(url.Values{"title": {text}, "desp": {link}}.Encode())
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, address, bytes.NewReader(body))
	if err != nil {
		return accountFail(400, "INVALID_NOTICE", "机器人地址无效。")
	}
	request.Header.Set("Content-Type", kind)
	response, err := noticeClient.Do(request)
	if err != nil {
		return accountFail(502, "NOTICE_FAILED", "没有连上"+robots[at].name+"，请检查地址后再试。") // the error would hold the address
	}
	defer response.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(response.Body, 8192))
	var answer struct {
		Code    *int   `json:"code"`
		ErrCode *int   `json:"errcode"`
		Msg     string `json:"msg"`
		ErrMsg  string `json:"errmsg"`
	}
	_ = json.Unmarshal(raw, &answer)
	refused := response.StatusCode/100 != 2 || answer.ErrCode != nil && *answer.ErrCode != 0 || answer.Code != nil && *answer.Code != 0 && *answer.Code != 200
	if refused {
		reason := strings.TrimSpace(answer.Msg + answer.ErrMsg)
		if utf8.RuneCountInString(reason) > 80 || reason == "" {
			reason = fmt.Sprintf("状态 %d", response.StatusCode)
		}
		return accountFail(502, "NOTICE_REFUSED", robots[at].name+"没有收下这条消息："+reason)
	}
	return nil
}

func plainLine(value string, limit int) (string, bool) {
	value = strings.TrimSpace(value)
	if utf8.RuneCountInString(value) > limit {
		return "", false
	}
	for _, r := range value {
		if unicode.IsControl(r) && r != '\n' {
			return "", false
		}
	}
	return value, true
}

// join takes a request for an account. It is open to everybody, so it is asked
// from this site's own page only, five times in five minutes at most.
func (s *authServer) join(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Contact  string `json:"contact"`
		Note     string `json:"note"`
		Website  string `json:"website"` // not on the form; only a machine fills it in
	}
	if !decodeAccountJSON(w, r, &input) {
		return
	}
	if !s.allowAttempt("join:" + clientIP(r)) {
		w.Header().Set("Retry-After", "300")
		respondCode(w, http.StatusTooManyRequests, "BUSY", "申请得有点快，请五分钟后再试。")
		return
	}
	if input.Website != "" {
		respond(w, 200, map[string]bool{"ok": true})
		return
	}
	contact, fine := plainLine(input.Contact, 120)
	note, short := plainLine(input.Note, 300)
	switch {
	case validUsername(input.Username) != nil:
		respondAccountError(w, validUsername(input.Username))
		return
	case validPassword(input.Password) != nil:
		respondAccountError(w, validPassword(input.Password))
		return
	case !fine || utf8.RuneCountInString(contact) < 3 || strings.Contains(contact, "\n"):
		respondCode(w, 400, "INVALID_CONTACT", "请留一个能找到你的联系方式。")
		return
	case !short:
		respondCode(w, 400, "INVALID_NOTE", "说明最多 300 字。")
		return
	}
	if s.users.Named(input.Username) || s.requests.named(input.Username) {
		respondCode(w, 409, "USERNAME_TAKEN", "这个账号名已经有人用了，换一个试试。")
		return
	}
	if !s.requests.few(clientIP(r)) {
		respondCode(w, http.StatusTooManyRequests, "BUSY", "今天从这里提交的申请太多了，请明天再试。")
		return
	}
	release, ok := s.hashSlot(w)
	if !ok {
		return
	}
	salt, hash, err := newVerifier(input.Password)
	release()
	if err != nil {
		respondAccountError(w, err)
		return
	}
	if err := s.requests.add(joinRequest{ID: newAccountID(), Username: input.Username, Contact: contact, Note: note, Salt: salt, Hash: hash, Iterations: passwordIterations, At: s.requests.now().UTC()}); err != nil {
		respondAccountError(w, err)
		return
	}
	if address := s.requests.address(); address != "" {
		// Only the name goes out. How to reach the person stays on this server.
		go func() {
			if err := s.requests.send(address, "有人申请账号："+input.Username, s.credentials.origin+"/account/#requests"); err != nil {
				log.Printf("notice of a request was not sent: %v", err)
			}
		}()
	}
	respond(w, 200, map[string]bool{"ok": true})
}

var requestPath = regexp.MustCompile(`^/api/requests/([a-f0-9]{32})$`)

// serveRequests is the administrator's side: who asks, and where to be told.
func (s *authServer) serveRequests(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	refuse := func(allow string) {
		w.Header().Set("Allow", allow)
		respondCode(w, http.StatusMethodNotAllowed, "", "请求方式无效。")
	}
	switch {
	case path == "/api/requests":
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			refuse("GET, HEAD")
			return
		}
		notice := ""
		if address := s.requests.address(); address != "" {
			if at, err := noticeKind(address); err == nil {
				notice = robots[at].name
			}
		}
		respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"requests": s.requests.List(), "notice": notice}})
	case path == "/api/requests/notice":
		switch r.Method {
		case http.MethodPut:
			var input struct {
				Address string `json:"address"`
			}
			if !decodeAccountJSON(w, r, &input) {
				return
			}
			address := strings.TrimSpace(input.Address)
			// It is kept only once it has shown that it works.
			if address != "" {
				if err := s.requests.send(address, "账号申请的提醒会发到这里", s.credentials.origin+"/account/#requests"); err != nil {
					respondAccountError(w, err)
					return
				}
			}
			if err := s.requests.setAddress(address); err != nil {
				respondAccountError(w, err)
				return
			}
			respond(w, 200, map[string]any{"ok": true, "data": map[string]bool{"saved": true}})
		default:
			refuse("PUT")
		}
	case requestPath.MatchString(path):
		id := requestPath.FindStringSubmatch(path)[1]
		request, found := s.requests.find(id)
		if !found {
			respondCode(w, 404, "NOT_FOUND", "这个申请已经处理过了。")
			return
		}
		switch r.Method {
		case http.MethodPost:
			created, err := s.users.Adopt(request.Username, roleReader, request.Salt, request.Hash, request.Iterations)
			if err != nil {
				respondAccountError(w, err)
				return
			}
			if err := s.requests.remove(id); err != nil {
				log.Printf("a granted request stays on the list: %v", err)
			}
			respond(w, 201, map[string]any{"ok": true, "data": created})
		case http.MethodDelete:
			if err := s.requests.remove(id); err != nil {
				respondAccountError(w, err)
				return
			}
			respond(w, 200, map[string]any{"ok": true, "data": map[string]bool{"deleted": true}})
		default:
			refuse("POST, DELETE")
		}
	default:
		respondCode(w, http.StatusNotFound, "", "接口不存在。")
	}
}

// refresh lets both public sites read again what has just been changed.
func (s *authServer) refresh() {
	for _, site := range []http.Handler{s.public, s.members} {
		if site, ok := site.(interface{ Invalidate() }); ok {
			site.Invalidate()
		}
	}
}

// serveVisitor holds the settings of what an anonymous reader may see.
func (s *authServer) serveVisitor(w http.ResponseWriter, r *http.Request) {
	if s.store == nil {
		respondCode(w, http.StatusServiceUnavailable, "", "文档服务暂时不可用，请稍后重试。")
		return
	}
	switch r.Method {
	case http.MethodGet, http.MethodHead:
	case http.MethodPut:
		var input content.VisitorPolicy
		if !decodeAccountJSON(w, r, &input) {
			return
		}
		// A category that holds nothing just now is not on the page, but keeps its setting.
		now := s.store.VisitorPolicy()
		for name, state := range now.Groups {
			if _, named := input.Groups[name]; !named && input.Groups != nil {
				input.Groups[name] = state
			}
		}
		if input.Other == "" {
			input.Other = now.Other
		}
		switch input.Doors {
		case "":
			input.Doors = now.Doors
		case "open":
			input.Doors = ""
		}
		if err := s.store.SetVisitorPolicy(input); err != nil {
			respondCode(w, 400, "", err.Error())
			return
		}
		s.refresh()
	default:
		w.Header().Set("Allow", "GET, HEAD, PUT")
		respondCode(w, http.StatusMethodNotAllowed, "", "请求方式无效。")
		return
	}
	groups, err := s.store.VisitorGroups()
	if err != nil {
		respondCode(w, http.StatusServiceUnavailable, "", "暂时无法读取分类，请稍后重试。")
		return
	}
	doors := "open"
	if !s.store.VisitorPolicy().Opens() {
		doors = content.VisitorTitle
	}
	respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"groups": groups, "doors": doors}})
}
