package public

import (
	"embed"
	"encoding/json"
	"fmt"
	"net/http"
	"path"
	"regexp"
	"strings"

	"asher.space/auth/content"
)

// The reading tools are built from src/public-reader by `npm run build`. A
// service compiled without them still serves complete articles.
//
//go:embed all:reader
var readerFiles embed.FS

type readerBuild struct{ Site, Script, Style, Diagram string }

var reader = func() readerBuild {
	var build readerBuild
	if data, err := readerFiles.ReadFile("reader/manifest.json"); err == nil {
		_ = json.Unmarshal(data, &build)
	}
	return build
}()

const (
	readerPath  = "/blog/reader/"
	diagramPath = "/blog/diagram/"
)

var readerFile = regexp.MustCompile(`^[\w.-]+-[\w-]{8}\.(js|css|woff2|png|svg)$`)

// StaticPath reports the fixed files of the pages, styles included. They carry no
// article text, so they do not count towards a reader's request allowance.
func StaticPath(requested string) bool {
	return requested == "/blog/site.css" || requested == "/blog/style.css" || requested == "/blog/theme.js" || strings.HasPrefix(requested, readerPath) && readerFile.MatchString(strings.TrimPrefix(requested, readerPath))
}

func (h *Handler) readerAsset(w http.ResponseWriter, requested string) {
	name := strings.TrimPrefix(requested, readerPath)
	data, err := readerFiles.ReadFile(path.Join("reader", path.Base(name)))
	own, known := fixed[name]
	if known {
		data, err = own.data, nil
	}
	if !StaticPath(requested) || err != nil {
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	kind := "text/javascript; charset=utf-8"
	if strings.HasSuffix(name, ".css") {
		kind = "text/css; charset=utf-8"
	}
	if known {
		kind = own.kind
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	// The drawing page runs in a sandbox and therefore has an origin of its own.
	w.Header().Set("Access-Control-Allow-Origin", "*")
	_, _ = w.Write(data)
}

// diagramPage is the one page that may style itself: the drawing library
// measures text with styles it writes. It holds no article and no session, it is
// framed with sandbox="allow-scripts", and it can reach nothing but this script.
func (h *Handler) diagramPage(w http.ResponseWriter) {
	if reader.Diagram == "" {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	header := w.Header()
	header.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts")
	header.Set("X-Frame-Options", "SAMEORIGIN")
	header.Set("X-Robots-Tag", "noindex")
	header.Set("Content-Type", "text/html; charset=utf-8")
	header.Set("Cache-Control", "public, max-age=300")
	_, _ = fmt.Fprintf(w, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>绘制流程图</title><body><script type="module" crossorigin src="%s"></script></body></html>`, readerPath+reader.Diagram)
}

// prepare finishes the text of a page and lets that page show drawn diagrams,
// if it has any: pictures made in the browser, and the frame that makes them.
func (h *Handler) prepare(w http.ResponseWriter, body string) string {
	if strings.Contains(body, `<code class="language-mermaid">`) && reader.Diagram != "" {
		policy := w.Header().Get("Content-Security-Policy")
		w.Header().Set("Content-Security-Policy", strings.Replace(policy, "img-src 'self' data:", "img-src 'self' data:; frame-src 'self'", 1))
	}
	return present(dress(body, h.store.ImageSize))
}

var (
	plainPre    = regexp.MustCompile(`(?s)<pre>(<code(?: class="language-([^"]*)")?>)(.*?)</code></pre>`)
	plainTable  = regexp.MustCompile(`(?s)<table>.*?</table>`)
	publicImage = regexp.MustCompile(`<img src="/blog/assets/([a-f0-9]{64}\.\w+)"`)
)

// dress wraps code and tables the way the reading tools expect, so that the
// tools take no new room when they arrive, and gives pictures their size.
func dress(body string, size func(string) (content.ImageSize, bool)) string {
	body = plainPre.ReplaceAllStringFunc(body, func(block string) string {
		parts := plainPre.FindStringSubmatch(block)
		language := strings.ToUpper(parts[2])
		if language == "MERMAID" {
			return block
		}
		if language == "" {
			language = "CODE"
		}
		short := ""
		if strings.Count(strings.TrimSuffix(parts[3], "\n"), "\n") < 2 {
			short = " is-short"
		}
		return `<div class="code-container` + short + `"><div class="code-bar"><span class="code-language">` + language + `</span></div>` + block + `</div>`
	})
	body = plainTable.ReplaceAllStringFunc(body, func(table string) string { return `<div class="table-wrap">` + table + `</div>` })
	return publicImage.ReplaceAllStringFunc(body, func(tag string) string {
		name := publicImage.FindStringSubmatch(tag)[1]
		if known, ok := size(name); ok {
			tag += fmt.Sprintf(` width="%d" height="%d"`, known.Width, known.Height)
		}
		return tag + ` loading="lazy" decoding="async"`
	})
}
