package content

import (
	"strings"
	"testing"
)

func rendered(t *testing.T, source string) string {
	t.Helper()
	preview, err := renderMarkdown(source, nil)
	if err != nil {
		t.Fatal(err)
	}
	return preview.HTML
}

func TestFormulasReachThePageAsEscapedSource(t *testing.T) {
	for name, c := range map[string]struct{ source, want string }{
		"bracket block": {"前文\n\\[\nQ=XW_Q,\\qquad K=X W_K\n\\]\n后文", `<span class="math math-display">Q=XW_Q,\qquad K=X W_K</span>`},
		"dollar block":  {"$$\na_1 < b_2\n$$", `<span class="math math-display">a_1 &lt; b_2</span>`},
		"one line":      {"$$x^2$$", `<span class="math math-display">x^2</span>`},
		"paren inline":  {`矩阵 \(W_Q,W_K\) 相乘`, `矩阵 <span class="math">W_Q,W_K</span> 相乘`},
		"dollar inline": {"预算 $M = 2 \\times L$，继续", `预算 <span class="math">M = 2 \times L</span>，继续`},
		"variable":      {"其中 $d$ 是维度", `其中 <span class="math">d</span> 是维度`},
		"quoted":        {"> $$\n> a+b\n> $$", `<span class="math math-display">a+b</span>`},
	} {
		if got := rendered(t, c.source); !strings.Contains(got, c.want) {
			t.Errorf("%s: %s", name, got)
		}
	}
	if got := rendered(t, `\(<img src=x onerror=alert(1)>\)`); strings.Contains(got, "<img") {
		t.Fatalf("formula source was not escaped: %s", got)
	}
}

func TestDollarSignsInTechnicalProseStayText(t *testing.T) {
	for _, source := range []string{
		"从 $5 涨到 $10，约 $1.2/h", "设置 $HOME 和 $PATH", "带 `$` 提示符，再写 `$x=1$`", "US$5-US$6",
		"${A}_${B} 与 $A/$B", "$ make test\n$ ls", "$FOO=1 且 $BAR", "```bash\necho $a_1 $b_2\n```", `\$x_1\$`,
		"$$\n没有结束标记\n\n下一段", "\\[\n没有结束标记\n\n下一段", "$$ 开头但没结束",
	} {
		if got := rendered(t, source); strings.Contains(got, `class="math`) {
			t.Errorf("%q became a formula: %s", source, got)
		}
	}
	if got := rendered(t, "$$\n没有结束标记\n\n**下一段**"); !strings.Contains(got, "<strong>下一段</strong>") {
		t.Fatalf("an unclosed marker swallowed the document: %s", got)
	}
}

func TestInPageAnchorsArePrefixedAndResolved(t *testing.T) {
	got := rendered(t, "- [第一章](#chapter-1)\n- [缺失](#nowhere)\n\n<a id=\"chapter-1\"></a>\n\n## 第一章\n\n<a id=\"x\" onclick=\"alert(1)\"></a><a href=\"javascript:1\">坏链接</a>")
	for _, want := range []string{`href="#anchor-chapter-1"`, `<span id="anchor-chapter-1" class="passage-anchor" aria-hidden="true"></span>`, `href="#nowhere"`} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in %s", want, got)
		}
	}
	for _, bad := range []string{"onclick", "javascript", `id="chapter-1"`, "<a id"} {
		if strings.Contains(got, bad) {
			t.Errorf("unexpected %s in %s", bad, got)
		}
	}
}

func TestFormulasRemainSearchableAndLeaveSummaries(t *testing.T) {
	index := buildPassageIndex("\\[\nM_{KV}=2LH\n\\]\n\n其中 \\(L\\) 是层数")
	if len(index.blocks) != 2 || index.blocks[0].text != "M_{KV}=2LH" || index.blocks[1].text != "其中 L 是层数" {
		t.Fatalf("%+v", index.blocks)
	}
	if got := automaticDescription("\\[\nM=1\n\\]\n\n结论在后。"); got != "结论在后。" {
		t.Fatal(got)
	}
}

func TestSeriesFilterAndReadableExcerpts(t *testing.T) {
	s := testStore(t)
	for i, series := range []string{"整柜实测", "整柜实测", "其他"} {
		c := input("| 指标 | 数值 |\n|---|---:|\n| **吞吐** | `120` token |\n\n第" + string(rune('一'+i)) + "篇")
		c.Series = series
		d := mustCreate(t, s, c)
		if _, err := s.Action(d.ID, "publish", d.Version); err != nil {
			t.Fatal(err)
		}
	}
	result, err := s.List(ListOptions{Series: "整柜实测", Limit: 10})
	if err != nil || result.Total != 2 {
		t.Fatalf("series filter: %d %v", result.Total, err)
	}
	result, err = s.List(ListOptions{Query: "吞吐", Limit: 1})
	if err != nil || strings.ContainsAny(result.Documents[0].Body, "|*`") || !strings.Contains(result.Documents[0].Body, "吞吐 120 token") {
		t.Fatalf("excerpt: %q %v", result.Documents[0].Body, err)
	}
	if got := plainSnippet("a | b", []string{"|"}); got != "a | b" {
		t.Fatal("a literal search must keep its match")
	}
}
