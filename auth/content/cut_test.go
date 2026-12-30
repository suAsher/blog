package content

import (
	"strings"
	"testing"
)

func TestACutFollowsTheArticle(t *testing.T) {
	source := strings.Repeat("一段说明文字。", 60) + "\n\n## 第一节\n\n```go\n" + strings.Repeat("x := 1\n", 12) + "```\n\n| 列 | 值 |\n|---|---|\n| a | 1 |\n\n![图](/api/assets/x.png)\n\n## 第二节\n\n短。\n"
	got := cut(source)
	if want := "tttt.cccbfffff.t"; got != want {
		t.Errorf("%q, not %q", got, want)
	}
	if longer := cut(source + strings.Repeat("还有一段很长的文字。\n\n", 40)); len(longer) <= len(got) {
		t.Error("a longer article has a longer cut")
	}
	if cut("") != "" || cut("```\nnever closed") != "" {
		t.Error("nothing to draw")
	}
}
