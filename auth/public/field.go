package public

import (
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strings"

	"asher.space/auth/content"
)

const fieldPath = "/blog/field/"

type fieldCard struct {
	content.FieldFacts
	ID, Title, Description, Chapter, ChapterURL string
	RelatedTitle                                string
}

type fieldOption struct {
	Name    string
	Count   int
	Checked bool
}

type fieldFilter struct {
	Key, Title string
	Options    []fieldOption
	More       []fieldOption // the rarer ones, behind a second step
	Total      int
}

type fieldPage struct {
	Total, Found int
	Filters      []fieldFilter
	Chosen       []fieldChoice
	Picks, Cards []fieldCard
	Recent       bool
	Intents      []fieldIntent
}

const fieldShown = 8 // options of one filter before 展开全部

type fieldChoice struct{ Name, Without string }
type fieldIntent struct {
	Name, About string
	Count       int
}

var fieldKeys = []struct {
	key, title string
	of         func(fieldCard) []string
}{
	{"kind", "内容类型", func(c fieldCard) []string { return c.Kinds }},
	{"project", "项目 / 硬件", func(c fieldCard) []string { return one(c.Project) }},
	{"component", "组件", func(c fieldCard) []string { return c.Components }},
	{"evidence", "证据类型", func(c fieldCard) []string { return c.Evidence }},
	{"status", "结论状态", func(c fieldCard) []string { return one(c.Status) }},
}

func one(value string) []string {
	if value == "" {
		return nil
	}
	return []string{value}
}

// fieldCards joins the approved records with the articles this site may show.
func (h *Handler) fieldCards(index library) []fieldCard {
	records, err := h.store.ShownField()
	if err != nil {
		return nil
	}
	known := make(map[string]*content.PublicSummary, len(index.Documents))
	for i := range index.Documents {
		known[index.Documents[i].ID] = &index.Documents[i]
	}
	cards := []fieldCard{}
	for _, r := range records {
		d := known[r.ID]
		if d == nil || r.Shown == nil {
			continue
		}
		card := fieldCard{FieldFacts: *r.Shown, ID: d.ID, Title: d.Title, Description: d.Description}
		if p := index.directory.Place(d.ID); p != nil {
			card.Chapter, card.ChapterURL = p.Section.Key+" "+p.Section.Title, catalogPath+p.Chapter.Key+"/#"+p.Section.Key
		}
		if other := known[card.Related]; other != nil {
			card.RelatedTitle = other.Title
		} else {
			card.Related = ""
		}
		cards = append(cards, card)
	}
	return cards
}

func chosen(q url.Values, key string) []string {
	out := []string{}
	for _, v := range q[key] {
		if v != "" && len(v) < 200 && !slices.Contains(out, v) && len(out) < 20 {
			out = append(out, v)
		}
	}
	return out
}

func (h *Handler) field(w http.ResponseWriter, r *http.Request) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	cards := index.field
	if len(cards) == 0 {
		h.notFound(w, index.about)
		return
	}
	q := r.URL.Query()
	view := &fieldPage{Total: len(cards), Recent: q.Get("sort") == "recent"}
	about := map[string]string{"实测记录": "这组数字怎么测，能不能比", "故障复盘": "为什么会这样，怎样排除", "工程手记": "为什么这样选，什么时候改判"}
	for _, name := range content.FieldKinds {
		n := 0
		for _, c := range cards {
			if slices.Contains(c.Kinds, name) {
				n++
			}
		}
		if n > 0 {
			view.Intents = append(view.Intents, fieldIntent{name, about[name], n})
		}
	}
	matched := cards
	for _, f := range fieldKeys {
		want := chosen(q, f.key)
		counts := map[string]int{}
		for _, c := range cards {
			for _, v := range f.of(c) {
				counts[v]++
			}
		}
		filter := fieldFilter{Key: f.key, Title: f.title}
		for name, n := range counts {
			filter.Options = append(filter.Options, fieldOption{name, n, slices.Contains(want, name)})
		}
		sort.Slice(filter.Options, func(i, j int) bool {
			a, b := filter.Options[i], filter.Options[j]
			return a.Count > b.Count || a.Count == b.Count && a.Name < b.Name
		})
		// A long filter opens with its commonest values and with whatever is chosen.
		if filter.Total = len(filter.Options); filter.Total > fieldShown+2 {
			all := filter.Options
			filter.Options = nil
			for i, o := range all {
				if i < fieldShown || o.Checked {
					filter.Options = append(filter.Options, o)
				} else {
					filter.More = append(filter.More, o)
				}
			}
		}
		if len(filter.Options) > 0 {
			view.Filters = append(view.Filters, filter)
		}
		if len(want) == 0 {
			continue
		}
		// Within one dimension any choice will do; every dimension must agree.
		kept := []fieldCard{}
		for _, c := range matched {
			if slices.ContainsFunc(f.of(c), func(v string) bool { return slices.Contains(want, v) }) {
				kept = append(kept, c)
			}
		}
		matched = kept
		for _, name := range want {
			rest := url.Values{}
			for k, values := range q {
				for _, v := range values {
					if k != f.key || v != name {
						rest.Add(k, v)
					}
				}
			}
			view.Chosen = append(view.Chosen, fieldChoice{name, fieldPath + "?" + rest.Encode()})
		}
	}
	matched = slices.Clone(matched)
	sort.SliceStable(matched, func(i, j int) bool {
		a, b := matched[i], matched[j]
		if !view.Recent && a.Pick != b.Pick {
			return a.Pick
		}
		return a.Date > b.Date // an unknown date is empty and therefore last
	})
	view.Found, view.Cards = len(matched), matched
	allowFetch(w)
	// A changed filter asks again in the background; that is no new visit.
	if r.Header.Get("Sec-Fetch-Dest") != "empty" {
		h.count(r, "打开工程现场")
	}
	if len(view.Chosen) > 0 {
		w.Header().Set("X-Robots-Tag", "noindex, follow")
	}
	h.render(w, http.StatusOK, "field", page{Site: h.site, Title: "工程现场 · " + h.site.Title, Canonical: fieldPath, Type: "website",
		Description: "实测记录、故障复盘和工程手记，每条写明条件、代价和没有测到的部分。", About: index.about, Field: view, Section: "field"})
}

func fieldAddress(id, anchor string) string { return "/blog/" + id + "/" + strings.TrimSpace(anchor) }
