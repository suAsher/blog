package main

import (
	"net"
	"net/http"
	"time"

	"asher.space/auth/public"
)

const (
	guardSoon = 40  // different articles in ten minutes
	guardDay  = 150 // and in a day, from one address
	guardMost = 20000
)

// reading is what one address has opened without an account.
type reading struct {
	day, soon   time.Time
	all, lately map[string]bool
}

// remember notes that somebody has signed in from an address. Tools of the same
// place are then not taken for strangers. The proxy asks about a session from an
// address of its own, which says nothing of where anybody is.
func (s *authServer) remember(ip string) {
	if at := net.ParseIP(ip); at == nil || at.IsPrivate() || at.IsLoopback() {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.home) >= 1000 {
		s.home = map[string]time.Time{}
	}
	s.home[ip] = s.now()
}

// guard decides how much an anonymous request is shown.
func (s *authServer) guard(r *http.Request) public.Guard {
	ip, now := clientIP(r), s.now()
	s.mu.Lock()
	defer s.mu.Unlock()
	if at, ok := s.home[ip]; ok && now.Sub(at) < 24*time.Hour {
		return public.Guard{Known: true}
	}
	if public.Scraper(r.UserAgent()) {
		return public.Guard{Bare: true}
	}
	id := public.ArticleOf(r.URL.Path)
	if id == "" || ip == "127.0.0.1" || ip == "::1" {
		return public.Guard{}
	}
	one := s.readings[ip]
	if one == nil || now.Sub(one.day) >= 24*time.Hour {
		if len(s.readings) >= guardMost {
			for key, other := range s.readings {
				if now.Sub(other.day) >= 24*time.Hour {
					delete(s.readings, key)
				}
			}
			if len(s.readings) >= guardMost {
				s.readings = map[string]*reading{}
			}
		}
		one = &reading{day: now, soon: now, all: map[string]bool{}, lately: map[string]bool{}}
		s.readings[ip] = one
	}
	if now.Sub(one.soon) >= 10*time.Minute {
		one.soon, one.lately = now, map[string]bool{}
	}
	// Going back to one that was read already costs nothing.
	if !one.all[id] && len(one.all) >= guardDay || !one.lately[id] && len(one.lately) >= guardSoon {
		return public.Guard{Bare: true}
	}
	one.all[id], one.lately[id] = true, true
	return public.Guard{}
}
