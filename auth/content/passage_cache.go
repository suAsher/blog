package content

import (
	"container/list"
	"sync"
)

// Around 40 KiB per article in practice; room for some 600 of them.
const passageCacheBudget int64 = 24 << 20

type passageCacheEntry struct {
	key   string
	value passageIndex
	size  int64
	scan  uint64
}

// Content-addressed indexes never contain document identity or working state.
// Every query first revalidates the current published record in searchCache;
// old indexes can remain bounded in LRU without exposing withdrawn snapshots.
// Store.mu precedes this mutex. Returned indexes are immutable.
type passageCache struct {
	mu           sync.Mutex
	entries      map[string]*list.Element
	order        *list.List
	bytes, limit int64
	scans        uint64
}

func newPassageCache(limit int64) *passageCache {
	return &passageCache{entries: map[string]*list.Element{}, order: list.New(), limit: limit}
}

// begin numbers one search, which walks every candidate in the same order.
func (cache *passageCache) begin() uint64 {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	cache.scans++
	return cache.scans
}

// Strings and heading trails that blocks share are charged once.
func passageIndexBytes(index passageIndex) int64 {
	size := int64(512 + len(index.revision))
	var trail []Heading
	for _, block := range index.blocks {
		size += int64(128 + len(block.anchor) + len(block.text))
		if block.indexed != block.text {
			size += int64(len(block.indexed))
		}
		if len(block.headings) == 0 || len(trail) > 0 && &trail[0] == &block.headings[0] {
			continue
		}
		trail = block.headings
		for _, heading := range trail {
			size += int64(64 + len(heading.Slug) + len(heading.Text))
		}
	}
	return size
}

func (cache *passageCache) get(source string, scan uint64) passageIndex {
	key := passageRevision(source)
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if element := cache.entries[key]; element != nil {
		entry := element.Value.(passageCacheEntry)
		entry.scan = max(entry.scan, scan)
		element.Value = entry
		cache.order.MoveToFront(element)
		return entry.value
	}
	value := buildPassageIndex(source)
	size := passageIndexBytes(value)
	if size > cache.limit {
		return value
	}
	for cache.bytes+size > cache.limit && cache.order.Len() > 0 {
		last := cache.order.Back()
		entry := last.Value.(passageCacheEntry)
		// Dropping what this search just used would leave the next one, walking
		// in the same order, without a single hit. Keep those and skip this one.
		if entry.scan >= scan {
			return value
		}
		delete(cache.entries, entry.key)
		cache.bytes -= entry.size
		cache.order.Remove(last)
	}
	element := cache.order.PushFront(passageCacheEntry{key, value, size, scan})
	cache.entries[key] = element
	cache.bytes += size
	return value
}
