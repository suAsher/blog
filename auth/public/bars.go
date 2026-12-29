package public

import (
	"fmt"
	"html"
	"html/template"
	"math"
	"strconv"
	"strings"

	"asher.space/auth/content"
)

const barsWidth = 350 // of the drawing; the page scales it to its column

// Leading is what a measurement card opens with: its bars, its readings, or the
// whole sentence of its result. The form is chosen by what the card knows. A
// narrow column asks for a narrower drawing, which keeps the words readable.
func (c fieldCard) Leading(width ...int) template.HTML {
	if !c.Measured() {
		return `<dl class="figure sentence"><div class="f-r"><dt>结果</dt><dd>` + together(c.Result) + `</dd></div></dl>`
	}
	var out strings.Builder
	if len(c.Figure.Charts) > 0 {
		out.WriteString(`<div class="figure">`)
		for _, chart := range c.Figure.Charts {
			fmt.Fprintf(&out, `<figure class="chart l-%s"><figcaption>%s<span>%s</span></figcaption>%s</figure>`,
				c.Figure.Layer, html.EscapeString(chart.Title), html.EscapeString(chart.Unit), bars(chart, append(width, barsWidth)[0]))
		}
	} else {
		out.WriteString(`<div class="figure rd">`)
		for i, r := range c.Figure.Read {
			out.WriteString(reading(fmt.Sprintf("rd-%d", i+1), r))
		}
		if c.Figure.Blank != nil {
			out.WriteString(reading("rd-0", *c.Figure.Blank))
		}
	}
	out.WriteString(string(c.Calc()) + `</div>`)
	return template.HTML(out.String())
}

// Measured says whether the card opens with numbers rather than its sentence.
func (c fieldCard) Measured() bool {
	return c.Figure != nil && len(c.Figure.Charts)+len(c.Figure.Read) > 0
}

// Calc is what follows from the readings, always small and always called so.
func (c fieldCard) Calc() template.HTML {
	if c.Figure == nil || len(c.Figure.Calc) == 0 {
		return ""
	}
	pieces := []string{}
	for _, calc := range c.Figure.Calc {
		pieces = append(pieces, html.EscapeString(calc.Of)+string(together(calc.Text)))
	}
	return template.HTML(`<p class="calc"><span>算得</span> ` + strings.Join(pieces, "；") + `</p>`)
}

func reading(class string, r content.FieldReading) string {
	unit := ""
	if r.Unit != "" {
		unit = ` <span>` + html.EscapeString(r.Unit) + `</span>`
	}
	return `<p class="` + class + `"><b>` + html.EscapeString(r.Value) + `</b>` + unit + ` <em>` + string(together(r.Note)) + `</em></p>`
}

// bars draws one group of bars from zero, each with its number as written.
func bars(chart content.FieldChart, width int) string {
	const value, step = 88, 30 // room for a number behind its bar; from one bar to the next
	size := func(text string) (w float64) {
		for _, r := range text {
			if r > '\u2e7f' {
				w += 14
			} else {
				w += 8.2
			}
		}
		return w
	}
	number := func(text string) float64 {
		n, _ := strconv.ParseFloat(strings.ReplaceAll(text, ",", ""), 64) // checked when it was saved
		return n
	}
	at := func(n float64) string { return strconv.FormatFloat(math.Round(n*100)/100, 'f', -1, 64) }
	label, most := 0.0, 0.0
	for _, row := range chart.Rows {
		label, most = max(label, math.Ceil(size(row.Name)+16)), max(most, number(row.Value))
	}
	height, top := 14.0, 6.0
	if chart.Ref != nil {
		height, top, most = 20, 24, max(most, number(chart.Ref.Value))
	}
	long := func(n float64) float64 { return n / max(most, 1e-9) * (float64(width) - label - value) }
	write := func(x, y float64, class, words, more string) string {
		return `<text x="` + at(x) + `" y="` + at(y) + `" class="` + class + `"` + more + `>` + html.EscapeString(words) + `</text>`
	}
	bottom := top + step*float64(len(chart.Rows)) - (step - height)
	var out strings.Builder
	spoken := []string{}
	line := 0.0
	if chart.Ref != nil {
		line = label + long(number(chart.Ref.Value))
		out.WriteString(`<path d="M` + at(line) + ` ` + at(top-8) + `V` + at(bottom+4) + `" class="ln"/>`)
	}
	for i, row := range chart.Rows {
		y, w := top+step*float64(i), long(number(row.Value))
		out.WriteString(write(0, y+height/2+5, "b-n", row.Name, ""))
		box, tall := y, height
		if row.Role == "ref" { // hollow, so its edge lies inside
			box, tall = y+0.75, height-1.5
		} else {
			w = max(w, 1.5)
		}
		out.WriteString(`<rect x="` + at(label) + `" y="` + at(box) + `" width="` + at(w) + `" height="` + at(tall) + `" class="b-` + row.Role + `"/>`)
		// Under a threshold the number moves into its bar, clear of the line.
		if chart.Ref != nil && row.Role == "main" && w > size(row.Value)+12 {
			out.WriteString(write(label+w-6, y+height/2+5, "b-i", row.Value, ` text-anchor="end"`))
		} else {
			out.WriteString(write(label+w+8, y+height/2+5, "b-v", row.Value, ""))
		}
		spoken = append(spoken, row.Name+" "+row.Value)
	}
	out.WriteString(`<path d="M` + at(label) + ` ` + at(top-4) + `V` + at(bottom+4) + `" class="axis"/>`)
	if chart.Ref != nil {
		out.WriteString(write(line, 11, "b-g", chart.Ref.Name, ` text-anchor="middle"`))
		spoken = append(spoken, chart.Ref.Name)
	}
	return `<svg class="bars" viewBox="0 0 ` + strconv.Itoa(width) + ` ` + at(bottom+6) + `" role="img" aria-label="` +
		html.EscapeString("单位 "+chart.Unit+"。"+strings.Join(spoken, "，")) + `">` + out.String() + `</svg>`
}
