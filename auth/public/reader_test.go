package public

import (
	"net/http/httptest"
	"strings"
	"testing"

	"asher.space/auth/content"
)

func TestDressWrapsCodeTablesAndPictures(t *testing.T) {
	name := strings.Repeat("a", 64) + ".png"
	size := func(asked string) (content.ImageSize, bool) {
		return content.ImageSize{Width: 1752, Height: 1147}, asked == name
	}
	got := dress(`<pre><code class="language-go">a
b
c
</code></pre><pre><code>one &lt;b&gt;
</code></pre><pre><code class="language-mermaid">flowchart LR
</code></pre><table><tr><td>1</td></tr></table><img src="/blog/assets/`+name+`" alt="图">`, size)
	for _, want := range []string{
		`<div class="code-container"><div class="code-bar"><span class="code-language">GO</span></div><pre><code class="language-go">`,
		`<div class="code-container is-short"><div class="code-bar"><span class="code-language">CODE</span></div><pre><code>one &lt;b&gt;`,
		`<div class="table-wrap"><table>`,
		`width="1752" height="1147" loading="lazy" decoding="async" alt="图">`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in\n%s", want, got)
		}
	}
	// Diagrams keep their definition bare: the drawing step replaces it.
	if strings.Contains(got, `MERMAID`) {
		t.Error("a diagram was wrapped as code")
	}
}

func TestReaderFilesAndDrawingPageStayApart(t *testing.T) {
	for path, want := range map[string]bool{
		"/blog/reader/reader-BdtrtxVx.js": true, "/blog/reader/reader-isGzIXlD.css": true,
		"/blog/reader/plex-sans-600-1a2b3c4d.woff2": true, "/blog/reader/share-1a2b3c4d.png": true, "/blog/site.css": true, "/blog/reader/plex.woff2": false, "/blog/reader/a-1a2b3c4d.txt": false,
		"/blog/reader/manifest.json": false, "/blog/reader/../style.css": false, "/blog/reader/": false, "/blog/": false,
	} {
		if StaticPath(path) != want {
			t.Errorf("StaticPath(%s) = %v", path, !want)
		}
	}
	h := &Handler{}
	missing := httptest.NewRecorder()
	h.readerAsset(missing, "/blog/reader/reader-00000000.js")
	if missing.Code != 404 {
		t.Errorf("unknown file answered %d", missing.Code)
	}
	if reader.Diagram == "" {
		t.Skip("built without the reading tools")
	}
	page := httptest.NewRecorder()
	h.diagramPage(page)
	policy := page.Header().Get("Content-Security-Policy")
	for _, want := range []string{"default-src 'none'", "script-src 'self'", "frame-ancestors 'self'", "sandbox allow-scripts"} {
		if !strings.Contains(policy, want) {
			t.Errorf("drawing page policy lacks %s: %s", want, policy)
		}
	}
	script := httptest.NewRecorder()
	h.readerAsset(script, readerPath+reader.Script)
	if script.Code != 200 || !strings.Contains(script.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("reader script: %d %s", script.Code, script.Header().Get("Cache-Control"))
	}
	plain, drawn := httptest.NewRecorder(), httptest.NewRecorder()
	const base = "default-src 'none'; img-src 'self' data:; style-src 'self'"
	for _, w := range []*httptest.ResponseRecorder{plain, drawn} {
		w.Header().Set("Content-Security-Policy", base)
	}
	h.prepare(plain, "<p>x</p>")
	h.prepare(drawn, `<pre><code class="language-mermaid">flowchart LR</code></pre>`)
	if plain.Header().Get("Content-Security-Policy") != base {
		t.Error("an article without diagrams got a wider policy")
	}
	if got := drawn.Header().Get("Content-Security-Policy"); !strings.Contains(got, "img-src 'self' data:; frame-src 'self'") || strings.Contains(got, "unsafe") {
		t.Errorf("policy for diagrams: %s", got)
	}
}

func TestEveryBuiltFileCanBeServed(t *testing.T) {
	entries, err := readerFiles.ReadDir("reader")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if entry.IsDir() {
			t.Errorf("%s is a folder: nothing below it is ever served", entry.Name())
		}
	}
}
