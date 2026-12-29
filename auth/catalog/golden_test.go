package catalog

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"testing"
)

// The signed-in pages must not change when the public site gets a look of its
// own: every piece the member site is given is compared byte for byte, by its fingerprint.
// Run with GOLDEN=write to renew the sample on purpose.
func TestMemberSiteStaysAsItWas(t *testing.T) {
	c := Build(sample())
	site := Site{Article: "/articles/", Catalog: "/catalog/", Tree: "/api/catalog/tree/", List: "/articles/", Topic: "/articles/?topic=", Latest: "/articles/?view=latest"}
	got := map[string]string{}
	keep := func(name string, value any, err error) {
		if err != nil {
			t.Fatal(name, err)
		}
		data, _ := json.Marshal(value)
		got[name] = fmt.Sprintf("%x", sha256.Sum256(data))
	}
	menu, err := c.Menu(site)
	keep("menu", menu, err)
	for _, key := range []string{"", "01", "02", "没有"} {
		browse, _, err := c.Browse(site, key)
		keep("browse "+key, browse, err)
	}
	for _, ask := range []Request{{}, {Chapter: "01"}, {View: "components"}, {View: "trails"}, {Query: "service"}, {Query: "没有这个词"}} {
		page, _, err := c.Page(site, ask)
		keep("page "+ask.Chapter+ask.View+ask.Query, page, err)
	}
	for _, chapter := range c.Chapters {
		branch, _, err := c.Branch(site, chapter.Key)
		keep("branch "+chapter.Key, branch, err)
		for _, section := range chapter.Sections {
			for _, a := range section.Articles {
				around, err := c.Around(site, a.ID, "", "")
				keep("around "+a.ID, around, err)
			}
		}
	}
	for _, trail := range c.Trails {
		for _, step := range trail.Steps {
			around, err := c.Around(site, step.ID, trail.Key, step.Key)
			keep("trail "+trail.Key+step.ID, around, err)
		}
	}
	const file = "testdata/member.json"
	if os.Getenv("GOLDEN") == "write" {
		data, _ := json.MarshalIndent(got, "", " ")
		_ = os.MkdirAll("testdata", 0o755)
		if err := os.WriteFile(file, append(data, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{}
	if json.Unmarshal(data, &want) != nil || len(want) != len(got) {
		t.Fatalf("%d pieces, the sample has %d", len(got), len(want))
	}
	for name, value := range got {
		if want[name] != value {
			t.Errorf("%s has changed", name)
		}
	}
}
