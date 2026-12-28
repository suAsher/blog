package main

import (
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"asher.space/auth/content"
	"asher.space/auth/public"
)

// answer remembers the status of a response on its way out.
type answer struct {
	http.ResponseWriter
	status int
}

func (a *answer) WriteHeader(status int) {
	if a.status == 0 {
		a.status = status
	}
	a.ResponseWriter.WriteHeader(status)
}

func (a *answer) Write(data []byte) (int, error) {
	if a.status == 0 {
		a.status = http.StatusOK
	}
	return a.ResponseWriter.Write(data)
}

func (a *answer) Unwrap() http.ResponseWriter { return a.ResponseWriter }

// ServeHTTP answers a request and then counts it for the owner's board.
func (s *authServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	if s.meter == nil || path == "/healthz" || strings.HasPrefix(path, "/api/board") || public.StaticPath(path) {
		s.serve(w, r)
		return
	}
	began, out := time.Now(), &answer{ResponseWriter: w}
	s.serve(out, r)
	if out.status == 0 {
		out.status = http.StatusOK
	}
	if hit, ok := s.hitOf(r, path, out.status); ok {
		hit.Took = time.Since(began)
		s.meter.Add(hit)
	}
}

var (
	publicArticle = regexp.MustCompile(`^/blog/([a-f0-9]{32})/$`)
	searchSite    = regexp.MustCompile(`(?i)(^|\.)(google|bing|baidu|sogou|so|duckduckgo|yandex|yahoo|sm)\.`)
	phone         = regexp.MustCompile(`(?i)iphone|android.*mobile|mobile.*(firefox|safari)`)
	tablet        = regexp.MustCompile(`(?i)ipad|android|tablet`)
)

// hitOf reduces a request to the few classes the board shows. The address of
// the visitor, the site before and the browser's name are looked at here only.
func (s *authServer) hitOf(r *http.Request, path string, status int) (content.Hit, bool) {
	h := content.Hit{Status: status, Robot: public.Automatic(r.UserAgent())}
	_, h.Member = s.authenticated(r)
	// Pages that pass the offline worker look like background requests, but still
	// ask for a document; what a script fetches does not.
	document := r.Header.Get("Sec-Fetch-Dest") != "empty" || strings.Contains(r.Header.Get("Accept"), "text/html")
	opened := r.Method == http.MethodGet && r.Header.Get("Sec-Purpose") == "" && document
	switch {
	case path == "/auth/verify":
		// Every file of the signed-in pages asks here; only the pages count.
		to, err := url.Parse(r.Header.Get("X-Forwarded-Uri"))
		if err != nil || to.Path != "" && !strings.HasSuffix(to.Path, "/") {
			return h, false
		}
		h.Kind, h.Page = "登录后页面", opened && h.Member
	case strings.HasPrefix(path, "/auth/"):
		h.Kind = "登录"
	case strings.HasPrefix(path, "/api/"):
		h.Kind = "接口"
	case path == "/feed.xml" || path == "/sitemap.xml" || path == "/robots.txt":
		h.Kind = "订阅与收录"
	case strings.HasPrefix(path, "/blog/assets/"):
		h.Kind = "图片"
	default:
		h.Page = opened
		switch {
		case publicArticle.MatchString(path):
			h.Kind = "文章"
			if status == http.StatusOK {
				h.Article = publicArticle.FindStringSubmatch(path)[1]
			}
		case strings.HasPrefix(path, "/blog/catalog/"):
			h.Kind = "技术目录"
		case strings.HasPrefix(path, "/blog/field/"):
			h.Kind = "工程现场"
		case path == "/blog/" || path == "/blog/about/":
			h.Kind = "首页与列表"
		default:
			h.Kind, h.Page = "其他", false
		}
		if status >= 300 {
			h.Page = false // a redirect leads to the page that counts
		}
	}
	if h.Page {
		h.From, h.Device = "直接打开", "电脑"
		if from, err := url.Parse(r.Referer()); err == nil && from.Host != "" {
			switch {
			case from.Host == r.Host || from.Scheme+"://"+from.Host == s.credentials.origin:
				h.From = "站内"
			case searchSite.MatchString(from.Host):
				h.From = "搜索引擎"
			default:
				h.From = "其他网站"
			}
		}
		if agent := r.UserAgent(); phone.MatchString(agent) {
			h.Device = "手机"
		} else if tablet.MatchString(agent) {
			h.Device = "平板"
		}
	}
	return h, true
}
