package public

import (
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

func TestFixedFilesAreNamedByTheirContent(t *testing.T) {
	h := &Handler{css: siteCSS()}
	for name, address := range names {
		w := httptest.NewRecorder()
		h.readerAsset(w, address)
		if w.Code != 200 || !StaticPath(address) || !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
			t.Errorf("%s at %s: %d", name, address, w.Code)
		}
	}
	if len(names) != 7 || names["mark.svg"] == "" {
		t.Error(names)
	}
	// Every file the stylesheet asks for is one of them, and nothing comes from elsewhere.
	for _, m := range regexp.MustCompile(`url\(["']?([^"')]+)`).FindAllStringSubmatch(string(h.css), -1) {
		if known := fixed[strings.TrimPrefix(m[1], readerPath)]; known.data == nil {
			t.Errorf("the stylesheet asks for %s", m[1])
		}
	}
}
