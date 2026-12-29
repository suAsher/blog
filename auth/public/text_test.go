package public

import (
	"regexp"
	"testing"
)

func TestHeadlineKeepsEveryLetter(t *testing.T) {
	tags := regexp.MustCompile(`<[^>]*>`)
	for title, want := range map[string]string{
		"GB300 实测 04｜800 Gb/s 的端口，单 QP 写到 445.14 Gb/s 怎么验收？": `<span class="kick">GB300 实测 04</span><span class="vh">｜</span><span class="ph"><span class="nb">800 Gb/s</span> 的端口，</span><span class="ph">单 QP 写到 <span class="nb">445.14 Gb/s</span> 怎么验收？</span>`,
		"｜只有后半":      `<span class="ph">｜只有后半</span>`,
		"5 Wide <b>": `<span class="ph">5 Wide &lt;b&gt;</span>`,
	} {
		got := string(headline(title))
		if got != want {
			t.Errorf("%s\n got %s\nwant %s", title, got, want)
		}
		if plain := tags.ReplaceAllString(got, ""); title != "5 Wide <b>" && plain != title {
			t.Errorf("%q became %q", title, plain)
		}
	}
}
