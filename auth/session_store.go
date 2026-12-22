package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"time"
)

const (
	maxSessions      = 256
	longestSession   = 7 * 24 * time.Hour
	maxSessionsBytes = 1 << 20
)

// storedSession identifies a session by the SHA-256 of its random token. The
// token itself exists only in the visitor's cookie, so a copy of this file
// cannot be used to sign in.
type storedSession struct {
	Key    string    `json:"key"`
	User   string    `json:"user"`
	Expiry time.Time `json:"expiry"`
}

// openSessions keeps sign-ins across restarts. A missing or damaged file only
// means signing in again, so it never stops the service.
func (s *authServer) openSessions(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sessionPath = path
	stored, err := readSessions(path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			log.Print("saved sessions are unreadable; everyone signs in again")
		}
		return
	}
	now := s.now()
	for _, entry := range stored {
		key, err := hex.DecodeString(entry.Key)
		if err != nil || len(key) != 32 || entry.User == "" || len(s.sessions) >= maxSessions ||
			!now.Before(entry.Expiry) || entry.Expiry.After(now.Add(longestSession)) {
			continue
		}
		s.sessions[[32]byte(key)] = session{user: entry.User, expiry: entry.Expiry}
	}
}

func readSessions(path string) ([]storedSession, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 || info.Size() > maxSessionsBytes {
		return nil, errors.New("unsafe session file")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, maxSessionsBytes))
	if err != nil {
		return nil, err
	}
	var content struct {
		Sessions []storedSession `json:"sessions"`
	}
	if err := json.Unmarshal(raw, &content); err != nil {
		return nil, err
	}
	return content.Sessions, nil
}

// persistSessionsLocked runs after every sign-in and sign-out. If it cannot
// write, it removes the previous file: a revoked session must not return after
// a restart, while losing the others only means signing in again.
func (s *authServer) persistSessionsLocked() {
	if s.sessionPath == "" {
		return
	}
	stored := make([]storedSession, 0, len(s.sessions))
	for key, entry := range s.sessions {
		stored = append(stored, storedSession{Key: hex.EncodeToString(key[:]), User: entry.user, Expiry: entry.expiry.UTC()})
	}
	data, err := json.Marshal(struct {
		Sessions []storedSession `json:"sessions"`
	}{stored})
	if err == nil {
		err = writePrivateFile(s.sessionPath, data)
	}
	if err == nil {
		return
	}
	log.Print("sessions could not be saved; a restart will require signing in again")
	if err := os.Remove(s.sessionPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Print("the outdated session file could not be removed; delete accounts/sessions.json manually")
	}
}

// writePrivateFile replaces a file atomically with owner-only permissions.
func writePrivateFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+"-*")
	if err != nil {
		return err
	}
	name := temp.Name()
	defer os.Remove(name)
	if err := temp.Chmod(0o600); err != nil {
		temp.Close()
		return err
	}
	if _, err := temp.Write(data); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Sync(); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}
