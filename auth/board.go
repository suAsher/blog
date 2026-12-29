package main

import (
	"net/http"
	"slices"
	"sort"
	"strconv"
	"sync"
	"time"

	"asher.space/auth/content"
)

// boardAPI answers the owner's board: /api/board is the wide picture and is
// asked for once a minute, /api/board/live the last hour and every few seconds.
// authorizeAPI has already turned away everyone but an administrator.
type boardAPI struct {
	server    *authServer
	store     *content.Store
	directory *directoryAPI
	machine   *machine

	mu     sync.Mutex
	kept   map[string]any
	titles map[string]string // also of articles outside the directory
	asked  time.Time
}

const boardTTL = 20 * time.Second

type boardArticle struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Place string `json:"place"`
	Views int    `json:"views"`
}

type boardChapter struct {
	Key      string `json:"key"`
	Title    string `json:"title"`
	Hue      int    `json:"hue"`
	Articles int    `json:"articles"`
	Views    int    `json:"views"`
}

func (b *boardAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/api/board":
		data, err := b.wide()
		if err != nil {
			respondCode(w, http.StatusServiceUnavailable, "", "大盘暂时读不到文章数据，请稍后重试。")
			return
		}
		respond(w, 200, map[string]any{"ok": true, "data": data})
	case "/api/board/live":
		after, _ := strconv.Atoi(r.URL.Query().Get("after"))
		live := b.server.meter.Live(after)
		places, titles := b.names()
		events := []map[string]any{}
		for _, e := range live.Events {
			events = append(events, map[string]any{"seq": e.Seq, "at": e.At, "kind": e.Kind, "status": e.Status, "ms": e.Took, "who": e.Who,
				"title": titles[e.Article], "article": e.Article, "chapter": places[e.Article]})
		}
		b.server.mu.Lock()
		sessions := 0
		for _, entry := range b.server.sessions {
			if b.server.now().Before(entry.expiry) {
				sessions++
			}
		}
		b.server.mu.Unlock()
		respond(w, 200, map[string]any{"ok": true, "data": map[string]any{"now": time.Now().UTC().Format(time.RFC3339), "requests": live.Requests, "views": live.Views, "errors": live.Errors,
			"total": live.Total, "failed": live.Failed, "p50": live.P50, "p95": live.P95, "events": events, "machine": b.machine.state(), "sessions": sessions}})
	default:
		respondCode(w, http.StatusNotFound, "", "页面不存在。")
	}
}

// names gives every published article its title and its chapter.
func (b *boardAPI) names() (places, titles map[string]string) {
	places, titles = map[string]string{}, map[string]string{}
	b.mu.Lock()
	for id, title := range b.titles {
		titles[id] = title
	}
	b.mu.Unlock()
	c, err := b.directory.catalog()
	if err != nil {
		return
	}
	for _, chapter := range c.Chapters {
		for _, section := range chapter.Sections {
			for _, a := range section.Articles {
				places[a.ID], titles[a.ID] = chapter.Key, a.Title
			}
		}
	}
	return
}

func (b *boardAPI) wide() (map[string]any, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.kept != nil && time.Since(b.asked) < boardTTL {
		return b.kept, nil
	}
	index, err := b.store.BuildPublishedIndex()
	if err != nil {
		return nil, err
	}
	desk, err := b.store.Dashboard(content.Person{Everyone: true})
	if err != nil {
		return nil, err
	}
	c, err := b.directory.catalog()
	if err != nil {
		return nil, err
	}
	public, err := b.store.BuildPublicIndex()
	if err != nil {
		return nil, err
	}
	titles, published := map[string]string{}, map[string]int{}
	for _, d := range index.Documents {
		titles[d.ID] = d.Title
		if at, err := time.Parse(time.RFC3339Nano, d.PublishedAt); err == nil {
			published[at.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02")]++
		}
	}
	since, days := b.server.meter.Series(60)
	ranges := map[string]any{}
	chapters := map[string][]boardChapter{}
	for _, span := range []int{1, 7, 30} {
		articles, from, device := b.server.meter.Totals(span)
		top, reads := []boardArticle{}, map[string]int{}
		for id, n := range articles {
			row := boardArticle{ID: id, Title: titles[id], Views: n}
			if p := c.Place(id); p != nil {
				row.Place = p.Chapter.Title
				reads[p.Chapter.Key] += n
			}
			if row.Title != "" {
				top = append(top, row)
			}
		}
		sort.Slice(top, func(i, j int) bool {
			return top[i].Views > top[j].Views || top[i].Views == top[j].Views && top[i].Title < top[j].Title
		})
		key := strconv.Itoa(span)
		ranges[key] = map[string]any{"articles": top[:min(len(top), 8)], "opened": len(top), "from": from, "device": device}
		for _, ch := range c.Numbered() {
			chapters[key] = append(chapters[key], boardChapter{ch.Key, ch.Title, c.Hue(ch.Key), ch.Texts, reads[ch.Key]})
		}
	}
	growth := []map[string]any{}
	for day, n := range published {
		growth = append(growth, map[string]any{"date": day, "count": n})
	}
	slices.SortFunc(growth, func(a, b map[string]any) int {
		if a["date"].(string) < b["date"].(string) {
			return -1
		}
		return 1
	})
	accounts := 0
	for _, a := range b.server.users.List() {
		if !a.Disabled {
			accounts++
		}
	}
	kinds := map[string]int{}
	for _, p := range c.Problems {
		// A guide may be left out of the index on purpose; the desk's own check names it.
		if p.Kind != "没有用到的导读" {
			kinds[p.Kind]++
		}
	}
	usage := []content.UsageRow{}
	if b.directory.usage != nil {
		usage = b.directory.usage.Rows()
	}
	b.asked, b.titles = time.Now(), titles
	b.kept = map[string]any{"since": since, "days": days, "ranges": ranges, "chapters": chapters, "week": b.server.meter.Week(),
		"content": map[string]any{"public": len(public.Documents), "published": desk.Stats.Published, "draft": desk.Stats.Draft, "trash": desk.Stats.Trash, "chapters": len(c.Chapters)},
		"growth":  growth, "activity": desk.Activity, "streak": desk.Streak, "problems": kinds, "accounts": accounts, "usage": usage}
	return b.kept, nil
}
