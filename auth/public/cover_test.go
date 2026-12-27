package public

import (
	"strings"
	"testing"
)

// Expected values come from src/lib/rings.ts, so a change on either side that
// would give an article two different covers fails here.
func TestCoverMatchesTheReader(t *testing.T) {
	for category, want := range map[string]int{"编程语言": 1, "分布式系统": 5, "监控、可观测与 SRE": 2, "": 2} {
		if got := toneOf(category); got != want {
			t.Errorf("tone of %q = %d, want %d", category, got, want)
		}
	}
	set := growRings("0123456789abcdef", 12, 558, 450)
	const first = "M487.8 442.7Q490.2 450 488.9 457.8Q487.6 465.6 482.9 471.9Q478.1 478.1 471.3 481.5Q464.5 484.9 457.3 485.1Q450 485.2 443.3 483.9Q436.5 482.5 429.6 480Q422.6 477.4 417.3 471.6Q411.9 465.8 410.6 457.9Q409.2 450 411.4 442.5Q413.5 434.9 418.4 429.1Q423.3 423.3 429.7 419.8Q436.1 416.3 443.1 414.5Q450 412.6 457.4 413.6Q464.7 414.6 470.7 419Q476.6 423.4 481 429.4Q485.3 435.4 487.8 442.7Z"
	if got := set.closed(0); got != first {
		t.Errorf("first ring differs:\n%s", got)
	}
	if got := set.arc(6, -44, -34); got != "M661.8 245.5L678.5 265L694.2 285.3" {
		t.Errorf("arc differs: %s", got)
	}
}

func TestCoverSplitsTitles(t *testing.T) {
	c := newCover("a", "Go 100｜重试之前", "编程语言", 8)
	if c.Kicker != "Go 100" || c.Headline != "重试之前" || !strings.Contains(string(c.Rings), ">100</text>") {
		t.Errorf("numbered title: %q %q", c.Kicker, c.Headline)
	}
	plain := newCover("a", "<b>没有分隔</b>", "", 0)
	if plain.Kicker != "" || plain.Headline != "<b>没有分隔</b>" || strings.Contains(string(plain.Rings), "<b>") || strings.Contains(string(plain.Rings), "<text") {
		t.Errorf("plain title: %q %q", plain.Kicker, plain.Headline)
	}
}
