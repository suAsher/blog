package public

import (
	"context"
	"net/http"
	"regexp"
)

// What a visitor is shown is for reading here. Programs that say what they are
// get titles and summaries, and so does an address that goes through the site
// faster than anybody reads. None of this stops somebody who is determined; what
// is not to be taken is not sent at all, see gate.go.

type guardKey struct{}

// Guard is what the service knows of an anonymous request.
type Guard struct {
	Bare  bool // titles and summaries only
	Known bool // somebody has signed in from there lately: the owner's own tools
}

func WithGuard(r *http.Request, g Guard) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), guardKey{}, g))
}

func guardOf(r *http.Request) Guard {
	g, _ := r.Context().Value(guardKey{}).(Guard)
	return g
}

var scrapers = regexp.MustCompile(`(?i)(?:^|[^u])bot\b|spider|crawl|slurp|scrap|curl|wget|python|aiohttp|httpx|go-http|java/|okhttp|axios|node|fetch|libwww|perl|ruby|php|phantom|selenium|archive|httrack|webcopy|teleport|gpt|claude|anthropic|openai|perplexity|bytespider|ccbot|diffbot|petal|ahrefs|semrush|^$`)

// Scraper recognises programs by what they call themselves.
func Scraper(agent string) bool { return scrapers.MatchString(agent) }

// ArticleOf is the article an address names, or nothing.
func ArticleOf(path string) string {
	if m := articleAddress.FindStringSubmatch(path); m != nil {
		return m[1]
	}
	return ""
}

var articleAddress = regexp.MustCompile(`^/blog/([a-f0-9]{32})/?$`)

// keepOut asks every search engine and collector to stay away.
func keepOut(header http.Header) {
	header.Set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet, noimageindex, noai, noimageai")
}
