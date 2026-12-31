package main

import (
	"net/http"
	"strings"
	"time"

	"asher.space/auth/content"
)

func (s *authServer) serveContent(w http.ResponseWriter, r *http.Request) {
	user, ok := s.authenticated(r)
	if !ok {
		fail(w, http.StatusUnauthorized, "登录已过期，请重新登录。")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("Origin") != s.credentials.origin {
		fail(w, http.StatusForbidden, "请求来源无效，请刷新页面后重试。")
		return
	}
	if !s.allowAPI(clientIP(r)) {
		w.Header().Set("Retry-After", "60")
		fail(w, http.StatusTooManyRequests, "请求较多，请稍后再试。")
		return
	}
	if r.URL.Path == "/api/account" || strings.HasPrefix(r.URL.Path, "/api/account/") ||
		r.URL.Path == "/api/users" || strings.HasPrefix(r.URL.Path, "/api/users/") {
		s.serveAccounts(w, r, user)
		return
	}
	if r.URL.Path == "/api/visitor" || r.URL.Path == "/api/requests" || strings.HasPrefix(r.URL.Path, "/api/requests/") {
		if user.Role != roleAdmin {
			respondCode(w, http.StatusForbidden, "FORBIDDEN", "只有管理员可以管理账号。")
			return
		}
		if r.URL.Path == "/api/visitor" {
			s.serveVisitor(w, r)
		} else {
			s.serveRequests(w, r)
		}
		return
	}
	if !authorizeAPI(user.Role, r) {
		respondCode(w, http.StatusForbidden, "FORBIDDEN", "当前账号没有执行此操作的权限。")
		return
	}
	if s.api == nil {
		fail(w, http.StatusServiceUnavailable, "文档服务暂时不可用，请稍后重试。")
		return
	}
	r = r.WithContext(content.WithPerson(r.Context(), s.personOf(user)))
	if r.Method != http.MethodGet && r.Method != http.MethodHead && (strings.HasPrefix(r.URL.Path, "/api/documents") || strings.HasPrefix(r.URL.Path, "/api/field") || strings.HasPrefix(r.URL.Path, "/api/import")) {
		defer s.refresh() // what is published shows at once, not when the pages are next due
	}
	// A known content hash is not sufficient permission to read a draft image.
	if user.Role == roleReader && strings.HasPrefix(r.URL.Path, "/api/assets/") {
		assets, ok := s.api.(interface{ PublishedAsset(string) bool })
		if !ok || !assets.PublishedAsset(strings.TrimPrefix(r.URL.Path, "/api/assets/")) {
			fail(w, http.StatusNotFound, "图片不存在。")
			return
		}
	}
	if s.ai != nil && strings.HasPrefix(r.URL.Path, "/api/ai/") {
		s.ai.ServeHTTP(w, r)
		return
	}
	if s.field != nil && (r.URL.Path == "/api/field" || strings.HasPrefix(r.URL.Path, "/api/field/")) {
		s.field.ServeHTTP(w, r)
		return
	}
	if s.board != nil && strings.HasPrefix(r.URL.Path, "/api/board") {
		s.board.ServeHTTP(w, r)
		return
	}
	if s.directory != nil && strings.HasPrefix(r.URL.Path, "/api/catalog/") {
		s.directory.ServeHTTP(w, r)
		return
	}
	s.api.ServeHTTP(w, r)
}

// personOf names the account to the store. The first account of the space keeps
// the place its record has always had.
func (s *authServer) personOf(user publicAccount) content.Person {
	key := user.ID
	if key == s.first || s.first == "" && key == s.users.Oldest() {
		key = ""
	}
	return content.Person{Key: key, Elder: key == "" || s.elders[key], Reader: user.Role == roleReader}
}

// allowPublic bounds anonymous page requests per IP. When the table is full it
// starts over instead of refusing everyone, keeping memory fixed.
func (s *authServer) allowPublic(ip string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	entry, found := s.publicRequests[ip]
	if !found || !now.Before(entry.until) {
		if len(s.publicRequests) >= 4096 {
			for key, value := range s.publicRequests {
				if !now.Before(value.until) {
					delete(s.publicRequests, key)
				}
			}
			if len(s.publicRequests) >= 4096 {
				s.publicRequests = make(map[string]attempt)
			}
		}
		entry = attempt{until: now.Add(time.Minute)}
	}
	if entry.count >= 120 {
		return false
	}
	s.publicRequests[ip] = attempt{count: entry.count + 1, until: entry.until}
	return true
}

func (s *authServer) allowAPI(ip string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	for key, entry := range s.apiRequests {
		if !now.Before(entry.until) {
			delete(s.apiRequests, key)
		}
	}
	entry, found := s.apiRequests[ip]
	if !found {
		if len(s.apiRequests) >= 1024 {
			return false
		}
		entry = attempt{until: now.Add(time.Minute)}
	}
	if entry.count >= 600 {
		return false
	}
	s.apiRequests[ip] = attempt{count: entry.count + 1, until: entry.until}
	return true
}
