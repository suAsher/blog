package public

import (
	"regexp"
	"strings"
	"testing"

	"asher.space/auth/content"
)

const sample = `<p id="p-1">开头。</p>
<span class="passage-anchor" id="passage-1"></span><h2 id="a">第一节 &amp; 其他</h2>
<p>文字 <code>x</code></p>
<div class="code-container"><pre><code class="language-go">a
b
</code></pre></div>
<h3 id="b">细节</h3><hr>
<table><thead><tr><th>甲</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>
<h2 id="c">第二节</h2><p><img src="/blog/assets/x.png" alt=""></p>
<pre><code class="language-mermaid">flowchart LR</code></pre>`

func TestSectionFollowsTheText(t *testing.T) {
	kinds := ""
	for _, b := range measure(sample) {
		kinds += b.kind + " "
	}
	if kinds != "text heading text code gap gap table heading figure figure " {
		t.Errorf("blocks: %s", kinds)
	}
	headings := []content.Heading{{Depth: 2, Slug: "a", Text: `第一节 & "其他"`}, {Depth: 3, Slug: "b", Text: "细节"}, {Depth: 2, Slug: "c", Text: "第二节"}}
	got := sectionOf(sample, headings)
	drawing := string(got.Drawing)
	if got.Code != 1 || got.Tables != 1 || got.Images != 2 {
		t.Errorf("counted %d, %d, %d", got.Code, got.Tables, got.Images)
	}
	if strings.Count(drawing, `class="s-a"`) != 2 || !strings.Contains(drawing, `href="#a"`) || !strings.Contains(drawing, `第一节 &amp; &#34;其他&#34;`) || strings.Contains(drawing, "style=") {
		t.Errorf("links: %s", drawing)
	}
	// The last part ends where the drawing does.
	last := regexp.MustCompile(`<rect x="([\d.]+)" y="0" width="([\d.]+)"`).FindAllStringSubmatch(drawing, -1)
	if len(last) != 2 || last[1][1] == "0" {
		t.Errorf("parts: %v", last)
	}
	// Contents that do not belong to the text give no drawing at all.
	for _, wrong := range [][]content.Heading{nil, headings[:1], append(headings, content.Heading{Depth: 2})} {
		if sectionOf(sample, wrong).Drawing != "" {
			t.Errorf("drew %d headings", len(wrong))
		}
	}
	for _, broken := range []string{"", "只有字", "<p", "<h2>x", "</p></p>"} {
		sectionOf(broken, headings)
	}
}

func TestDressingKeepsEveryLetter(t *testing.T) {
	tags := regexp.MustCompile(`<[^>]*>`)
	body := `<p>写到 445.14 Gb/s，等 30 分钟，5 Wide，<a href="/x">64 卡</a> &#39;8 GiB&#39;</p><p><code>8 GiB</code></p><div class="code-container"><div class="code-bar"><span class="code-language">TEXT</span></div><pre><code class="language-text">8 GiB</code></pre></div>`
	got := units(body)
	if tags.ReplaceAllString(got, "") != tags.ReplaceAllString(body, "") {
		t.Errorf("letters changed: %s", got)
	}
	for _, want := range []string{`<span class="nb">445.14 Gb/s</span>`, `<span class="nb">30 分钟</span>`, `<a href="/x"><span class="nb">64 卡</span></a>`, `&#39;<span class="nb">8 GiB</span>&#39;`, `5 Wide`, `<code>8 GiB</code>`} {
		if !strings.Contains(got, want) {
			t.Errorf("misses %s in %s", want, got)
		}
	}
	if strings.Count(got, `class="nb"`) != 4 {
		t.Errorf("code was touched: %s", got)
	}
}

func TestCodeSaysWhatItNeeds(t *testing.T) {
	block := func(language, code string) string {
		return dress(`<pre><code class="language-`+language+`">`+code+`</code></pre>`, func(string) (content.ImageSize, bool) { return content.ImageSize{}, false })
	}
	long := strings.Repeat("一行输出\n", 31)
	for name, c := range map[string]struct {
		html, want string
	}{
		"ordinary": {block("go", "a\nb\nc\n"), `class="code-container"`},
		"short":    {block("bash", "ls\n"), `class="code-container is-short"`},
		"wide":     {block("go", strings.Repeat("x", 87)+"\n\n\n1"), `class="code-container wide"`},
		"chinese":  {block("yaml", strings.Repeat("字", 52)+"\n\n\n1"), `class="code-container wide"`},
		"entity":   {block("go", strings.Repeat("&lt;", 80)+"\n\n\n1"), `class="code-container"`},
		"grid":     {block("text", "┌─┐\n│字│\n└─┘\n"), `class="code-container is-grid"`},
		"output":   {block("text", long), `class="code-container is-long"`},
		"program":  {block("go", long), `class="code-container"`},
	} {
		if got := shape(present(c.html)); !strings.Contains(got, c.want) {
			t.Errorf("%s: want %s in %.120s", name, c.want, got)
		}
	}
}
