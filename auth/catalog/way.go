package catalog

import (
	"fmt"
	"html/template"
	"strings"
)

// Dots draws how far along a route a page stands: one square for each step,
// the current one filled.
func (w *Way) Dots() template.HTML {
	const each = 16
	var out strings.Builder
	width := w.Of*each - 6
	fmt.Fprintf(&out, `<svg class="dots" viewBox="0 0 %d 10" width="%d" height="10" aria-hidden="true"><path d="M5 5H%d"/>`, width, width, w.Of*each-11)
	for i := range w.Of {
		on := ""
		if i+1 == w.At {
			on = ` class="on"`
		}
		fmt.Fprintf(&out, `<rect x="%d" y="1" width="8" height="8"%s/>`, i*each+1, on)
	}
	out.WriteString(`</svg>`)
	return template.HTML(out.String())
}
