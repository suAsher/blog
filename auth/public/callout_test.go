package public

import "testing"

func TestCalloutsAreNamed(t *testing.T) {
	for body, want := range map[string]string{
		"<blockquote>\n<p>[!NOTE]\n测试说明</p>\n</blockquote>":       "<blockquote class=\"callout is-note\"><p class=\"callout-t\">笔记</p>\n<p>测试说明</p>\n</blockquote>",
		"<blockquote>\n<p>[!WARNING] 先备份\n再动手</p>\n</blockquote>": "<blockquote class=\"callout is-warning\"><p class=\"callout-t\">先备份</p>\n<p>再动手</p>\n</blockquote>",
		"<blockquote>\n<p>[!TIP]</p>\n<p>另起一段</p>\n</blockquote>": "<blockquote class=\"callout is-tip\"><p class=\"callout-t\">提示</p>\n<p>另起一段</p>\n</blockquote>",
		"<blockquote>\n<p>[!x] 不是标记</p>\n</blockquote>":           "<blockquote>\n<p>[!x] 不是标记</p>\n</blockquote>",
		"<p>[!NOTE] 不在引用里</p>":                                    "<p>[!NOTE] 不在引用里</p>",
	} {
		if got := callouts(body); got != want {
			t.Errorf("%s\nbecame %s", body, got)
		}
	}
}
