package content

import (
	"encoding/json"
	"os"
	"sort"
	"sync"
	"time"
)

// Usage counts how often a few public pages are opened, per day. It holds
// numbers only: no address, no visitor, no search words, no article.
type Usage struct {
	store *Store
	mu    sync.Mutex
	days  map[string]map[string]int
	dirty bool
	timer *time.Timer
}

const (
	maxUsageBytes = 256 << 10
	usageDays     = 90
)

func (s *Store) Usage() *Usage {
	u := &Usage{store: s, days: map[string]map[string]int{}}
	directory, err := s.openReadingRoot()
	if err != nil {
		return u
	}
	defer directory.Close()
	if data, err := readResearchFile(directory, "usage.json", maxUsageBytes, true); err == nil {
		_ = json.Unmarshal(data, &u.days)
		if u.days == nil {
			u.days = map[string]map[string]int{}
		}
	}
	return u
}

func (u *Usage) Count(event string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	day := time.Now().In(time.FixedZone("CST", 8*3600)).Format("2006-01-02")
	if u.days[day] == nil {
		u.days[day] = map[string]int{}
		for len(u.days) > usageDays {
			oldest := day
			for d := range u.days {
				oldest = min(oldest, d)
			}
			delete(u.days, oldest)
		}
	}
	u.days[day][event]++
	u.dirty = true
	if u.timer == nil {
		u.timer = time.AfterFunc(time.Minute, u.Flush)
	}
}

// Flush writes at most once a minute. Losing the last minute loses nothing that matters.
func (u *Usage) Flush() {
	u.mu.Lock()
	u.timer = nil
	data, err := json.Marshal(u.days)
	dirty := u.dirty
	u.dirty = false
	u.mu.Unlock()
	if err != nil || !dirty || len(data) > maxUsageBytes {
		return
	}
	u.store.writeState("usage.json", data)
}

// writeState replaces a file of plain totals. Losing one changes nothing a
// reader or writer sees, so a failure is left for the next minute.
func (s *Store) writeState(name string, data []byte) {
	directory, err := s.openReadingRoot()
	if err != nil {
		return
	}
	defer directory.Close()
	id, err := researchID()
	if err != nil {
		return
	}
	fresh := "." + name + "-" + id
	file, err := directory.OpenFile(fresh, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return
	}
	defer directory.Remove(fresh)
	_, err = file.Write(data)
	if file.Close() == nil && err == nil {
		_ = directory.Rename(fresh, name)
	}
}

type UsageRow struct {
	Name  string `json:"name"`
	Week  int    `json:"week"`
	Month int    `json:"month"`
}

func (u *Usage) Rows() []UsageRow {
	u.mu.Lock()
	defer u.mu.Unlock()
	now := time.Now().In(time.FixedZone("CST", 8*3600))
	week, month := now.AddDate(0, 0, -6).Format("2006-01-02"), now.AddDate(0, 0, -29).Format("2006-01-02")
	rows := map[string]*UsageRow{}
	for day, events := range u.days {
		for name, n := range events {
			if rows[name] == nil {
				rows[name] = &UsageRow{Name: name}
			}
			if day >= week {
				rows[name].Week += n
			}
			if day >= month {
				rows[name].Month += n
			}
		}
	}
	out := []UsageRow{}
	for _, r := range rows {
		out = append(out, *r)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Month > out[j].Month || out[i].Month == out[j].Month && out[i].Name < out[j].Name
	})
	return out
}
