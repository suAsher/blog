package main

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// Pages a reader cannot use: they edit or organise the shared space.
var readerBlockedPages = []string{"/manage", "/inbox", "/workspaces", "/board"}

// pageRedirect sends a role away from private shell pages it cannot use. The
// shells hold no content; this is navigation, the API is the real boundary.
func pageRedirect(role, uri string) string {
	u, err := url.Parse(uri)
	if role != roleReader {
		// The board belongs to whoever runs the site.
		if role != roleAdmin && (err != nil || u.Path == "/board" || strings.HasPrefix(u.Path, "/board/")) {
			return "/"
		}
		return ""
	}
	if err != nil {
		return "/articles/"
	}
	path := u.Path
	if path == "" || path == "/" || path == "/index.html" {
		return "/articles/"
	}
	// The cards are edited there; what they say is on the public page.
	if path == "/field" || strings.HasPrefix(path, "/field/") {
		return "/blog/field/"
	}
	for _, prefix := range readerBlockedPages {
		if path == prefix || strings.HasPrefix(path, prefix+"/") || strings.HasPrefix(path, prefix+".") {
			return "/articles/"
		}
	}
	return ""
}

var (
	readerDocument = regexp.MustCompile(`^/api/documents/[a-f0-9]{32}$`)
	readerPractice = regexp.MustCompile(`^/api/learning-paths/[a-f0-9]{32}/practice$`)
	readerLinks    = regexp.MustCompile(`^/api/documents/[a-f0-9]{32}/links$`)
)

// authorizeAPI decides whether a role may call a content or AI endpoint.
// Editors and admins share the whole space. Readers get an allowlist of
// read-only endpoints, each forced onto the published view so drafts,
// working copies and history stay invisible. What a reader keeps and marks is
// theirs alone and may be written.
func authorizeAPI(role string, r *http.Request) bool {
	if strings.HasPrefix(r.URL.Path, "/api/board") {
		return role == roleAdmin && (r.Method == http.MethodGet || r.Method == http.MethodHead)
	}
	switch role {
	case roleAdmin, roleEditor:
		return true
	case roleReader:
	default:
		return false
	}
	path := r.URL.Path
	read := r.Method == http.MethodGet || r.Method == http.MethodHead
	switch {
	// One's own reading and marks: kept for this account, of published articles.
	case path == "/api/reading-state", path == "/api/places", path == "/api/pulse", path == "/api/reviews", path == "/api/annotations", strings.HasPrefix(path, "/api/annotations/"):
		return true
	// The routes of the space, read only; an exercise is ticked for oneself.
	case readerPractice.MatchString(path):
		return r.Method == http.MethodPut
	case path == "/api/ai/search" || path == "/api/ai/ask":
		return r.Method == http.MethodPost
	case path == "/api/ai/status":
		return read
	case !read:
		return false
	case path == "/api/documents":
		forceQuery(r, "status", "published")
		return true
	case readerDocument.MatchString(path), readerLinks.MatchString(path),
		path == "/api/graph", path == "/api/link-targets":
		forceQuery(r, "view", "published")
		return true
	case path == "/api/learning-paths", strings.HasPrefix(path, "/api/learning-paths/"), path == "/api/random", path == "/api/offline-revisions", path == "/api/search/passages", strings.HasPrefix(path, "/api/catalog/") && path != "/api/catalog/check", strings.HasPrefix(path, "/api/assets/"):
		return true
	}
	return false
}

func forceQuery(r *http.Request, key, value string) {
	q := r.URL.Query()
	q.Set(key, value)
	r.URL.RawQuery = q.Encode()
}

func respondCode(w http.ResponseWriter, status int, code, message string) {
	respond(w, status, map[string]any{"ok": false, "code": code, "message": message})
}

func respondAccountError(w http.ResponseWriter, err error) {
	var known *accountError
	if errors.As(err, &known) {
		respondCode(w, known.Status, known.Code, known.Message)
		return
	}
	respondCode(w, http.StatusInternalServerError, "", "操作未完成，请稍后重试。")
}

func decodeAccountJSON(w http.ResponseWriter, r *http.Request, value any) bool {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		respondCode(w, http.StatusUnsupportedMediaType, "", "请使用 JSON 提交。")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(value) != nil || decoder.Decode(new(any)) != io.EOF {
		respondCode(w, http.StatusBadRequest, "", "提交内容格式无效。")
		return false
	}
	return true
}

// hashSlot bounds concurrent PBKDF2 work shared with login.
func (s *authServer) hashSlot(w http.ResponseWriter) (release func(), ok bool) {
	select {
	case s.hashSlots <- struct{}{}:
		return func() { <-s.hashSlots }, true
	default:
		w.Header().Set("Retry-After", "2")
		respondCode(w, http.StatusTooManyRequests, "BUSY", "请求较多，请稍后再试。")
		return nil, false
	}
}

var accountPath = regexp.MustCompile(`^/api/users/([a-f0-9]{32})$`)

// serveAccounts handles self-service (/api/account) and administration
// (/api/users). Origin was already verified for writes by serveContent.
func (s *authServer) serveAccounts(w http.ResponseWriter, r *http.Request, user publicAccount) {
	path := r.URL.Path
	switch {
	case path == "/api/account":
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			respondCode(w, http.StatusMethodNotAllowed, "", "请求方式无效。")
			return
		}
		respond(w, 200, map[string]any{"ok": true, "data": user})
	case path == "/api/account/password":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			respondCode(w, http.StatusMethodNotAllowed, "", "请求方式无效。")
			return
		}
		var input struct {
			Current string `json:"currentPassword"`
			Next    string `json:"newPassword"`
		}
		if !decodeAccountJSON(w, r, &input) {
			return
		}
		if !s.allowAttempt("password:" + user.ID) {
			w.Header().Set("Retry-After", "300")
			respondCode(w, http.StatusTooManyRequests, "", "尝试次数过多，请稍后再试。")
			return
		}
		release, ok := s.hashSlot(w)
		if !ok {
			return
		}
		defer release()
		if err := s.users.ChangeOwnPassword(user.ID, input.Current, input.Next); err != nil {
			respondAccountError(w, err)
			return
		}
		s.mu.Lock()
		delete(s.attempts, "password:"+user.ID)
		s.mu.Unlock()
		s.revokeUser(user.ID, r) // sign out every other device
		respond(w, 200, map[string]any{"ok": true, "data": map[string]bool{"changed": true}})
	case user.Role != roleAdmin:
		respondCode(w, http.StatusForbidden, "FORBIDDEN", "只有管理员可以管理账号。")
	case path == "/api/users":
		switch r.Method {
		case http.MethodGet, http.MethodHead:
			respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"accounts": s.users.List(), "self": user.ID}})
		case http.MethodPost:
			var input struct {
				Username string `json:"username"`
				Role     string `json:"role"`
				Password string `json:"password"`
			}
			if !decodeAccountJSON(w, r, &input) {
				return
			}
			release, ok := s.hashSlot(w)
			if !ok {
				return
			}
			defer release()
			created, err := s.users.Create(input.Username, input.Role, input.Password)
			if err != nil {
				respondAccountError(w, err)
				return
			}
			respond(w, 201, map[string]any{"ok": true, "data": created})
		default:
			w.Header().Set("Allow", "GET, HEAD, POST")
			respondCode(w, http.StatusMethodNotAllowed, "", "请求方式无效。")
		}
	case accountPath.MatchString(path):
		id := accountPath.FindStringSubmatch(path)[1]
		switch r.Method {
		case http.MethodPatch:
			var input struct {
				Role     *string `json:"role"`
				Disabled *bool   `json:"disabled"`
				Password *string `json:"password"`
			}
			if !decodeAccountJSON(w, r, &input) {
				return
			}
			if input.Password != nil {
				release, ok := s.hashSlot(w)
				if !ok {
					return
				}
				defer release()
			}
			updated, err := s.users.Update(user.ID, id, accountChange{Role: input.Role, Disabled: input.Disabled, Password: input.Password})
			if err != nil {
				respondAccountError(w, err)
				return
			}
			// A reset password or a disabled account ends that user's sessions.
			// Role changes need no revocation: roles are read on every request.
			if input.Password != nil || (input.Disabled != nil && *input.Disabled) {
				s.revokeUser(id, nil)
			}
			respond(w, 200, map[string]any{"ok": true, "data": updated})
		case http.MethodDelete:
			if err := s.users.Delete(user.ID, id); err != nil {
				respondAccountError(w, err)
				return
			}
			s.revokeUser(id, nil)
			respond(w, 200, map[string]any{"ok": true, "data": map[string]bool{"deleted": true}})
		default:
			w.Header().Set("Allow", "PATCH, DELETE")
			respondCode(w, http.StatusMethodNotAllowed, "", "请求方式无效。")
		}
	default:
		respondCode(w, http.StatusNotFound, "", "接口不存在。")
	}
}
