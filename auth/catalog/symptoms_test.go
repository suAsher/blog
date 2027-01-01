package catalog

import (
	"strings"
	"testing"
)

func TestMarksBetweenWordsAreSpaces(t *testing.T) {
	for asked, want := range map[string]string{
		"线程，队列": "线程 队列", "线程、队列": "线程 队列", "线程 队列": "线程 队列", "（显存）不够？": "显存 不够",
		"json.dumps": "json.dumps", "c++": "c++", "a/b": "a/b", "--report_gbits": "--report_gbits", "1,024 字节": "1,024 字节", "a != b": "a != b", "？": "?",
	} {
		if got := plainly(fold(asked)); got != want {
			t.Errorf("%q became %q", asked, got)
		}
	}
}

// with adds articles to the first section of the sample's first guide.
func with(more ...Doc) []Doc {
	docs := sample()
	for i := range docs {
		if !strings.HasPrefix(docs[i].Title, "技术目录 ") {
			continue
		}
		for _, d := range more {
			at := strings.Index(docs[i].Source, "\n- [")
			docs[i].Source = docs[i].Source[:at] + "\n- [" + d.Title + "](/articles/" + d.ID + "/)" + docs[i].Source[at:]
		}
		break
	}
	return append(docs, more...)
}

func TestSearchOffersTheSameWordsApart(t *testing.T) {
	c := Build(with(
		Doc{ID: strings.Repeat("a", 32), Title: "线程都退出了，队列里还剩什么", Tags: []string{"Python", "并发"}},
		Doc{ID: strings.Repeat("b", 32), Title: "另一篇", Description: "写作时没有提到这个词"},
		Doc{ID: strings.Repeat("c", 32), Title: "查 MPS 却翻到别处，怎样验收搜索", Tags: []string{"复盘"}},
		Doc{ID: strings.Repeat("d", 32), Title: "一张卡给两个人用，MPS 怎样算账", Tags: []string{"GPU"}},
	))
	if r := c.Search("线程，队列"); len(r.Articles) != 1 || r.Try != "" {
		t.Errorf("with a comma: %d", len(r.Articles))
	}
	if r := c.Search("线程队列"); r.Total() != 0 || r.Try != "线程 队列" {
		t.Errorf("written together: %d, offers %q", r.Total(), r.Try)
	}
	// Two words that only meet in a summary are no suggestion.
	if r := c.Search("没有这个词"); r.Total() != 0 || r.Try != "" {
		t.Errorf("offers %q", r.Try)
	}
	if r := c.Search("MPS"); len(r.Articles) != 2 || r.Articles[0].Article.Tags[0] != "GPU" {
		t.Error("an article about it comes before a case in which it came up")
	}
}

func TestProblemsAreFoundInTheirOwnWords(t *testing.T) {
	var docs []Doc
	for _, s := range Symptoms {
		for _, id := range s.Articles {
			docs = append(docs, Doc{ID: id, Title: "问题 " + id[:6]})
		}
	}
	c := Build(with(docs...))
	for _, s := range Symptoms {
		for _, asked := range []string{s.Name, strings.ReplaceAll(s.Name, "，", " ")} {
			r := c.Search(asked)
			if r.Symptom != s.Name || len(r.Symptoms) != len(s.Articles) {
				t.Errorf("%s: %q with %d articles", asked, r.Symptom, len(r.Symptoms))
			}
		}
	}
	if r := c.Search("告警没响"); len(r.Symptoms) != 3 {
		t.Error("half of a problem is enough when it says it")
	}
	if r := c.Search("变慢"); r.Symptom != "" {
		t.Error("two letters are not a problem")
	}
}
