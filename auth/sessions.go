package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"net"
	"net/http"
	"strings"
	"time"
)

const cookieName = "__Host-asher_session"

type session struct {
	user   string
	expiry time.Time
}

type attempt struct {
	count int
	until time.Time
}

func (s *authServer) mintSession(user string, remember bool) (*http.Cookie, error) {
	var random [32]byte
	if _, err := rand.Read(random[:]); err != nil {
		return nil, err
	}
	token := base64.RawURLEncoding.EncodeToString(random[:])
	duration := 12 * time.Hour
	maxAge := 0
	if remember {
		duration = longestSession
		maxAge = int(duration.Seconds())
	}
	now := s.now()
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, entry := range s.sessions {
		if !now.Before(entry.expiry) {
			delete(s.sessions, key)
		}
	}
	if len(s.sessions) >= maxSessions {
		var oldest [32]byte
		var earliest time.Time
		for key, entry := range s.sessions {
			if earliest.IsZero() || entry.expiry.Before(earliest) {
				oldest = key
				earliest = entry.expiry
			}
		}
		delete(s.sessions, oldest)
	}
	s.sessions[sha256.Sum256([]byte(token))] = session{user: user, expiry: now.Add(duration)}
	s.persistSessionsLocked()
	return &http.Cookie{Name: cookieName, Value: token, Path: "/", Secure: true, HttpOnly: true,
		SameSite: http.SameSiteLaxMode, MaxAge: maxAge}, nil
}

// authenticated resolves the session to its account. The account is looked up
// on every request, so disabling a user or changing a role applies at once.
func (s *authServer) authenticated(r *http.Request) (publicAccount, bool) {
	key, ok := sessionKey(r)
	if !ok {
		return publicAccount{}, false
	}
	s.mu.Lock()
	entry, found := s.sessions[key]
	if found && !s.now().Before(entry.expiry) {
		delete(s.sessions, key)
		found = false
	}
	s.mu.Unlock()
	if !found {
		return publicAccount{}, false
	}
	user, active := s.users.Lookup(entry.user)
	if !active {
		return publicAccount{}, false
	}
	s.remember(clientIP(r))
	return user, true
}

func sessionKey(r *http.Request) ([32]byte, bool) {
	cookie, err := r.Cookie(cookieName)
	if err != nil || len(cookie.Value) != 43 {
		return [32]byte{}, false
	}
	decoded, err := base64.RawURLEncoding.DecodeString(cookie.Value)
	if err != nil || len(decoded) != 32 {
		return [32]byte{}, false
	}
	return sha256.Sum256([]byte(cookie.Value)), true
}

// revokeUser ends every session of an account except, optionally, the
// caller's own (used after a self-service password change).
func (s *authServer) revokeUser(user string, keep *http.Request) {
	var kept [32]byte
	hasKept := false
	if keep != nil {
		kept, hasKept = sessionKey(keep)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, entry := range s.sessions {
		if entry.user == user && !(hasKept && key == kept) {
			delete(s.sessions, key)
		}
	}
	s.persistSessionsLocked()
}

func (s *authServer) revoke(r *http.Request) {
	if cookie, err := r.Cookie(cookieName); err == nil {
		s.mu.Lock()
		defer s.mu.Unlock()
		key := sha256.Sum256([]byte(cookie.Value))
		if _, found := s.sessions[key]; found {
			delete(s.sessions, key)
			s.persistSessionsLocked()
		}
	}
}

func clientIP(r *http.Request) string {
	remote, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return "unknown"
	}
	// This service has no public port. Only the private reverse proxy may supply IPs.
	if ip := net.ParseIP(remote); ip != nil && (ip.IsPrivate() || ip.IsLoopback()) {
		forwarded := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-For"), ",")[0])
		if net.ParseIP(forwarded) != nil {
			return forwarded
		}
	}
	return remote
}

func (s *authServer) allowAttempt(ip string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	for key, value := range s.attempts {
		if !now.Before(value.until) {
			delete(s.attempts, key)
		}
	}
	value, found := s.attempts[ip]
	if !found {
		if len(s.attempts) >= 1024 {
			return false
		}
		value = attempt{until: now.Add(5 * time.Minute)}
	}
	if value.count >= 5 {
		return false
	}
	s.attempts[ip] = attempt{count: value.count + 1, until: value.until}
	return true
}
