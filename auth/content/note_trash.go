package content

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"sort"
	"time"
)

// A deleted mark is kept for a month, for the account that made it. It stands
// in a file of its own, so the marks keep the form an older program reads.
type trashedNote struct {
	Annotation
	DeletedAt string `json:"deletedAt"`
}

type noteTrash struct {
	SchemaVersion int                    `json:"schemaVersion"`
	Notes         map[string]trashedNote `json:"notes"`
}

const (
	noteTrashName = "notes-trash.json"
	noteTrashDays = 30
	noteTrashMost = 500
)

func (s *Store) noteTrashLocked(who string) (noteTrash, error) {
	file := noteTrash{SchemaVersion: 1, Notes: map[string]trashedNote{}}
	directory, err := s.openPersonRoot(who, false)
	if os.IsNotExist(err) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	defer directory.Close()
	data, err := readResearchFile(directory, noteTrashName, maxResearchBytes, true)
	if os.IsNotExist(err) {
		return file, nil
	}
	if err != nil {
		return file, err
	}
	if json.Unmarshal(data, &file) != nil || file.SchemaVersion != 1 || file.Notes == nil {
		return file, bad(500, "批注回收站格式异常，请检查备份。")
	}
	limit := s.now().AddDate(0, 0, -noteTrashDays)
	for id, one := range file.Notes {
		if at, err := time.Parse(time.RFC3339Nano, one.DeletedAt); err != nil || at.Before(limit) {
			delete(file.Notes, id)
		}
	}
	return file, nil
}

func (s *Store) saveNoteTrashLocked(who string, file noteTrash) error {
	if len(file.Notes) > noteTrashMost {
		all := sortedTrash(file)
		for _, one := range all[noteTrashMost:] {
			delete(file.Notes, one.ID)
		}
	}
	data, err := json.Marshal(file)
	if err != nil || len(data) > maxResearchBytes {
		return bad(413, "批注回收站已满，请先清空。")
	}
	return s.replacePersonal(who, noteTrashName, data)
}

func sortedTrash(file noteTrash) []trashedNote {
	out := []trashedNote{}
	for _, one := range file.Notes {
		out = append(out, one)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].DeletedAt != out[j].DeletedAt {
			return out[i].DeletedAt > out[j].DeletedAt
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// trashNoteLocked is written before the mark is taken away: if the second step
// fails, it is there twice rather than not at all.
func (s *Store) trashNoteLocked(who string, a Annotation) error {
	file, err := s.noteTrashLocked(who)
	if err != nil {
		return err
	}
	file.Notes[a.ID] = trashedNote{a, s.now().UTC().Format(time.RFC3339Nano)}
	return s.saveNoteTrashLocked(who, file)
}

func (s *Store) trashedNotes(who Person) ([]trashedNote, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	file, err := s.noteTrashLocked(who.Key)
	if err != nil {
		return nil, err
	}
	state, err := s.loadResearchLocked(who.Key)
	if err != nil {
		return nil, err
	}
	out := []trashedNote{}
	for _, one := range sortedTrash(file) {
		if _, back := state.Annotations[one.ID]; back {
			continue
		}
		d, err := s.searchRecordLocked(one.DocumentID, false, false)
		if err == nil && d.status != "trash" && (!who.Reader || d.status == "published" && d.published != nil) {
			out = append(out, one)
		}
	}
	return out, nil
}

func (s *Store) restoreNote(who Person, id string) (Annotation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := s.noteTrashLocked(who.Key)
	if err != nil {
		return Annotation{}, err
	}
	state, err := s.loadResearchLocked(who.Key)
	if err != nil {
		return Annotation{}, err
	}
	if a, back := state.Annotations[id]; back {
		return a, nil // asked twice
	}
	one, exists := file.Notes[id]
	if !exists {
		return Annotation{}, bad(404, "这条批注已不在回收站里。")
	}
	if err := s.researchDocumentLocked(one.DocumentID, who.Reader); err != nil {
		return Annotation{}, err
	}
	count := 0
	for _, a := range state.Annotations {
		if a.DocumentID == one.DocumentID {
			count++
		}
	}
	if len(state.Annotations) >= maxAnnotations || count >= maxDocumentAnnotations || one.Version >= maxSafeRevision {
		return Annotation{}, bad(413, "批注数量已达预算，请先整理现有批注。")
	}
	a := one.Annotation
	// Another device may still hold the version that was deleted.
	a.Version++
	a.UpdatedAt = s.now().UTC().Format(time.RFC3339Nano)
	state.Annotations[id] = a
	if err := s.saveResearchLocked(who.Key, state); err != nil {
		return Annotation{}, err
	}
	delete(file.Notes, id)
	return a, s.saveNoteTrashLocked(who.Key, file)
}

func (s *Store) emptyNoteTrash(who string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.saveNoteTrashLocked(who, noteTrash{SchemaVersion: 1, Notes: map[string]trashedNote{}})
}

func (h *handler) noteTrash(w http.ResponseWriter, r *http.Request) {
	who := person(r)
	switch r.Method {
	case "GET", "HEAD":
		notes, err := h.store.trashedNotes(who)
		if err != nil {
			respondError(w, err)
			return
		}
		respond(w, 200, map[string]any{"notes": notes, "days": noteTrashDays})
	case "DELETE":
		if err := h.store.emptyNoteTrash(who.Key); err != nil {
			respondError(w, err)
			return
		}
		respond(w, 200, map[string]bool{"deleted": true})
	default:
		method(w, "GET, HEAD, DELETE")
	}
}

// pulse tells an open page whether anything of the account has changed since
// it last looked, without sending the record itself.
func (h *handler) pulse(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" {
		method(w, "GET, HEAD")
		return
	}
	mark, err := h.store.pulseOf(person(r).Key)
	if err != nil {
		respondError(w, err)
		return
	}
	respond(w, 200, map[string]string{"mark": mark})
}

func (s *Store) pulseOf(who string) (string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	sum := sha256.New()
	directory, err := s.openPersonRoot(who, false)
	if err != nil && !os.IsNotExist(err) {
		return "", err
	}
	if err == nil {
		defer directory.Close()
		for _, name := range []string{"reading.json", "research.json", visitsName, noteTrashName} {
			if info, err := directory.Lstat(name); err == nil {
				fmt.Fprintf(sum, "%s %d %d\n", name, info.Size(), info.ModTime().UnixNano())
			}
		}
	}
	return hex.EncodeToString(sum.Sum(nil)[:8]), nil
}
