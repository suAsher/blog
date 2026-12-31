package content

import (
	"os"
	"path/filepath"
	"testing"
)

func TestVisitorSettings(t *testing.T) {
	root := t.TempDir()
	s, err := NewStore(root)
	if err != nil {
		t.Fatal(err)
	}
	if p := s.VisitorPolicy(); p.Of("编程语言") != VisitorPart || p.Of("GPU 互联与 RDMA") != VisitorTitle || p.Of("以后的新分类") != VisitorTitle {
		t.Errorf("%+v", p)
	}
	for _, wrong := range []VisitorPolicy{{}, {Groups: map[string]string{"甲": "all"}}, {Groups: map[string]string{"": "part"}}, {Other: "x"}} {
		if s.SetVisitorPolicy(wrong) == nil {
			t.Errorf("%+v was taken", wrong)
		}
	}
	if err := s.SetVisitorPolicy(VisitorPolicy{Groups: map[string]string{"甲": VisitorWhole, "乙": VisitorNone}}); err != nil {
		t.Fatal(err)
	}
	if p := s.VisitorPolicy(); p.Of("甲") != VisitorWhole || p.Of("乙") != VisitorNone || p.Of("编程语言") != VisitorTitle {
		t.Errorf("%+v", p)
	}
	path := filepath.Join(root, "state", visitorFile)
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0o600 {
		t.Error("the settings are the owner's alone")
	}
	// A broken file opens nothing.
	if err := os.WriteFile(path, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if s.VisitorPolicy().Of("编程语言") != VisitorTitle {
		t.Error("a broken file must close, not open")
	}
}
