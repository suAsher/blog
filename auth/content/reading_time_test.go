package content

import (
	"os"
	"strings"
	"testing"
)

// The same sample and result are checked in tests/unit/reading-time.test.ts.
func TestReadingMinutesCountsWordsAndLinesNotLetters(t *testing.T) {
	sample, err := os.ReadFile("../../tests/unit/reading-time.sample.md")
	if err != nil {
		t.Fatal(err)
	}
	if got := readingMinutes(string(sample)); got != 10 {
		t.Fatal("shared sample:", got)
	}
	for source, want := range map[string]int{
		"": 1, strings.Repeat("字", 350): 1, strings.Repeat("字", 351): 2, strings.Repeat("word ", 400): 2,
		"```go\n" + strings.Repeat("aVeryLongIdentifierThatIsOneLine := call()\n", 60) + "```":      2,
		"[" + strings.Repeat("字", 340) + "](https://example.com/" + strings.Repeat("a/", 400) + ")": 1,
		"````md\n```\n" + strings.Repeat("x\n", 60) + "````\n" + strings.Repeat("字", 350):           4,
	} {
		if got := readingMinutes(source); got != want {
			t.Errorf("%.30q: got %d, want %d", source, got, want)
		}
	}
}
