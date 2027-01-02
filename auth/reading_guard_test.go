package main

import (
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"asher.space/auth/public"
)

func TestStrangersReadAtTheSpeedOfReading(t *testing.T) {
	s := testServer(t)
	now := time.Date(2027, 1, 2, 9, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	const browser = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"
	ask := func(ip, agent string, n int) public.Guard {
		r := httptest.NewRequest("GET", fmt.Sprintf("/blog/%032x/", n), nil)
		r.RemoteAddr = ip + ":1234"
		r.Header.Set("User-Agent", agent)
		return s.guard(r)
	}
	for i := 0; i < guardSoon; i++ {
		if ask("203.0.113.9", browser, i).Bare {
			t.Fatalf("a reader was stopped at article %d", i)
		}
	}
	if !ask("203.0.113.9", browser, 900).Bare || ask("203.0.113.9", browser, 3).Bare {
		t.Error("one more in ten minutes is too many; going back to an earlier one is not")
	}
	if ask("203.0.113.10", browser, 900).Bare {
		t.Error("another address has its own count")
	}
	total := guardSoon
	for round := 0; round < 6; round++ {
		now = now.Add(11 * time.Minute)
		for i := 0; i < guardSoon; i++ {
			if !ask("203.0.113.9", browser, 1000+round*100+i).Bare {
				total++
			}
		}
	}
	if total != guardDay {
		t.Errorf("%d articles in one day", total)
	}
	now = now.Add(24 * time.Hour)
	if ask("203.0.113.9", browser, 5000).Bare {
		t.Error("the next day begins anew")
	}
	for _, agent := range []string{"", "curl/8.14.1", "python-requests/2.32.5", "GPTBot/1.2", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Scrapy/2.11", "Go-http-client/1.1", "ClaudeBot/1.0", "Bytespider"} {
		if !ask("203.0.113.20", agent, 1).Bare {
			t.Errorf("%q reads the text", agent)
		}
	}
	for _, agent := range []string{browser, "Mozilla/5.0 (Linux; Android 13; CUBOT NOTE 50) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 MicroMessenger/8.0.50"} {
		if public.Scraper(agent) {
			t.Errorf("%q is somebody's browser", agent)
		}
	}
	s.remember("127.0.0.1")
	s.remember("172.18.0.4")
	if len(s.home) != 0 {
		t.Error("the proxy's own address is nobody's home")
	}
	s.remember("203.0.113.20")
	if g := ask("203.0.113.20", "curl/8.14.1", 1); g.Bare || !g.Known {
		t.Error("the owner's own tools go on")
	}
	now = now.Add(25 * time.Hour)
	if !ask("203.0.113.20", "curl/8.14.1", 1).Bare {
		t.Error("for a day after the last time")
	}
}
