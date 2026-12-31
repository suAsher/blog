package content

import (
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"sort"
	"time"
	"unicode/utf8"
)

// Visit is where somebody was in an article when they last read it, and by
// which route they had come. It stands in a file of its own, so the reading
// record keeps the form an older program reads.
type Visit struct {
	At    int64  `json:"at"`
	Seen  int64  `json:"seen,omitempty"` // when it was last opened, read on or not
	Slug  string `json:"slug,omitempty"` // of the heading that was being read
	Part  string `json:"part,omitempty"` // and its words
	Trail string `json:"trail,omitempty"`
	Step  string `json:"step,omitempty"`
	// The paragraph at the line where one reads: which one, how it begins, and
	// how far into it. Its number alone would not survive a change of the text.
	Block int     `json:"block,omitempty"`
	Mark  string  `json:"mark,omitempty"`
	Into  float64 `json:"into,omitempty"`
	Share float64 `json:"share,omitempty"` // of the whole text, when nothing else is found again
}

func (v Visit) last() int64 { return max(v.At, v.Seen) }

type visitsFile struct {
	SchemaVersion int              `json:"schemaVersion"`
	Visits        map[string]Visit `json:"visits"`
}

const (
	visitsName     = "places.json"
	maxVisitsBytes = 2 << 20
	maxVisits      = 2000
)

var trailName = regexp.MustCompile(`^[0-9a-zA-Z_-]{1,80}$`)

func (s *Store) visitsLocked(who string) (visitsFile, error) {
	file := visitsFile{SchemaVersion: 1, Visits: map[string]Visit{}}
	directory, err := s.openPersonRoot(who, false)
	if os.IsNotExist(err) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	defer directory.Close()
	data, err := readResearchFile(directory, visitsName, maxVisitsBytes, true)
	if os.IsNotExist(err) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	if json.Unmarshal(data, &file) != nil || file.SchemaVersion != 1 || file.Visits == nil {
		return file, bad(500, "阅读位置记录格式异常，请检查备份。")
	}
	return file, nil
}

func (s *Store) Visits(who string) (map[string]Visit, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	file, err := s.visitsLocked(who)
	return file.Visits, err
}

// visit keeps the later of two visits, so a page left open elsewhere does not
// take the reader back.
func (s *Store) visit(who string, fresh map[string]Visit) error {
	now := s.now().UnixMilli()
	for key, one := range fresh {
		if !documentID.MatchString(key) || one.At < 0 || one.Seen < 0 || one.At == 0 && one.Seen == 0 || utf8.RuneCountInString(one.Slug) > 300 || utf8.RuneCountInString(one.Part) > 120 || utf8.RuneCountInString(one.Mark) > 80 ||
			one.Block < 0 || one.Block > 100000 || !(one.Into >= -1 && one.Into <= 1) || !(one.Share >= 0 && one.Share <= 1) ||
			one.Trail != "" && !trailName.MatchString(one.Trail) || one.Step != "" && !trailName.MatchString(one.Step) {
			return bad(400, "阅读位置格式无效。")
		}
		one.At = min(one.At, now+int64(time.Minute/time.Millisecond))
		one.Seen = min(one.Seen, now+int64(time.Minute/time.Millisecond))
		fresh[key] = one
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := s.visitsLocked(who)
	if err != nil {
		return err
	}
	changed := false
	for key, one := range fresh {
		// Having opened it says nothing about the place, and the other way round.
		kept := file.Visits[key]
		seen := max(kept.Seen, one.Seen)
		if one.At > kept.At {
			kept, changed = one, true
		}
		if kept.Seen = seen; seen != file.Visits[key].Seen {
			changed = true
		}
		file.Visits[key] = kept
	}
	if !changed {
		return nil
	}
	if len(file.Visits) > maxVisits {
		keys := make([]string, 0, len(file.Visits))
		for key := range file.Visits {
			keys = append(keys, key)
		}
		sort.Slice(keys, func(i, j int) bool { return file.Visits[keys[i]].last() < file.Visits[keys[j]].last() })
		for _, key := range keys[:len(keys)-maxVisits] {
			delete(file.Visits, key)
		}
	}
	data, err := json.Marshal(file)
	if err != nil || len(data) > maxVisitsBytes {
		return bad(413, "阅读位置记录过大。")
	}
	return s.replacePersonal(who, visitsName, data)
}

func (h *handler) places(w http.ResponseWriter, r *http.Request) {
	who := person(r).Key
	switch r.Method {
	case "GET", "HEAD":
		visits, err := h.store.Visits(who)
		if err != nil {
			respondError(w, err)
			return
		}
		respond(w, 200, map[string]any{"visits": visits})
	case "PUT":
		var input struct {
			Visits map[string]Visit `json:"visits"`
		}
		if err := decodeResearch(w, r, &input, 64<<10); err != nil {
			respondError(w, err)
			return
		}
		if len(input.Visits) < 1 || len(input.Visits) > 100 {
			respondError(w, bad(400, "一次可以保存 1 至 100 个阅读位置。"))
			return
		}
		if err := h.store.visit(who, input.Visits); err != nil {
			respondError(w, err)
			return
		}
		respond(w, 200, map[string]bool{"saved": true})
	default:
		method(w, "GET, HEAD, PUT")
	}
}
