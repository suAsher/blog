package public

import (
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"asher.space/auth/catalog"
)

// Counter takes the name of something that happened, and nothing else.
type Counter interface{ Count(string) }

// Count turns on the anonymous totals of the directory pages.
func (h *Handler) Count(c Counter) { h.counter = c }

var automatic = regexp.MustCompile(`(?i)bot|spider|crawl|slurp|preview|monitor|curl|wget|python|headless`)

// Automatic recognises common crawlers and scripts by what they call themselves.
func Automatic(agent string) bool { return agent == "" || automatic.MatchString(agent) }

func (h *Handler) count(r *http.Request, event string) {
	if h.counter == nil || r.Method != http.MethodGet || automatic.MatchString(r.UserAgent()) || r.Header.Get("Sec-Purpose") != "" {
		return
	}
	h.counter.Count(event)
}

// countArticle notes only whether the directory led to the article: the page
// before it is looked at here and then forgotten.
func (h *Handler) countArticle(r *http.Request, around catalog.Around) {
	from, err := url.Parse(r.Referer())
	if err != nil || from.Host != r.Host && from.Scheme+"://"+from.Host != h.site.Origin {
		return
	}
	switch {
	case strings.HasPrefix(from.Path, catalogPath):
		h.count(r, "从目录进入文章")
	case strings.HasPrefix(from.Path, fieldPath):
		h.count(r, "从工程现场进入原文")
	case strings.HasPrefix(from.Path, "/blog/"):
		id := strings.Trim(strings.TrimPrefix(from.Path, "/blog/"), "/")
		if around.Following {
			h.count(r, "按路线读下一步")
		} else if slices.Contains(around.Defaults, id) {
			h.count(r, "用上一篇、下一篇翻页")
		}
	}
}
