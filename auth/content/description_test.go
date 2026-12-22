package content

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAutomaticDescriptionIsVisibleProse(t *testing.T) {
	id := strings.Repeat("a", 32)
	anchor := "#passage-" + strings.Repeat("b", 20) + "-1"
	for name, c := range map[string]struct{ source, want string }{
		"syntax":     {"## 背景\n\n**吞吐** 与 `TTFT`，见 [文档](https://example.test/x)。\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- [x] 固定输入\n", "吞吐 与 TTFT，见 文档。 固定输入"},
		"alias":      {"见 [[绝密立项|内部资料]] 和 [[公开标题]]。", "见 内部资料 和 公开标题。"},
		"passage":    {"见 [[" + id + anchor + "|私密原句]]。", "见 引用段落。"},
		"formula":    {"$$\nT = a + b\n$$\n\n结论在后。", "结论在后。"},
		"callout":    {"> [!WARNING]\n> 先停流量", "先停流量"},
		"html":       {"<div>隐藏</div>\n\n正文 <kbd>K</kbd> ![图](x.png)", "正文 K"},
		"headings":   {"## 只有标题\n", "只有标题"},
		"code":       {"```go\nfmt.Println(1)\n```\n", "fmt.Println(1)"},
		"image only": {"![图](x.png)", ""},
		"empty":      {"", ""},
	} {
		if got := automaticDescription(c.source); got != c.want {
			t.Errorf("%s: got %q, want %q", name, got, c.want)
		}
	}
	long := automaticDescription(strings.Repeat("长文内容 ", 40000))
	if n := len([]rune(long)); n > maxDescriptionRunes || n < maxDescriptionRunes-1 || strings.TrimSpace(long) != long {
		t.Fatalf("summary bound: %d", n)
	}
}

func TestStoredLegacyDescriptionIsRepairedOnlyForDisplay(t *testing.T) {
	s := testStore(t)
	c := input("## 标题\n\n见 [[绝密立项|内部资料]]。")
	c.Description, c.Visibility = compactPrefix(c.Source), "public"
	d := mustCreate(t, s, c)
	d, err := s.Action(d.ID, "publish", d.Version)
	if err != nil {
		t.Fatal(err)
	}
	const want = "见 内部资料。"
	published, err := s.Get(d.ID, "published")
	if err != nil || published.Description != want {
		t.Fatalf("reader: %q %v", published.Description, err)
	}
	list, err := s.List(ListOptions{Limit: 10})
	if err != nil || len(list.Documents) != 1 || list.Documents[0].Description != want {
		t.Fatalf("list: %+v %v", list.Documents, err)
	}
	index, err := s.BuildPublicIndex()
	if err != nil || index.Documents[0].Description != want {
		t.Fatalf("public: %+v %v", index.Documents, err)
	}
	// Folder sync compares working bytes at one version; reading cannot alter them.
	working, err := s.Get(d.ID, "")
	if err != nil || working.Description != c.Description || working.Version != d.Version || working.HasUnpublishedChanges {
		t.Fatalf("working copy changed: %+v %v", working.Summary, err)
	}
}

func TestUntouchedDescriptionFollowsText(t *testing.T) {
	for name, legacy := range map[string]bool{"automatic": false, "legacy": true} {
		t.Run(name, func(t *testing.T) {
			s := testStore(t)
			c := input("## 旧\n\n提到 [[绝密立项|别名]]")
			c.Description = ""
			if legacy {
				c.Description = compactPrefix(c.Source)
			}
			d := mustCreate(t, s, c)
			c.Description, c.Source = d.Description, "新正文"
			d, err := s.Update(d.ID, c, d.Version)
			if err != nil || d.Description != "新正文" {
				t.Fatalf("stale summary: %q %v", d.Description, err)
			}
			c.Description = "手写摘要"
			if d, err = s.Update(d.ID, c, d.Version); err != nil {
				t.Fatal(err)
			}
			c.Source = "再次修改"
			if d, err = s.Update(d.ID, c, d.Version); err != nil || d.Description != "手写摘要" {
				t.Fatalf("handwritten summary replaced: %q %v", d.Description, err)
			}
		})
	}
}

func TestPublicDescriptionNeverRevealsLinkTargets(t *testing.T) {
	passage := strings.Repeat("a", 32) + "#passage-" + strings.Repeat("b", 20) + "-1"
	cut := strings.Repeat("字", 130) + " [[绝密立项丙丁|别"
	for description, want := range map[string]string{
		"旧摘要 [[绝密立项|别名]]":          "旧摘要 别名",
		"[[" + passage + "|私密原句]]": "引用段落",
		cut:                        strings.Repeat("字", 130),
		"数组 a[[1 不处理":              "数组 a[[1 不处理",
	} {
		if got := publicDescription(Content{Description: description, Source: "已改写的正文"}); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestLegacyDescriptionStillImportsAsDuplicate(t *testing.T) {
	stored := input("## 标题\n\n正文")
	stored.Description = compactPrefix(stored.Source)
	imported := stored
	imported.Description = automaticDescription(stored.Source)
	if !sameImportedContent(imported, stored, false) {
		t.Fatal("unchanged file must remain a duplicate")
	}
	stored.Description = "手写摘要"
	if sameImportedContent(imported, stored, false) {
		t.Fatal("a handwritten summary is a real difference")
	}
}

func TestDraftsDoNotExhaustPassageSearch(t *testing.T) {
	s := testStore(t)
	draft := mustCreate(t, s, input("草稿 needle"))
	published := publishPassage(t, s, "已发布 needle")
	directory := filepath.Join(s.root, "documents")
	move := func(from, to string, keep bool) {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(directory, from+".json"))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(directory, to+".json"), bytes.ReplaceAll(data, []byte(from), []byte(to)), 0600); err != nil {
			t.Fatal(err)
		}
		if !keep {
			if err := os.Remove(filepath.Join(directory, from+".json")); err != nil {
				t.Fatal(err)
			}
		}
	}
	for i := 0; i <= maxPassageDocuments; i++ {
		move(draft.ID, fmt.Sprintf("%032x", i+1), true)
	}
	// Scanning is ordered by ID, so the published document comes last.
	last := strings.Repeat("f", 32)
	move(published.ID, last, false)
	result, err := s.SearchPassages(PassageOptions{Query: "needle"})
	if err != nil || result.Truncated || result.Total != 1 || result.Passages[0].DocumentID != last {
		t.Fatalf("published passage hidden behind drafts: total=%d truncated=%v %v", result.Total, result.Truncated, err)
	}
	tagged, err := s.SearchPassages(PassageOptions{Query: "needle", Tag: "没有这个标签"})
	if err != nil || tagged.Truncated || tagged.Total != 0 {
		t.Fatalf("other tags consumed the budget: %+v %v", tagged, err)
	}
}
