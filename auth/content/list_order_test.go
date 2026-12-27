package content

import (
	"slices"
	"strings"
	"testing"
)

func TestCompareNumbered(t *testing.T) {
	ordered := []string{"go 2", "go 010", "go 10a", "python 001｜起步", "python 2", "python 99", "python 100", "python 99999999999999999999999", "并发", "调度"}
	for i, a := range ordered {
		for j, b := range ordered {
			got := compareNumbered(a, b)
			if (i < j && got >= 0) || (i > j && got <= 0) || (i == j && got != 0) {
				t.Errorf("%q against %q: %d", a, b, got)
			}
		}
	}
}

func TestListOrdersChapters(t *testing.T) {
	s := testStore(t)
	add := func(title, series, date string) {
		c := input("正文")
		c.Title, c.Series, c.Date = title, series, date
		d := mustCreate(t, s, c)
		if _, err := s.Action(d.ID, "publish", d.Version); err != nil {
			t.Fatal(err)
		}
	}
	// The last chapter is published first and the dates disagree with the numbers.
	add("Python 10｜并发", "Python", "2026-01-01")
	add("Python ２｜类型", "Python", "2026-01-03")
	add("Python 001｜起步", "Python", "2026-01-02")
	add("Go 1｜并发", "Go", "2026-01-04")
	add("单独一篇", "", "2026-01-05")
	titles := func(options ListOptions) string {
		t.Helper()
		options.Status = "published"
		if options.Limit == 0 {
			options.Limit = 10
		}
		result, err := s.List(options)
		if err != nil {
			t.Fatal(err)
		}
		names := []string{}
		for _, d := range result.Documents {
			names = append(names, strings.Split(d.Title, "｜")[0])
		}
		return strings.Join(names, ",")
	}
	for _, c := range []struct {
		options ListOptions
		want    string
	}{
		{ListOptions{Series: "Python"}, "Python ２,Python 001,Python 10"},
		{ListOptions{Series: "Python", Order: "latest"}, "Python ２,Python 001,Python 10"},
		{ListOptions{Series: "Python", Order: "chapter"}, "Python 001,Python ２,Python 10"},
		{ListOptions{Series: "Python", Order: "chapter-desc"}, "Python 10,Python ２,Python 001"},
		{ListOptions{Series: "Python", Order: "chapter", Offset: 1, Limit: 1}, "Python ２"},
		{ListOptions{Order: "chapter"}, "Go 1,Python 001,Python ２,Python 10,单独一篇"},
		{ListOptions{Order: "chapter-desc"}, "Python 10,Python ２,Python 001,Go 1,单独一篇"},
		{ListOptions{Query: "并发", Order: "latest"}, "Go 1,Python 10"},
		{ListOptions{Query: "并发", Order: "chapter-desc"}, "Python 10,Go 1"},
	} {
		if got := titles(c.options); got != c.want {
			t.Errorf("%+v: %s, want %s", c.options, got, c.want)
		}
	}
	result, err := s.List(ListOptions{Status: "published", Series: "Go"})
	if err != nil || !slices.Equal(result.Series, []Facet{{"Python", 3}, {"Go", 1}}) {
		t.Fatalf("series facets: %v %v", result.Series, err)
	}
	if _, err := s.List(ListOptions{Order: "random"}); err == nil {
		t.Fatal("an unknown order must be refused")
	}
}
