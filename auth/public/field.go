package public

import (
	"fmt"
	"html/template"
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
	Part                                        string // of the machine it measures
	Figure                                      *content.FieldFigure
}

// A title names its series before "｜"; a card sets the two apart.
func (c fieldCard) Series() string {
	if series, _, ok := strings.Cut(c.Title, "｜"); ok {
		return series
	}
	return ""
}

func (c fieldCard) Heading() template.HTML {
	return headline(strings.TrimPrefix(c.Title, c.Series()+"｜"))
}

func (c fieldCard) Short() string { return c.ID[:8] }
func (c fieldCard) Proof() string { return strings.Join(c.Evidence, "、") }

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
	Several    bool // some card has more than one, so the numbers add up to more than the cards
}

type fieldPage struct {
	Total, Found int
	Filters      []fieldFilter
	Chosen       []fieldChoice
	Recent       bool
	ByPick       string // the same choice in the other order
	ByDate       string
	Machines     []fieldMachine
	Kinds        []fieldKind
	Both         bool // the two machines there is a drawing of
	Only         bool // and no other
	ByPart       bool
	Bars, Calc   bool // whether any card has them, so that the note explains only what is there
	Groups       []fieldGroup
}

type fieldChoice struct{ Name, Without string }

type fieldMachine struct {
	Name, URL string
	Count     int
	Current   bool
}

// fieldKind leads to one kind of record, as the three ways into this page.
type fieldKind struct {
	Name, About, URL string
	Count            int
	Current          bool
}

var fieldAbout = map[string]string{"实测记录": "这组数字怎么测，能不能比", "故障复盘": "为什么会这样，怎样排除", "工程手记": "为什么这样选，什么时候改判"}

type fieldGroup struct {
	Key, Name string
	Cards     []fieldCard
}

const (
	fieldShown    = 8 // options of one filter before 展开其余
	fieldMachines = 6 // links to one machine; the rest are among the filters
)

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
	if len(records) == 0 {
		return nil
	}
	figures, cards := h.store.FieldFigures(), []fieldCard{}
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
		// The author may have changed the card since; then it is its sentence again.
		if figure, ok := figures[d.ID]; ok && figure.Check(d.Title, r.Shown) == nil {
			card.Figure, card.Part = &figure, figure.Part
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

// without is the address of this page after one choice, or a whole filter, is taken back.
func without(q url.Values, key, value string) url.Values {
	rest := url.Values{}
	for _, k := range []string{"kind", "project", "component", "evidence", "status", "sort"} {
		for _, v := range chosen(q, k) {
			if k != key || value != "" && v != value {
				rest.Add(k, v)
			}
		}
	}
	return rest
}

func fieldView(q url.Values) string {
	if len(q) == 0 {
		return fieldPath
	}
	return fieldPath + "?" + q.Encode()
}

// machines are the links to one project each. They keep every other choice,
// and count what they lead to.
func machines(q url.Values, projects, here map[string]int) []fieldMachine {
	names, all := []string{}, 0
	for name := range projects {
		if all += here[name]; name != "" {
			names = append(names, name)
		}
	}
	if len(names) == 0 {
		return nil
	}
	slices.Sort(names)
	if len(names) > fieldMachines {
		slices.SortStableFunc(names, func(a, b string) int { return projects[b] - projects[a] })
		names = names[:fieldMachines]
		slices.Sort(names)
	}
	want, to := chosen(q, "project"), without(q, "project", "")
	links := []fieldMachine{{"", fieldView(to), all, len(want) == 0}}
	for _, name := range names {
		to.Set("project", name)
		links = append(links, fieldMachine{name, fieldView(to), here[name], len(want) == 1 && want[0] == name})
	}
	return links
}

// groups sorts the cards under what they measure. Where no card says so yet,
// the kind of the record takes its place.
func groups(all, matched []fieldCard) (list []fieldGroup, byPart bool) {
	names := content.FieldKinds
	of := func(c fieldCard) string { return c.Kinds[0] }
	if slices.ContainsFunc(all, func(c fieldCard) bool { return c.Part != "" }) {
		names, byPart = append(slices.Clone(content.FieldParts), ""), true
		of = func(c fieldCard) string { return c.Part }
	}
	for i, name := range names {
		group := fieldGroup{Key: fmt.Sprintf("p%d", i+1), Name: name}
		if name == "" {
			group.Name = "其他"
		}
		for _, c := range matched {
			if of(c) == name {
				group.Cards = append(group.Cards, c)
			}
		}
		if len(group.Cards) > 0 {
			list = append(list, group)
		}
	}
	return list, byPart
}

func (h *Handler) field(w http.ResponseWriter, r *http.Request) {
	index, err := h.index()
	if err != nil {
		h.unavailable(w)
		return
	}
	cards := index.field
	if len(cards) == 0 {
		if len(index.measured) > 0 {
			// They are there, for whoever signs in; the articles stand in their chapter.
			to := catalogPath
			if at := index.directory.Place(index.measured[0].ID); at != nil {
				to += at.Chapter.Key + "/"
			}
			http.Redirect(w, r, to, http.StatusFound)
			return
		}
		h.notFound(w, index.about)
		return
	}
	q := r.URL.Query()
	view := &fieldPage{Total: len(cards), Recent: q.Get("sort") == "recent"}
	want := map[string][]string{}
	for _, f := range fieldKeys {
		want[f.key] = chosen(q, f.key)
	}
	// Within one filter any choice will do; every filter must agree.
	fits := func(c fieldCard, except string) bool {
		for _, f := range fieldKeys {
			if f.key != except && len(want[f.key]) > 0 && !slices.ContainsFunc(f.of(c), func(v string) bool { return slices.Contains(want[f.key], v) }) {
				return false
			}
		}
		return true
	}
	pick, date := without(q, "", ""), without(q, "", "")
	pick.Del("sort")
	date.Set("sort", "recent")
	view.ByPick, view.ByDate = fieldView(pick), fieldView(date)
	projects, here := map[string]int{}, map[string]int{}
	for _, c := range cards {
		projects[c.Project]++
		if c.Figure != nil {
			view.Bars = view.Bars || len(c.Figure.Charts) > 0
			view.Calc = view.Calc || len(c.Figure.Calc) > 0
		}
		if fits(c, "project") {
			here[c.Project]++
		}
	}
	view.Both = projects["B300"] > 0 && projects["GB300"] > 0
	view.Only = view.Both && len(projects) == 2
	view.Machines = machines(q, projects, here)
	// The strip already shows a single machine as chosen.
	inStrip := slices.ContainsFunc(view.Machines[min(1, len(view.Machines)):], func(m fieldMachine) bool { return m.Current })
	for _, f := range fieldKeys {
		// The commonest stand first whatever is chosen; the number beside each is
		// what it would show now.
		filter, counts, left := fieldFilter{Key: f.key, Title: f.title}, map[string]int{}, map[string]int{}
		for _, c := range cards {
			filter.Several = filter.Several || len(f.of(c)) > 1
			for _, v := range f.of(c) {
				counts[v]++
				if fits(c, f.key) {
					left[v]++
				}
			}
		}
		for name := range counts {
			filter.Options = append(filter.Options, fieldOption{name, left[name], slices.Contains(want[f.key], name)})
		}
		sort.Slice(filter.Options, func(i, j int) bool {
			a, b := filter.Options[i], filter.Options[j]
			return counts[a.Name] > counts[b.Name] || counts[a.Name] == counts[b.Name] && a.Name < b.Name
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
		if f.key == "kind" {
			for _, name := range content.FieldKinds {
				if counts[name] > 0 {
					to, on := without(q, "kind", ""), len(want["kind"]) == 1 && want["kind"][0] == name
					if !on {
						to.Set("kind", name)
					}
					view.Kinds = append(view.Kinds, fieldKind{name, fieldAbout[name], fieldView(to), left[name], on})
				}
			}
		}
		if len(filter.Options) > 0 {
			view.Filters = append(view.Filters, filter)
		}
		if f.key == "project" && inStrip {
			continue
		}
		for _, name := range want[f.key] {
			view.Chosen = append(view.Chosen, fieldChoice{name, fieldView(without(q, f.key, name))})
		}
	}
	matched := []fieldCard{}
	for _, c := range cards {
		if fits(c, "") {
			matched = append(matched, c)
		}
	}
	sort.SliceStable(matched, func(i, j int) bool {
		a, b := matched[i], matched[j]
		if !view.Recent && a.Pick != b.Pick {
			return a.Pick
		}
		return a.Date > b.Date // an unknown date is empty and therefore last
	})
	view.Found = len(matched)
	view.Groups, view.ByPart = groups(cards, matched)
	// A changed filter asks again in the background; that is no new visit.
	if r.Header.Get("Sec-Fetch-Dest") != "empty" {
		h.count(r, "打开工程现场")
	}
	if view.Found < view.Total || len(view.Chosen) > 0 {
		w.Header().Set("X-Robots-Tag", "noindex, follow")
	}
	h.render(w, http.StatusOK, "field", page{Site: h.site, Title: "工程现场 · " + h.site.Title, Canonical: fieldPath, Type: "website",
		Description: "实测记录、故障复盘和工程手记，每条写明条件、代价和没有测到的部分。", About: index.about, Field: view, Section: "field"})
}

func fieldAddress(id, anchor string) string { return "/blog/" + id + "/" + strings.TrimSpace(anchor) }
