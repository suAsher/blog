package content

import (
	"encoding/json"
	"net/http"
	"os"
	"time"
)

// The routes belong to the space; having done an exercise belongs to whoever
// did it. The first account's marks stand in the routes themselves, as always;
// those of every other account are kept beside its reading record.
type practiceFile struct {
	SchemaVersion int             `json:"schemaVersion"`
	Done          map[string]bool `json:"done"` // by chapter
}

const practiceName = "practice.json"

func (s *Store) practiceLocked(who string) (practiceFile, error) {
	file := practiceFile{SchemaVersion: 1, Done: map[string]bool{}}
	directory, err := s.openPersonRoot(who, false)
	if os.IsNotExist(err) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	defer directory.Close()
	data, err := readResearchFile(directory, practiceName, 1<<20, true)
	if os.IsNotExist(err) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	if json.Unmarshal(data, &file) != nil || file.SchemaVersion != 1 || file.Done == nil {
		return file, bad(500, "实践记录格式异常，请检查备份。")
	}
	return file, nil
}

func (s *Store) savePracticeLocked(who string, file practiceFile) error {
	data, err := json.Marshal(file)
	if err != nil || len(data) > 1<<20 {
		return bad(413, "实践记录过大。")
	}
	return s.replacePersonal(who, practiceName, data)
}

// forPerson is a route as one account sees it: with its own marks, and for a
// reader without anything that has not been published.
func (s *Store) forPerson(p Person, paths ...LearningPath) ([]LearningPath, error) {
	if p.Key == "" && !p.Reader {
		return paths, nil
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	done, err := s.practiceLocked(p.Key)
	if err != nil {
		return nil, err
	}
	open := map[string]bool{}
	published := func(ids []string) []string {
		out := []string{}
		for _, id := range ids {
			ok, checked := open[id]
			if !checked {
				d, err := s.searchRecordLocked(id, false, false)
				ok = err == nil && d.status == "published" && d.published != nil
				open[id] = ok
			}
			if ok {
				out = append(out, id)
			}
		}
		return out
	}
	out := make([]LearningPath, len(paths))
	for i, path := range paths {
		path.Chapters = append([]LearningChapter{}, path.Chapters...)
		for j := range path.Chapters {
			chapter := &path.Chapters[j]
			chapter.Practiced = done.Done[chapter.ID]
			if p.Reader {
				chapter.DocumentIDs, chapter.PracticeDocumentIDs = published(chapter.DocumentIDs), nil
			}
		}
		if p.Reader {
			path.CreationKey = ""
		}
		out[i] = path
	}
	return out, nil
}

// practiced keeps one's own marks out of the common route.
func (s *Store) practiced(p Person, marks map[string]bool) error {
	if len(marks) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := s.practiceLocked(p.Key)
	if err != nil {
		return err
	}
	changed := false
	for chapter, done := range marks {
		if file.Done[chapter] != done {
			changed = true
		}
		if done {
			file.Done[chapter] = true
		} else {
			delete(file.Done, chapter)
		}
	}
	if !changed {
		return nil
	}
	return s.savePracticeLocked(p.Key, file)
}

// ownMarks takes the marks of an account out of what it sends for a route.
func ownMarks(p Person, input *learningRequest) map[string]bool {
	if p.Key == "" {
		return nil
	}
	marks := map[string]bool{}
	for i := range input.Chapters {
		if done := input.Chapters[i].Practiced; done != nil {
			marks[input.Chapters[i].ID], input.Chapters[i].Practiced = *done, nil
		}
	}
	return marks
}

// learningPractice marks one exercise for the account that asks. It is the only
// thing a reader may change about a route, and it changes the route for nobody.
func (h *handler) learningPractice(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != "PUT" {
		method(w, "PUT")
		return
	}
	var input struct {
		ChapterID string `json:"chapterId"`
		Practiced bool   `json:"practiced"`
	}
	if err := decodeResearch(w, r, &input, 1024); err != nil {
		respondError(w, err)
		return
	}
	who := person(r)
	path, err := h.store.getLearning(id)
	if err == nil {
		known := false
		for _, chapter := range path.Chapters {
			known = known || chapter.ID == input.ChapterID
		}
		if !known {
			err = bad(404, "这一章不存在，路线可能已经更新。")
		}
	}
	if err == nil && who.Key == "" {
		path, err = h.store.practicedHere(id, input.ChapterID, input.Practiced)
	} else if err == nil {
		err = h.store.practiced(who, map[string]bool{input.ChapterID: input.Practiced})
	}
	if err != nil {
		respondError(w, err)
		return
	}
	h.answerPath(w, r, 200, path)
}

func (h *handler) answerPath(w http.ResponseWriter, r *http.Request, status int, path LearningPath) {
	own, err := h.store.forPerson(person(r), path)
	if err != nil {
		respondError(w, err)
		return
	}
	respond(w, status, own[0])
}

// practicedHere marks an exercise of the first account, whose marks stand in
// the route itself.
func (s *Store) practicedHere(id, chapter string, done bool) (LearningPath, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state, err := s.loadLearningLocked()
	if err != nil {
		return LearningPath{}, err
	}
	path, exists := state.Paths[id]
	if !exists || path.Version == maxSafeRevision {
		return LearningPath{}, bad(404, "路线不存在。")
	}
	path.Chapters = append([]LearningChapter{}, path.Chapters...)
	for i := range path.Chapters {
		if path.Chapters[i].ID == chapter && path.Chapters[i].Practiced != done {
			path.Chapters[i].Practiced = done
			path.Version++
			path.UpdatedAt = s.now().UTC().Format(time.RFC3339Nano)
			state.Paths[id] = path
			return path, s.saveLearningLocked(state)
		}
	}
	return path, nil
}
