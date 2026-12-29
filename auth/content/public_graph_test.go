package content

import "testing"

// A line into a page that is not shown would give away that it exists.
func TestPublicGraphKeepsHiddenArticlesOut(t *testing.T) {
	s := testStore(t)
	a := publishWiki(t, s, "甲", "正文").ID
	b := publishWiki(t, s, "乙", "看 [[甲]]").ID
	c := publishWiki(t, s, "丙", "看 [[甲]] 和 [[乙]]").ID
	all, err := s.PublicGraph(map[string]bool{a: true, b: true, c: true})
	if err != nil || len(all.Nodes) != 3 || len(all.Edges) != 3 {
		t.Fatal(err, all)
	}
	some, _ := s.PublicGraph(map[string]bool{a: true, b: true})
	if len(some.Nodes) != 2 || len(some.Edges) != 1 || some.TotalNodes != 2 || some.TotalEdges != 1 {
		t.Fatalf("%+v", some)
	}
}
