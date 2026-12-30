// Package plate is the drawing on the public front page: one server the author
// took stock of, and the chapters written where each belongs. The lines are
// fixed and come from scripts/generate-public-plate.mjs; names, numbers and
// links come from the directory every time the page is made.
package plate

import (
	"embed"
	"encoding/json"
	"fmt"
	"html"
	"html/template"
	"strconv"
	"strings"
)

//go:embed parts
var files embed.FS

// Chapter is one entry of the directory as the drawing needs it.
type Chapter struct {
	Key, Title, Href string
	Texts            int
}

// Main names the chapters the site is about first, the hardware before what
// runs on it. A chapter that is renamed simply leaves this list.
var Main = []string{"GPU、互联与 RDMA", "训练平台与分布式训练", "推理服务与智能体", "实测、交付与复盘"}

// tools are chapters about no part of the machine: they stand below the drawing.
var tools = map[string]bool{"Python": true, "Go": true, "跨语言项目": true, "Git、自动化与交付": true}

// Tool reports a chapter that belongs outside the drawing on purpose.
func Tool(title string) bool { return tools[title] }

type slot struct {
	At     string
	X, Y   float64
	Size   string // l, b or m
	Anchor string // end or start
	W      float64
	Lead   string
	Hot    []float64
}

type sheet struct {
	ViewBox, Base, Traces, Late string
	Slots                       []slot
	Sizes                       map[string][]float64
}

func read(name string) string {
	data, err := files.ReadFile("parts/" + name)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

// place finds the part of the drawing by the chapter's title. A number may pass
// to another subject one day, and then the name would stand at the wrong part.
var place = func() (at map[string]string) {
	if err := json.Unmarshal([]byte(read("place.json")), &at); err != nil {
		panic(err) // embedded: only a broken build misses it
	}
	return at
}()

var sheets = func() map[string]sheet {
	out := map[string]sheet{}
	for _, name := range []string{"wide", "medium"} {
		var s sheet
		if err := json.Unmarshal([]byte(read(name+".json")), &s); err != nil {
			panic(err)
		}
		out[name] = s
	}
	return out
}()

// width estimates a line of text: Chinese letters and signs are as wide as they
// are high, everything else a little more than half of that.
func width(text string, size float64) float64 {
	n := 0.0
	for _, r := range text {
		if r > 0x2e7f {
			n++
		} else {
			n += 0.56
		}
	}
	return n * size
}

func num(v float64) string {
	return strconv.FormatFloat(float64(int(v*100+0.5*sign(v)))/100, 'f', -1, 64)
}
func sign(v float64) float64 {
	if v < 0 {
		return -1
	}
	return 1
}

func box(x, y, w, h float64, class string) string {
	return fmt.Sprintf(`<rect x="%s" y="%s" width="%s" height="%s" class="%s"/>`, num(x), num(y), num(w), num(h), class)
}

const countSize, gap = 13, 10

// label writes one chapter at its part, up to two steps smaller when the name
// is long. It is empty when the name does not fit at all.
func label(s slot, c Chapter, sizes []float64) string {
	count := strconv.Itoa(c.Texts) + " 篇"
	step := -1
	for i, size := range sizes {
		if width(c.Title, size)+width(count, countSize)+gap <= s.W {
			step = i
			break
		}
	}
	if step < 0 {
		return ""
	}
	left, base, title := s.X, map[string]float64{"l": 9, "b": 7, "m": 5}[s.Size], html.EscapeString(c.Title)
	class, anchor := "lk lk-"+s.Size, ""
	if s.Anchor == "end" {
		left, anchor = s.X-s.W, ` text-anchor="end"`
	}
	if step > 0 {
		class += " fit-" + strconv.Itoa(step)
	}
	var b strings.Builder
	fmt.Fprintf(&b, `<a href="%s" class="%s" data-c="%s" aria-label="%s %s">`, html.EscapeString(c.Href), class, html.EscapeString(c.Key), title, count)
	b.WriteString(box(left-4, s.Y-14, s.W+8, 28, "hit"))
	if s.Lead != "" {
		b.WriteString(`<path d="` + s.Lead + `" class="lead"/>`)
	}
	fmt.Fprintf(&b, `<text x="%s" y="%s" class="nm"%s>%s <tspan class="ct" dx="4">%s</tspan></text>`, num(s.X), num(s.Y+base), anchor, title, count)
	if len(s.Hot) == 4 {
		b.WriteString(box(s.Hot[0], s.Hot[1], s.Hot[2], s.Hot[3], "hl") + box(s.Hot[0], s.Hot[1], s.Hot[2], s.Hot[3], "hot"))
	}
	return b.String() + "</a>"
}

// Draw is the whole drawing with the chapters on it.
type Draw struct {
	Wide, Medium, Narrow template.HTML
	Outside              []Chapter // without a place, or with too long a name for one of the two
}

// On writes the chapters on the drawing. A part no chapter is about stays, unnamed.
func On(chapters []Chapter) Draw {
	at := map[string]Chapter{}
	for _, c := range chapters {
		if where := place[c.Title]; where != "" {
			at[where] = c
		}
	}
	shown := map[string]int{}
	draw := func(name string) template.HTML {
		s := sheets[name]
		var b strings.Builder
		b.WriteString(`<svg class="plate plate-` + name + `" viewBox="` + s.ViewBox + `" role="group" aria-label="一台 B300 服务器的接线，以及它所在的八台集群。每一层旁边写着讲它的章节。">` + s.Base)
		for _, spot := range s.Slots {
			if c, ok := at[spot.At]; ok {
				if text := label(spot, c, s.Sizes[spot.Size]); text != "" {
					b.WriteString(text)
					shown[c.Key]++
				}
			}
		}
		return template.HTML(b.String() + s.Traces + s.Late + "</svg>")
	}
	out := Draw{Wide: draw("wide"), Medium: draw("medium"), Narrow: template.HTML(read("narrow.svg"))}
	for _, c := range chapters {
		if shown[c.Key] < len(sheets) {
			out.Outside = append(out.Outside, c)
		}
	}
	return out
}

// Band is the stretch of the drawing one chapter is about, its own parts in
// full and the others faint. It is empty for a chapter the drawing does not know.
func Band(title string) template.HTML {
	if at := place[title]; at != "" {
		return template.HTML(read("band-" + at + ".svg"))
	}
	return ""
}

// Server is the middle of the drawing alone, for a site without a directory.
func Server() template.HTML {
	return template.HTML(strings.Replace(string(Band(Main[0])), "首页那张图里，"+Main[0]+"所在的一段", "一台 B300 服务器：两颗 CPU、八个网口、八张 GPU、两颗机内交换芯片，右边是同一个集群里的另外几台", 1))
}

// layers are the parts of the machine the main chapters are about.
var layers = map[string]string{"GPU、互联与 RDMA": "gpu", "训练平台与分布式训练": "train", "推理服务与智能体": "infer", "实测、交付与复盘": "measure"}

// Layer is the part of the machine a main chapter is about, or nothing.
func Layer(title string) template.HTML {
	if name := layers[title]; name != "" {
		return Slice(name)
	}
	return ""
}

// Slice is one layer of the server, beside the problems that show there.
func Slice(name string) template.HTML { return template.HTML(read("slice-" + name + ".svg")) }

// fields are the subjects of the navigation, each with one drawing.
var fields = map[string]string{"AI 基础设施": "gpu", "云原生": "ship", "系统运维": "port", "数据": "data", "编程": "code", "实测": "measure", "AI Infra 研习室": "study"}

// Field is the drawing of a subject, or nothing for a name it does not know.
func Field(title string) template.HTML {
	if name := fields[title]; name != "" {
		return Slice(name)
	}
	return ""
}
