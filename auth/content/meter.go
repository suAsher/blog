package content

import (
	"encoding/json"
	"math"
	"sort"
	"sync"
	"time"
)

// Meter is what the owner's board is drawn from: how much the service does,
// how fast, and which public articles are opened. Every number is a total. No
// address, visitor, search word or time of a single visit is ever written.
type Meter struct {
	store *Store
	now   func() time.Time

	mu      sync.Mutex
	since   string
	days    map[string]*MeterDay
	minutes [meterMinutes]MeterMinute
	events  []MeterEvent // the last few, in memory only
	seq     int
	dirty   bool
	timer   *time.Timer
}

const (
	meterMinutes  = 60
	meterDays     = 90
	meterArticles = 31  // days that still know their articles
	meterDistinct = 300 // articles of one day
	meterEvents   = 30
	maxMeterBytes = 2 << 20
)

// meterEdges are the upper ends of the time classes in milliseconds.
var meterEdges = [...]float64{1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000}

type meterTimes [len(meterEdges) + 1]int

func (t *meterTimes) add(took time.Duration) {
	ms := float64(took.Microseconds()) / 1000
	t[sort.SearchFloat64s(meterEdges[:], ms)]++
}

// share reads the time below which the given part of the requests stayed.
func (t meterTimes) share(part float64) float64 {
	total := 0
	for _, n := range t {
		total += n
	}
	if total == 0 {
		return 0
	}
	want, seen, low := part*float64(total), 0.0, 0.0
	for i, n := range t {
		high := meterEdges[min(i, len(meterEdges)-1)]
		if seen+float64(n) >= want && n > 0 {
			return math.Round((low+(high-low)*(want-seen)/float64(n))*10) / 10
		}
		seen, low = seen+float64(n), high
	}
	return low
}

type MeterDay struct {
	Views    int            `json:"views"`  // pages opened by visitors
	Robots   int            `json:"robots"` // the same by crawlers
	Members  int            `json:"members"`
	Requests int            `json:"requests"`
	Errors   int            `json:"errors"`  // the service failed
	Missing  int            `json:"missing"` // an address that leads nowhere
	Limited  int            `json:"limited"`
	Refused  int            `json:"refused"` // wrong name or password
	Times    meterTimes     `json:"times"`
	Hours    [24]int        `json:"hours"`
	From     map[string]int `json:"from,omitempty"`
	Device   map[string]int `json:"device,omitempty"`
	Kinds    map[string]int `json:"kinds,omitempty"`
	Articles map[string]int `json:"articles,omitempty"`
}

type MeterMinute struct {
	at       int64
	Requests int
	Views    int
	Errors   int
	times    meterTimes
}

type MeterEvent struct {
	Seq     int    `json:"seq"`
	At      string `json:"at"`
	Kind    string `json:"kind"`
	Article string `json:"article,omitempty"`
	Status  int    `json:"status"`
	Took    int    `json:"ms"`
	Who     string `json:"who"`
}

// Hit is one answered request, already without anything that names a person.
type Hit struct {
	Kind, Article, From, Device string
	Status                      int
	Took                        time.Duration
	Page, Robot, Member         bool
}

func (s *Store) Meter() *Meter {
	m := &Meter{store: s, now: s.now, days: map[string]*MeterDay{}}
	directory, err := s.openReadingRoot()
	if err != nil {
		return m
	}
	defer directory.Close()
	if data, err := readResearchFile(directory, "meter.json", maxMeterBytes, true); err == nil {
		var kept struct {
			Since string               `json:"since"`
			Days  map[string]*MeterDay `json:"days"`
		}
		if json.Unmarshal(data, &kept) == nil {
			m.since = kept.Since
			for day, value := range kept.Days {
				if value != nil {
					m.days[day] = value
				}
			}
		}
	}
	return m
}

func bump(in *map[string]int, key string) {
	if key == "" {
		return
	}
	if *in == nil {
		*in = map[string]int{}
	}
	(*in)[key]++
}

func (m *Meter) Add(h Hit) {
	now := m.now().In(m.store.location)
	m.mu.Lock()
	defer m.mu.Unlock()
	day := now.Format("2006-01-02")
	d := m.days[day]
	if d == nil {
		d = &MeterDay{}
		m.days[day] = d
		if m.since == "" {
			m.since = now.Format(time.RFC3339)
		}
		oldest, short := now.AddDate(0, 0, -meterDays).Format("2006-01-02"), now.AddDate(0, 0, -meterArticles).Format("2006-01-02")
		for at, old := range m.days {
			if at < oldest {
				delete(m.days, at)
			} else if at < short {
				old.Articles = nil
			}
		}
	}
	minute := &m.minutes[now.Unix()/60%meterMinutes]
	if minute.at != now.Unix()/60 {
		*minute = MeterMinute{at: now.Unix() / 60}
	}
	d.Requests++
	minute.Requests++
	d.Times.add(h.Took)
	minute.times.add(h.Took)
	bump(&d.Kinds, h.Kind)
	who := "访客"
	switch {
	case h.Status >= 500:
		d.Errors++
		minute.Errors++
	case h.Status == 429:
		d.Limited++
	case h.Status == 404:
		d.Missing++
	case h.Status == 401 && h.Kind == "登录":
		d.Refused++
	}
	switch {
	case h.Member:
		who = "登录后"
	case h.Robot:
		who = "爬虫"
	}
	if h.Page && h.Status < 400 {
		switch {
		case h.Member:
			d.Members++
		case h.Robot:
			d.Robots++
		default:
			d.Views++
			minute.Views++
			d.Hours[now.Hour()]++
			bump(&d.From, h.From)
			bump(&d.Device, h.Device)
			if _, known := d.Articles[h.Article]; known || len(d.Articles) < meterDistinct {
				bump(&d.Articles, h.Article)
			}
		}
	}
	if h.Page || h.Status >= 400 {
		m.seq++
		m.events = append(m.events, MeterEvent{Seq: m.seq, At: now.Format(time.RFC3339), Kind: h.Kind, Article: h.Article, Status: h.Status, Took: int(h.Took.Milliseconds()), Who: who})
		if len(m.events) > meterEvents {
			m.events = append([]MeterEvent{}, m.events[len(m.events)-meterEvents:]...)
		}
	}
	m.dirty = true
	if m.timer == nil {
		m.timer = time.AfterFunc(time.Minute, m.Flush)
	}
}

func (m *Meter) Flush() {
	m.mu.Lock()
	m.timer = nil
	data, err := json.Marshal(map[string]any{"since": m.since, "days": m.days})
	dirty := m.dirty
	m.dirty = false
	m.mu.Unlock()
	if err == nil && dirty && len(data) <= maxMeterBytes {
		m.store.writeState("meter.json", data)
	}
}

type MeterPoint struct {
	Date     string  `json:"date"`
	Views    int     `json:"views"`
	Robots   int     `json:"robots"`
	Members  int     `json:"members"`
	Requests int     `json:"requests"`
	Errors   int     `json:"errors"`
	Missing  int     `json:"missing"`
	Limited  int     `json:"limited"`
	Refused  int     `json:"refused"`
	P50      float64 `json:"p50"`
	P95      float64 `json:"p95"`
}

// Series lists the last days, the oldest first; Since says when counting began.
func (m *Meter) Series(count int) (since string, points []MeterPoint) {
	now := m.now().In(m.store.location)
	m.mu.Lock()
	defer m.mu.Unlock()
	for back := count - 1; back >= 0; back-- {
		p := MeterPoint{Date: now.AddDate(0, 0, -back).Format("2006-01-02")}
		if d := m.days[p.Date]; d != nil {
			p.Views, p.Robots, p.Members, p.Requests, p.Errors = d.Views, d.Robots, d.Members, d.Requests, d.Errors
			p.Missing, p.Limited, p.Refused, p.P50, p.P95 = d.Missing, d.Limited, d.Refused, d.Times.share(0.5), d.Times.share(0.95)
		}
		points = append(points, p)
	}
	return m.since, points
}

// Totals adds up the named counts of the last days.
func (m *Meter) Totals(count int) (articles, from, device map[string]int) {
	now := m.now().In(m.store.location)
	articles, from, device = map[string]int{}, map[string]int{}, map[string]int{}
	m.mu.Lock()
	defer m.mu.Unlock()
	for back := 0; back < count; back++ {
		if d := m.days[now.AddDate(0, 0, -back).Format("2006-01-02")]; d != nil {
			for to, part := range map[*map[string]int]map[string]int{&articles: d.Articles, &from: d.From, &device: d.Device} {
				for name, n := range part {
					(*to)[name] += n
				}
			}
		}
	}
	return
}

// Week counts the opened pages by weekday (Monday first) and hour over four weeks.
func (m *Meter) Week() (cells [7][24]int) {
	now := m.now().In(m.store.location)
	m.mu.Lock()
	defer m.mu.Unlock()
	for back := 0; back < 28; back++ {
		day := now.AddDate(0, 0, -back)
		if d := m.days[day.Format("2006-01-02")]; d != nil {
			for hour, n := range d.Hours {
				cells[(int(day.Weekday())+6)%7][hour] += n
			}
		}
	}
	return
}

type MeterLive struct {
	Requests []int        `json:"requests"`
	Views    []int        `json:"views"`
	Errors   []int        `json:"errors"`
	Total    int          `json:"total"`
	Failed   int          `json:"failed"`
	P50      float64      `json:"p50"`
	P95      float64      `json:"p95"`
	Events   []MeterEvent `json:"events"`
}

// Live is the last hour, minute by minute, and what happened after an event.
func (m *Meter) Live(after int) MeterLive {
	now := m.now().Unix() / 60
	m.mu.Lock()
	defer m.mu.Unlock()
	out := MeterLive{Events: []MeterEvent{}}
	var times meterTimes
	for back := int64(meterMinutes - 1); back >= 0; back-- {
		minute := m.minutes[(now-back)%meterMinutes]
		if minute.at != now-back {
			minute = MeterMinute{}
		}
		out.Requests, out.Views, out.Errors = append(out.Requests, minute.Requests), append(out.Views, minute.Views), append(out.Errors, minute.Errors)
		out.Total += minute.Requests
		out.Failed += minute.Errors
		for i, n := range minute.times {
			times[i] += n
		}
	}
	out.P50, out.P95 = times.share(0.5), times.share(0.95)
	for _, e := range m.events {
		if e.Seq > after {
			out.Events = append(out.Events, e)
		}
	}
	return out
}
