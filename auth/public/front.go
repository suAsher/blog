package public

import (
	"fmt"
	"html/template"
	"math"
	"slices"
	"strconv"
	"strings"

	"asher.space/auth/plate"
)

// The front page says who writes here, shows the machine with every chapter at
// its part, lets a reader follow one measured path through it, and leads on to
// measurements, to problems and to what is new.

const (
	freshSize = 6
	rowSize   = 3
	// The description of the site when it has none of its own.
	summary = "GPU 集群怎样跑起来、又慢在哪里：从网口、GPU 到训练和推理，实测都写明条件和没有测到的部分。"
)

// One small table decides what the front page picks. Everything in it is an
// article; one that is not public any more is left out without a word.
var (
	// The measurement in front: throughput of one model over a growing number of
	// trays. The figures are the article's own table, first column to last.
	leadCase  = "14765fdb70a9344e013973c03d6380c3"
	leadSteps = []trayStep{{1, "336.72"}, {2, "624.56"}, {4, "994.86"}, {8, "1611.28"}, {16, "2137.55"}, {18, "2185.85"}}

	rowCases = []string{"3b92a8f35e566fe62cc71a6c5cdcc241", "1c0aa61b88d246ec3e11ef80dc1d0da7", "1227358674e8bc842c26189f6670af89"}

	// Three ways through the drawing, each told by the article that measured it.
	paths = []struct {
		key, name, article string
		figures            []string // shown only while the article says them
	}{
		{"cross", "跨机，卡到卡", "f888cc8394ba17392017f0d916d487d1", []string{"787.79", "787.89"}},
		{"far", "内存到卡，八张一起", "4af57ff14c7cebe4385d97bb1b988f9f", []string{"443.57", "173.15", "55.52", "55.49"}},
		{"local", "同机，卡到卡", "4af57ff14c7cebe4385d97bb1b988f9f", nil},
	}

	// What a reader notices first, from the top of the machine to its bottom.
	problems = []struct {
		name, slice string
		articles    []string
	}{
		{"首字变慢", "infer", []string{"9fb15aeb70be268f7903cdae8815a316", "5e7bd47bc62ae886f67ead02b8617d28", "8ce7744b20d947622fd6bb445ea122d3"}},
		{"任务一直排队", "train", []string{"aef4d140ddb3c2bd94441e070d8c14d8", "800fb24e759fdc8ce8cd84beb4a6d70c", "0543d15f798f3e2c7fff02a4a14d3b95"}},
		{"容器被杀掉", "box", []string{"1edfa84406e6880c9656dc7f31f2bd85", "cf5fc9a4ed2e3a447522f4928c9983ae", "5cb06295eeec8c47dbcfeefadd1aaf0a"}},
		{"带宽只有一半", "port", []string{"6e2ee4578070cb59da1997d7b3989260", "80d93af45cc4b21286c496501063778f", "ceb92dcc4e6a8df291aabb022d19c14c"}},
		{"显存不够用", "gpu", []string{"a3c35d31af40a671c3ab886c82b68067", "cd5ad3dffae426fb775091d40f337842", "908ce30f6fe6e6e2dd3ea190e0a774cb"}},
		{"指标查不到，告警没响", "watch", []string{"08b93eaf218eecf60942cb61e6a6bd87", "87d69813f5f864106190efe285ae85ab", "d152e12b6947cb1b747dc3ec9933ed1e"}},
	}
)

type frontPage struct {
	Draw          plate.Draw
	Tools, Fresh  []plate.Chapter // below the drawing: on purpose, and for want of a place
	Main, Rest    []plate.Chapter // the same directory as a list, for small windows
	Notes         []frontNote
	Paths         []frontPath
	Lead          *frontCase
	Wide, Small   template.HTML // the picture of the lead
	Factor        string
	Row           []frontCase
	Cases         int
	Problems      []frontProblem
	Newest        []listRow
	Alone         template.HTML // the machine by itself, when there is no directory
	HasReading    bool
	StartingTrace string
	Levels        template.HTML // the whole classification
	Explore       *explorePage
}

type frontNote struct{ Key, Head, Note, Has string }

type frontPath struct {
	Key, Name, Address, Source string
	First                      bool
}

type frontCase struct{ fieldCard }

// Series is the part of a title before "｜", Head the rest in phrases.
func (c frontCase) Series() string { return series(c.Title) }
func (c frontCase) Head() template.HTML {
	if _, rest, ok := strings.Cut(c.Title, "｜"); ok {
		return headline(rest)
	}
	return headline(c.Title)
}

func series(title string) string {
	if name, _, ok := strings.Cut(title, "｜"); ok {
		return name
	}
	return ""
}

type frontProblem struct {
	Name     string
	Slice    template.HTML
	Articles []listRow
}

// front gathers the page from what is public now. It is kept with the index,
// so one article is read for its figures twice a minute at most.
func (h *Handler) front(index library) *frontPage {
	view := &frontPage{Cases: len(index.field)}
	known := map[string]listRow{}
	for _, d := range index.Documents {
		known[d.ID] = index.row(d)
		if !index.aside[d.ID] && len(view.Newest) < freshSize {
			view.Newest = append(view.Newest, known[d.ID])
		}
	}
	if index.directory.Empty() {
		view.Alone = plate.Server()
		return view
	}
	view.chapters(index)
	if sheet, err := index.directory.Sheet(site); err == nil {
		view.Levels, view.Explore = template.HTML(sheet), index.explore()
	}
	public, read := publicSet(index), map[string]string{}
	says := func(id string, figures ...string) bool {
		if _, ok := read[id]; !ok {
			article, err := h.store.PublicArticle(id, public)
			if err == nil {
				read[id] = article.HTML
			}
		}
		return !slices.ContainsFunc(figures, func(figure string) bool { return !holds(read[id], figure) })
	}
	for _, p := range paths {
		if a, ok := known[p.article]; ok && says(p.article, p.figures...) {
			view.Paths = append(view.Paths, frontPath{p.key, p.name, "/blog/" + p.article + "/", series(a.Title), len(view.Paths) == 0})
		}
	}
	if len(view.Paths) > 0 {
		view.HasReading, view.StartingTrace = true, view.Paths[0].Key
	}
	view.cases(index, says)
	for _, p := range problems {
		one := frontProblem{Name: p.name, Slice: plate.Slice(p.slice)}
		for _, id := range p.articles {
			if a, ok := known[id]; ok {
				one.Articles = append(one.Articles, a)
			}
		}
		if len(one.Articles) > 0 {
			view.Problems = append(view.Problems, one)
		}
	}
	return view
}

// holds looks for a figure that is not part of a longer one.
func holds(text, figure string) bool {
	digit := func(c byte) bool { return c >= '0' && c <= '9' || c == '.' }
	for from := 0; ; {
		at := strings.Index(text[from:], figure)
		if at < 0 {
			return false
		}
		at += from
		end := at + len(figure)
		if (at == 0 || !digit(text[at-1])) && (end == len(text) || !digit(text[end]) || text[end] == '.' && (end+1 == len(text) || !digit(text[end+1]))) {
			return true
		}
		from = end
	}
}

const noted = 4 // sections named when a reader points at a chapter

func (view *frontPage) chapters(index library) {
	var all []plate.Chapter
	for _, ch := range index.directory.Numbered() {
		entry := plate.Chapter{Key: ch.Key, Title: ch.Title, Href: catalogPath + ch.Key + "/", Texts: ch.Texts}
		all = append(all, entry)
		var names []string
		for _, s := range ch.Sections[:min(len(ch.Sections), noted)] {
			name, _, _ := strings.Cut(s.Title, "（")
			names = append(names, name)
		}
		note := frontNote{Key: ch.Key, Head: fmt.Sprintf("%s，%d 篇", ch.Title, ch.Texts), Note: ch.Note}
		if len(names) > 0 {
			note.Has = "有：" + strings.Join(names, "；")
		}
		if len(ch.Sections) > noted {
			note.Has += fmt.Sprintf("，等 %d 个小节", len(ch.Sections))
		}
		view.Notes = append(view.Notes, note)
	}
	view.Draw = plate.On(all)
	for _, c := range view.Draw.Outside {
		if plate.Tool(c.Title) {
			view.Tools = append(view.Tools, c)
		} else {
			view.Fresh = append(view.Fresh, c)
		}
	}
	for _, title := range plate.Main {
		for _, c := range all {
			if c.Title == title {
				view.Main = append(view.Main, c)
			}
		}
	}
	for _, c := range all {
		if !slices.Contains(view.Main, c) {
			view.Rest = append(view.Rest, c)
		}
	}
}

// cases picks the measurements. When none of the chosen ones is shown, the
// first that name a cost stand in for them.
func (view *frontPage) cases(index library, says func(string, ...string) bool) {
	find := func(id string) *frontCase {
		for _, c := range index.field {
			if c.ID == id {
				return &frontCase{c}
			}
		}
		return nil
	}
	if view.Lead = find(leadCase); view.Lead != nil {
		figures := []string{}
		for _, s := range leadSteps {
			figures = append(figures, s.output)
		}
		if says(leadCase, figures...) {
			view.Wide, view.Small = drawTrays(leadSteps, false), drawTrays(leadSteps, true)
			if factor := "为 6.49 倍"; strings.Contains(view.Lead.Result, factor) {
				view.Factor = "总输出" + factor
			}
		}
	}
	for _, id := range rowCases {
		if c := find(id); c != nil {
			view.Row = append(view.Row, *c)
		}
	}
	if view.Lead != nil || len(view.Row) > 0 {
		return
	}
	for _, c := range index.field {
		if c.Cost != "" && len(view.Row) < rowSize {
			view.Row = append(view.Row, frontCase{c})
		}
	}
}

type trayStep struct {
	trays  int
	output string // tok/s, as the article writes it
}

const cabinet, trayCards = 18, 4

// drawTrays shows each run as the trays that took part, of the eighteen in the
// cabinet, and its output on one ruler that begins at zero.
func drawTrays(steps []trayStep, small bool) template.HTML {
	width, names, square, space, height, bar, value := 1280.0, 70.0, 13.0, 6.0, 48.0, 32.0, 150.0
	if small {
		width, names, square, space, height, bar, value = 350, 46, 5, 1.5, 32, 18, 66
	}
	start := names + cabinet*(square+space) + names/2
	most := 0.0
	for _, s := range steps {
		v, _ := strconv.ParseFloat(s.output, 64)
		most = max(most, v)
	}
	short := func(v float64) string { return strconv.FormatFloat(math.Round(v*100)/100, 'f', -1, 64) }
	box := func(x, y, w, h float64, class string) string {
		return `<rect x="` + short(x) + `" y="` + short(y) + `" width="` + short(w) + `" height="` + short(h) + `" class="` + class + `"/>`
	}
	var b, told strings.Builder
	end := float64(len(steps))*height - (height - bar)
	b.WriteString(`<path d="M` + short(start) + ` 0V` + short(end) + `" class="axis"/>`)
	for i, s := range steps {
		y, v := float64(i)*height, 0.0
		v, _ = strconv.ParseFloat(s.output, 64)
		cards := strconv.Itoa(s.trays*trayCards) + " 卡"
		b.WriteString(`<text x="0" y="` + short(y+bar/2+5) + `" class="b-n">` + cards + `</text>`)
		for t := range cabinet {
			class := "port-off"
			if t < s.trays {
				class = "port-on"
			}
			b.WriteString(box(names+float64(t)*(square+space), y+(bar-square)/2, square, square, class))
		}
		long, class, size := v/most*(width-start-value), "b-base", "b-v"
		if i == 0 || i == len(steps)-1 {
			class = "b-main" // the two the card itself names
		}
		away, down := 14.0, 9.0
		if small {
			away, down = 6, 5
		} else {
			size += " big-v"
		}
		b.WriteString(box(start, y, long, bar, class) + `<text x="` + short(start+long+away) + `" y="` + short(y+bar/2+down) + `" class="` + size + `">` + s.output + `</text>`)
		if i > 0 {
			told.WriteString("，")
		}
		told.WriteString(cards + " " + s.output)
	}
	return template.HTML(`<svg class="bars rounds l-comp" viewBox="0 0 ` + short(width) + ` ` + short(end) + `" role="img" aria-label="总输出，单位 tok/s：` + told.String() + `">` + b.String() + `</svg>`)
}
