package catalog

import (
	"net/url"
	"sort"
	"strings"
)

const tagLeast = 3 // articles a tag needs to stand in the list

type Tag struct {
	Name  string
	Count int
}

// Query is the name as a part of an address.
func (t Tag) Query() string { return url.QueryEscape(t.Name) }

// Tags lists what several articles share, the commonest first. Two spellings
// that differ only in their capitals are one tag.
func (c *Catalog) Tags() []Tag {
	counts, names := map[string]int{}, map[string]map[string]int{}
	for id, a := range c.articles {
		if c.places[id] == nil {
			continue
		}
		seen := map[string]bool{}
		for _, t := range a.Tags {
			t = strings.TrimSpace(t)
			key := strings.ToLower(t)
			if key == "" || seen[key] {
				continue
			}
			seen[key] = true
			counts[key]++
			if names[key] == nil {
				names[key] = map[string]int{}
			}
			names[key][t]++
		}
	}
	var out []Tag
	for key, n := range counts {
		if n < tagLeast {
			continue
		}
		best := ""
		for name, times := range names[key] {
			if best == "" || times > names[key][best] || times == names[key][best] && name < best {
				best = name
			}
		}
		out = append(out, Tag{best, n})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Count > out[j].Count || out[i].Count == out[j].Count && out[i].Name < out[j].Name
	})
	return out
}
