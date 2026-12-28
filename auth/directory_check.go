package main

import (
	"net/http"
	"strings"

	"asher.space/auth/catalog"
)

type orderChange struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Before string `json:"before"`
	After  string `json:"after"`
}

// check tells an editor what readers would stumble over, and what publishing
// the guides as they are being edited would change.
func (d *directoryAPI) check(w http.ResponseWriter) {
	public, err := d.store.BuildPublicIndex()
	if err != nil {
		respondCode(w, http.StatusServiceUnavailable, "", "目录暂时无法检查，请稍后重试。")
		return
	}
	docs := make([]catalog.Doc, 0, len(public.Documents))
	set := map[string]bool{}
	for _, doc := range public.Documents {
		set[doc.ID] = true
		docs = append(docs, catalog.Doc{ID: doc.ID, Title: doc.Title, Tags: doc.Tags, Source: doc.Structure})
	}
	now := catalog.Build(docs)
	problems := append([]catalog.Problem{}, now.Problems...)
	// An anchor that no longer exists drops the reader at the top of the article.
	anchors := map[string]map[string]bool{}
	for _, chapter := range now.Chapters {
		for _, section := range chapter.Sections {
			for _, jump := range section.Jumps {
				if anchors[jump.ID] == nil {
					anchors[jump.ID] = map[string]bool{}
					if article, err := d.store.PublicArticle(jump.ID, set); err == nil {
						for _, id := range catalog.Anchors(article.HTML) {
							anchors[jump.ID][id] = true
						}
					}
				}
				if !anchors[jump.ID][catalog.AnchorName(jump.Fragment)] {
					problems = append(problems, catalog.Problem{Kind: "速查落点失效", Text: section.Key + " 的「" + jump.Title + "」找不到对应的小节，点进去会停在文章开头。", ID: jump.ID})
				}
			}
		}
	}
	// Members read more than visitors do, and may have an index of their own.
	everything, err := d.store.BuildPublishedIndex()
	if err != nil {
		respondCode(w, http.StatusServiceUnavailable, "", "目录暂时无法检查，请稍后重试。")
		return
	}
	docs = docs[:0]
	for _, doc := range everything.Documents {
		docs = append(docs, catalog.Doc{ID: doc.ID, Title: doc.Title, Tags: doc.Tags, Source: doc.Structure})
	}
	visitors, now := now, catalog.Build(docs)
	seen := map[string]bool{}
	for _, p := range problems {
		seen[p.Kind+p.ID] = true
	}
	for _, p := range now.Problems {
		if !seen[p.Kind+p.ID] {
			problems = append(problems, catalog.Problem{Kind: p.Kind + "（登录后）", Text: p.Text, ID: p.ID})
		}
	}
	edited, err := d.store.EditedStructure()
	if err != nil {
		respondCode(w, http.StatusServiceUnavailable, "", "目录暂时无法检查，请稍后重试。")
		return
	}
	names := []string{}
	changes := []orderChange{}
	total := 0
	if len(edited) > 0 {
		next := append([]catalog.Doc{}, docs...)
		for i := range next {
			if working, ok := edited[next[i].ID]; ok {
				next[i].Title, next[i].Source = working.Title, working.Source
				names = append(names, working.Title)
			}
		}
		later := catalog.Build(next)
		known := map[string]bool{}
		for _, p := range problems {
			known[strings.TrimSuffix(p.Kind, "（登录后）")+p.Text] = true
		}
		for _, p := range later.Problems {
			if !known[p.Kind+p.Text] {
				problems = append(problems, catalog.Problem{Kind: "发布草稿后会出现：" + p.Kind, Text: p.Text, ID: p.ID})
			}
		}
		for _, doc := range docs {
			before, after := now.Describe(doc.ID), later.Describe(doc.ID)
			if before == after {
				continue
			}
			if total++; len(changes) < 40 {
				changes = append(changes, orderChange{doc.ID, doc.Title, before, after})
			}
		}
	}
	rows := []any{}
	if d.usage != nil {
		for _, row := range d.usage.Rows() {
			rows = append(rows, row)
		}
	}
	list := []map[string]string{}
	for _, p := range problems {
		list = append(list, map[string]string{"kind": p.Kind, "text": p.Text, "id": p.ID})
	}
	respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"counts": visitors.Counts(), "revision": now.Revision, "problems": list,
		"edited": strings.Join(names, "、"), "changes": changes, "changed": total, "usage": rows}})
}
