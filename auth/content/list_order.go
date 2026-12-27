package content

import (
	"cmp"
	"strings"
	"unicode/utf8"
)

// Orders a list can be asked for. Without one, search results come by relevance
// and everything else by date.
const (
	orderLatest      = "latest"
	orderChapter     = "chapter"
	orderChapterDesc = "chapter-desc"
)

func validOrder(order string) bool {
	switch order {
	case "", orderLatest, orderChapter, orderChapterDesc:
		return true
	}
	return false
}

func leadingDigits(s string) int {
	n := 0
	for n < len(s) && s[n] >= '0' && s[n] <= '9' {
		n++
	}
	return n
}

// compareNumbered compares two normalized texts and reads runs of digits as
// numbers, so that chapter 2 comes before chapter 10 with or without zeros.
func compareNumbered(a, b string) int {
	for a != "" && b != "" {
		if m, n := leadingDigits(a), leadingDigits(b); m > 0 && n > 0 {
			x, y := strings.TrimLeft(a[:m], "0"), strings.TrimLeft(b[:n], "0")
			if c := cmp.Or(cmp.Compare(len(x), len(y)), cmp.Compare(x, y)); c != 0 {
				return c
			}
			a, b = a[m:], b[n:]
			continue
		}
		x, m := utf8.DecodeRuneInString(a)
		y, n := utf8.DecodeRuneInString(b)
		if x != y {
			return cmp.Compare(x, y)
		}
		a, b = a[m:], b[n:]
	}
	return cmp.Compare(len(a), len(b))
}

type chapterKey struct{ series, title, id string }

// compareChapters keeps each series together. Articles without one come last in
// both directions, because they have no place among the chapters.
func compareChapters(a, b chapterKey, descending bool) int {
	if (a.series == "") != (b.series == "") {
		if a.series == "" {
			return 1
		}
		return -1
	}
	c := cmp.Or(compareNumbered(a.series, b.series), compareNumbered(a.title, b.title), cmp.Compare(a.id, b.id))
	if descending {
		return -c
	}
	return c
}
