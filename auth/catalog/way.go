package catalog

import (
	"fmt"
	"html/template"
	"net/url"
	"regexp"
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

// Along keeps the links of an article on the route that is being followed: one
// that leads to another step of it leads there as that step.
func (c *Catalog) Along(site Site, key, body string) string {
	t := c.Trail(key)
	if t == nil {
		return body
	}
	steps := map[string]string{}
	for _, s := range t.Steps {
		steps[s.ID] = s.Key
	}
	return articleLink.ReplaceAllStringFunc(body, func(link string) string {
		m := articleLink.FindStringSubmatch(link)
		step, on := steps[m[3]]
		if !on || m[2] != site.Article {
			return link
		}
		return `href="` + m[1] + m[2] + m[3] + "/?trail=" + url.QueryEscape(t.Key) + "&amp;step=" + url.QueryEscape(step) + m[4] + `"`
	})
}

// Articles name one another with or without the address of the site.
var articleLink = regexp.MustCompile(`href="(https?://[^/"]+)?(/blog/|/articles/)([a-f0-9]{32})/(#[^"]*)?"`)
