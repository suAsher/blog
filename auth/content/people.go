package content

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"time"
)

// Person is whose record a request reads and writes. What one has read, kept
// and marked belongs to the account alone; the documents belong to the space.
type Person struct {
	// Key names the folder of the account. The first account of the space has
	// none: its record stays where it was when there was only one.
	Key string
	// Elder accounts were here when everything was still kept as one. What was
	// written then has no name on it and counts as theirs.
	Elder  bool
	Reader bool // sees published documents only
	// Everyone counts the whole space, for the board.
	Everyone bool
}

type personKey struct{}

func WithPerson(ctx context.Context, p Person) context.Context {
	return context.WithValue(ctx, personKey{}, p)
}

func person(r *http.Request) Person {
	if p, ok := r.Context().Value(personKey{}).(Person); ok {
		return p
	}
	return Person{Elder: true}
}

const peopleDirectory = "people"

type peopleIndex struct {
	SchemaVersion int `json:"schemaVersion"`
	// First is the account whose record stays in state/. It is written down, so
	// that removing an account never hands its record to the next one.
	First  string   `json:"first"`
	Elders []string `json:"elders"`
}

// openPersonRoot is state/ for the first account and state/people/<key>/ for
// every other. A folder is made when something is first written into it.
func (s *Store) openPersonRoot(key string, create bool) (*os.Root, error) {
	state, err := s.openReadingRoot()
	if err != nil || key == "" {
		return state, err
	}
	defer state.Close()
	if !documentID.MatchString(key) {
		return nil, bad(500, "账号标识无效。")
	}
	at := state
	leave := func() {
		if at != state {
			at.Close()
		}
	}
	for _, name := range []string{peopleDirectory, key} {
		if create {
			if err := at.Mkdir(name, 0o700); err != nil && !os.IsExist(err) {
				leave()
				return nil, bad(500, "无法建立个人记录目录。")
			}
		}
		info, err := at.Lstat(name)
		if os.IsNotExist(err) {
			leave()
			return nil, err
		}
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm()&0o077 != 0 {
			leave()
			return nil, bad(500, "个人记录目录不安全，请检查存储配置。")
		}
		next, err := at.OpenRoot(name)
		if err != nil {
			leave()
			return nil, bad(500, "个人记录目录暂时无法打开。")
		}
		leave()
		at = next
	}
	return at, nil
}

// SharePast runs once, when an installation first keeps a record for each
// account. The administrators who worked with the common record keep a copy of
// it, so nobody loses anything; every other account begins with an empty one.
// It answers which account is the first and which ones are elders.
func (s *Store) SharePast(first string, elders []string) (string, map[string]bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if index, err := s.peopleLocked(); err != nil || index != nil {
		if err != nil {
			return "", nil, err
		}
		return index.First, index.elders(), nil
	}
	reading, err := s.loadReadingLocked("")
	if err != nil {
		return "", nil, err
	}
	research, err := s.loadResearchLocked("")
	if err != nil {
		return "", nil, err
	}
	learning, err := s.loadLearningLocked()
	if err != nil {
		return "", nil, err
	}
	done := practiceFile{SchemaVersion: 1, Done: map[string]bool{}}
	for _, path := range learning.Paths {
		for _, chapter := range path.Chapters {
			if chapter.Practiced {
				done.Done[chapter.ID] = true
			}
		}
	}
	for _, key := range elders {
		if len(done.Done) > 0 {
			if err := s.savePracticeLocked(key, done); err != nil {
				return "", nil, err
			}
		}
		if err := s.saveReadingLocked(key, reading); err != nil {
			return "", nil, err
		}
		own := newResearchFile()
		own.Annotations = research.Annotations
		if err := s.saveResearchLocked(key, own); err != nil {
			return "", nil, err
		}
	}
	index := &peopleIndex{1, first, append([]string{}, elders...)}
	data, _ := json.Marshal(index)
	if err := s.replaceFieldLocked("people.json", data); err != nil {
		return "", nil, err
	}
	return first, index.elders(), nil
}

func (index *peopleIndex) elders() map[string]bool {
	out := map[string]bool{"": true}
	for _, key := range index.Elders {
		out[key] = true
	}
	return out
}

func (s *Store) peopleLocked() (*peopleIndex, error) {
	state, err := s.openReadingRoot()
	if err != nil {
		return nil, err
	}
	defer state.Close()
	data, err := readResearchFile(state, "people.json", 64<<10, true)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	index := &peopleIndex{}
	if json.Unmarshal(data, index) != nil || index.SchemaVersion != 1 {
		return nil, bad(500, "账号记录索引格式异常，请检查备份。")
	}
	return index, nil
}

// hands says who made a document and who worked on it since. Only what
// happened after accounts were kept apart is known; the documents themselves
// carry no names, so an older program still reads them.
type hands struct {
	By    *string          `json:"by,omitempty"`
	Edits map[string]int64 `json:"edits"`
}

type handsFile struct {
	SchemaVersion int                        `json:"schemaVersion"`
	Documents     map[string]*hands          `json:"documents"`
	Days          map[string]map[string]bool `json:"days"` // of writing, by account
}

const maxHandsBytes = 4 << 20

func (s *Store) handsLocked() *handsFile {
	file := &handsFile{SchemaVersion: 1, Documents: map[string]*hands{}, Days: map[string]map[string]bool{}}
	state, err := s.openReadingRoot()
	if err != nil {
		return file
	}
	defer state.Close()
	if data, err := readResearchFile(state, "authors.json", maxHandsBytes, true); err == nil {
		_ = json.Unmarshal(data, file)
		if file.Documents == nil {
			file.Documents = map[string]*hands{}
		}
		if file.Days == nil {
			file.Days = map[string]map[string]bool{}
		}
	}
	return file
}

// signed notes who has just written. Losing this note never loses writing, so
// a failure here is not reported as one.
func (s *Store) signed(p Person, ids []string, made bool) {
	if len(ids) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	file, now := s.handsLocked(), s.now()
	for _, id := range ids {
		one := file.Documents[id]
		if one == nil {
			one = &hands{Edits: map[string]int64{}}
			file.Documents[id] = one
		}
		if one.Edits == nil {
			one.Edits = map[string]int64{}
		}
		if made {
			key := p.Key
			one.By = &key
		}
		one.Edits[p.Key] = now.UnixMilli()
	}
	if file.Days[p.Key] == nil {
		file.Days[p.Key] = map[string]bool{}
	}
	file.Days[p.Key][now.In(s.location).Format(time.DateOnly)] = true
	if data, err := json.Marshal(file); err == nil && len(data) <= maxHandsBytes {
		_ = s.replaceFieldLocked("authors.json", data)
	}
}

// mine says whether a document is one's own work.
func (f *handsFile) mine(id string, p Person) bool {
	if p.Everyone {
		return true
	}
	one := f.Documents[id]
	if one == nil {
		return p.Elder
	}
	if one.By != nil {
		return *one.By == p.Key || one.Edits[p.Key] > 0
	}
	return p.Elder || one.Edits[p.Key] > 0
}
