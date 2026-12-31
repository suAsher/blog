package public

import (
	"crypto/sha256"
	"embed"
	"fmt"
	"path"
	"strings"
)

// Pictures of the site itself. They are served beside the reading
// tools, under a name made from their content, and may be kept for good.
//
//go:embed static
var staticFiles embed.FS

// The look of the public pages, in the order the parts build on each other.
//
//go:embed css/*.css
var cssFiles embed.FS

var cssParts = []string{"base", "subjects", "cascade", "topics", "chapter", "leave", "home", "works", "gate", "lists", "work", "explore", "article", "kit", "small"}

type fixedFile struct {
	data []byte
	kind string
}

// fixed holds the files by the name they are asked for, names the way to it.
var fixed, names = func() (map[string]fixedFile, map[string]string) {
	files, names := map[string]fixedFile{}, map[string]string{}
	kinds := map[string]string{".png": "image/png", ".svg": "image/svg+xml", ".js": "text/javascript; charset=utf-8"}
	entries, _ := staticFiles.ReadDir("static")
	for _, entry := range entries {
		data, err := staticFiles.ReadFile("static/" + entry.Name())
		if err != nil {
			continue
		}
		ending := path.Ext(entry.Name())
		if kinds[ending] == "" {
			continue
		}
		served := strings.TrimSuffix(entry.Name(), ending) + "-" + fingerprint(data)[:8] + ending
		files[served], names[entry.Name()] = fixedFile{data, kinds[ending]}, readerPath+served
	}
	return files, names
}()

func fingerprint(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

// siteCSS joins the parts. A part names a file of static/ as url("static/x").
func siteCSS() []byte {
	var all strings.Builder
	for _, part := range cssParts {
		data, err := cssFiles.ReadFile("css/" + part + ".css")
		if err != nil {
			panic(err) // embedded: only a broken build misses it
		}
		all.Write(data)
	}
	sheet := all.String()
	for name, address := range names {
		sheet = strings.ReplaceAll(sheet, `"static/`+name+`"`, `"`+address+`"`)
	}
	return []byte(sheet)
}
