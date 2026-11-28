package content

import (
	"strings"
	"testing"
)

func TestVisibilityRoundTripPreservationAndSnapshotIsolation(t *testing.T) {
	s := testStore(t)
	h := NewHandler(s)
	v := map[string]any{"title": "公开候选", "source": "正文", "tags": []string{}, "visibility": "public"}
	d := metadataResult(t, apiCall(h, "POST", "/api/documents", v))
	id := d["id"].(string)
	if d["visibility"] != "public" {
		t.Fatal("visibility not stored", d)
	}
	d = metadataResult(t, apiCall(h, "POST", "/api/documents/"+id+"/publish", map[string]any{"version": d["version"]}))
	// An older client that omits the field keeps the existing value.
	d = metadataResult(t, apiCall(h, "PUT", "/api/documents/"+id, map[string]any{"title": "改标题", "source": "正文", "tags": []string{}, "version": d["version"]}))
	if d["visibility"] != "public" {
		t.Fatal("omitted visibility was erased", d)
	}
	// Making the working copy private does not touch the published snapshot until republished.
	d = metadataResult(t, apiCall(h, "PUT", "/api/documents/"+id, map[string]any{"title": "改标题", "source": "正文", "tags": []string{}, "version": d["version"], "visibility": "private"}))
	if d["visibility"] != "" {
		t.Fatal(`"private" should normalize to the empty default`, d)
	}
	live := metadataResult(t, apiCall(h, "GET", "/api/documents/"+id+"?view=published", nil))
	if live["visibility"] != "public" {
		t.Fatal("working change leaked into published snapshot", live)
	}
	if index, err := s.BuildPublicIndex(); err != nil || len(index.Documents) != 1 {
		t.Fatalf("public snapshot should stay listed until republish: %v %+v", err, index)
	}
	d = metadataResult(t, apiCall(h, "POST", "/api/documents/"+id+"/publish", map[string]any{"version": d["version"]}))
	if index, _ := s.BuildPublicIndex(); len(index.Documents) != 0 {
		t.Fatal("republishing as private must remove it from the public index")
	}
	if w := apiCall(h, "POST", "/api/documents", map[string]any{"title": "x", "source": "y", "visibility": "everyone"}); w.Code != 400 {
		t.Fatal("invalid visibility accepted")
	}
	if w := apiCall(h, "POST", "/api/documents", map[string]any{"title": "x", "source": "y", "visibility": nil}); w.Code != 400 {
		t.Fatal("null visibility accepted")
	}
}

func TestVisibilityImportExportAndUnpublish(t *testing.T) {
	s := testStore(t)
	c, err := parseImported("post.md", []byte("---\ntitle: 导入\nvisibility: public\n---\n正文"))
	if err != nil || c.Visibility != "public" {
		t.Fatalf("import lost visibility: %v %+v", err, c)
	}
	encoded, err := markdownExport(c)
	if err != nil || !strings.Contains(string(encoded), "visibility: public") {
		t.Fatalf("export lost visibility: %s", encoded)
	}
	if _, err := parseImported("bad.md", []byte("---\ntitle: bad\nvisibility: null\n---\nbody")); err == nil {
		t.Fatal("null visibility accepted on import")
	}
	d := mustCreate(t, s, c)
	d, _ = s.Action(d.ID, "publish", d.Version)
	if index, _ := s.BuildPublicIndex(); len(index.Documents) != 1 {
		t.Fatal("published public import missing")
	}
	if _, err := s.Action(d.ID, "unpublish", d.Version); err != nil {
		t.Fatal(err)
	}
	if index, _ := s.BuildPublicIndex(); len(index.Documents) != 0 {
		t.Fatal("unpublished document still public")
	}
}
