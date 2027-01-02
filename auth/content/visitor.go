package content

import (
	"encoding/json"
	"io"
	"os"
	"sort"
)

// What somebody without an account may see is decided by category, in one small
// file of settings. The articles themselves are not touched: taking a category
// back, or giving it free again, is one choice.
const (
	VisitorWhole = "whole" // every article to its end
	VisitorPart  = "part"  // the first third of each article
	VisitorTitle = "title" // that it exists, and what it is about
	VisitorNone  = "none"  // nothing
)

const visitorFile = "visitor.json"

// VisitorPolicy names the state of a category. One that is not named shows its
// titles only, so a new category never gives itself away.
type VisitorPolicy struct {
	Groups map[string]string `json:"groups"`
	Other  string            `json:"other,omitempty"` // for categories without a line of their own
	// Doors says what is shown of the articles a reader is sent to first, where
	// their category shows titles only: "" a whole section, "title" nothing more.
	Doors string `json:"doors,omitempty"`
}

func defaultVisitorPolicy() VisitorPolicy {
	groups := map[string]string{}
	for _, name := range []string{"编程语言", "Linux 与 Shell", "容器与资源隔离", "自动化与交付", "数据库与缓存", "分布式系统与大数据", "流量、容量与高可用"} {
		groups[name] = VisitorPart
	}
	return VisitorPolicy{Groups: groups}
}

func validVisitorState(state string) bool {
	return state == VisitorWhole || state == VisitorPart || state == VisitorTitle || state == VisitorNone
}

// Opens tells whether the articles a reader is sent to first show a section.
func (p VisitorPolicy) Opens() bool { return p.Doors != VisitorTitle }

func (p VisitorPolicy) Of(category string) string {
	if state := p.Groups[category]; validVisitorState(state) {
		return state
	}
	if validVisitorState(p.Other) {
		return p.Other
	}
	return VisitorTitle
}

// VisitorPolicy reads the settings. A file that cannot be read closes
// everything but the titles: the wrong side to err on is the open one.
func (s *Store) VisitorPolicy() VisitorPolicy {
	closed := VisitorPolicy{Groups: map[string]string{}, Doors: VisitorTitle}
	directory, err := s.openReadingRoot()
	if err != nil {
		return closed
	}
	defer directory.Close()
	file, err := directory.Open(visitorFile)
	if os.IsNotExist(err) {
		return defaultVisitorPolicy()
	}
	if err != nil {
		return closed
	}
	defer file.Close()
	var p VisitorPolicy
	if json.NewDecoder(io.LimitReader(file, 64<<10)).Decode(&p) != nil || p.Groups == nil && p.Other == "" {
		return closed
	}
	return p
}

// SetVisitorPolicy keeps the settings, and says so only once they are on disk.
func (s *Store) SetVisitorPolicy(p VisitorPolicy) error {
	if len(p.Groups) == 0 && p.Other == "" || len(p.Groups) > 200 || p.Other != "" && !validVisitorState(p.Other) || p.Doors != "" && p.Doors != VisitorTitle {
		return bad(400, "请为每个分类选一种。")
	}
	for name, state := range p.Groups {
		if name == "" || len(name) > 200 || !validVisitorState(state) {
			return bad(400, "有一个分类的选择无效。")
		}
	}
	data, err := json.Marshal(p)
	if err != nil {
		return err
	}
	directory, err := s.openReadingRoot()
	if err != nil {
		return err
	}
	defer directory.Close()
	id, err := researchID()
	if err != nil {
		return err
	}
	fresh := "." + visitorFile + "-" + id
	file, err := directory.OpenFile(fresh, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return bad(500, "没有保存下来，请重试。")
	}
	defer directory.Remove(fresh)
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	if closed := file.Close(); err != nil || closed != nil || directory.Rename(fresh, visitorFile) != nil {
		return bad(500, "没有保存下来，请重试。")
	}
	return nil
}

// VisitorGroup is one category in the settings.
type VisitorGroup struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
	State string `json:"state"`
}

// VisitorGroups lists the categories that hold public articles, the largest
// first. The indexes and guides belong to none: they are the directory itself.
func (s *Store) VisitorGroups() ([]VisitorGroup, error) {
	index, err := s.BuildPublicIndex()
	if err != nil {
		return nil, err
	}
	policy, at, out := s.VisitorPolicy(), map[string]int{}, []VisitorGroup{}
	for _, d := range index.Documents {
		if d.Structure != "" || d.Category == "" {
			continue
		}
		i, known := at[d.Category]
		if !known {
			i = len(out)
			at[d.Category] = i
			out = append(out, VisitorGroup{Name: d.Category, State: policy.Of(d.Category)})
		}
		out[i].Count++
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Count > out[j].Count })
	return out, nil
}
