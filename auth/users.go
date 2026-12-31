package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// Roles share one knowledge space and differ only in what they may do with it.
const (
	roleAdmin  = "admin"  // everything, including account management
	roleEditor = "editor" // write, publish and organise documents
	roleReader = "reader" // read published documents only
)

const (
	passwordIterations = 600000
	minPasswordBytes   = 10
	maxPasswordBytes   = 1024
	maxUsers           = 200
)

func validRole(role string) bool {
	return role == roleAdmin || role == roleEditor || role == roleReader
}

// account is the persisted record. Only the PBKDF2 verifier is stored.
type account struct {
	ID         string    `json:"id"`
	Username   string    `json:"username"`
	Role       string    `json:"role"`
	Salt       []byte    `json:"salt"`
	Hash       []byte    `json:"password_hash"`
	Iterations int       `json:"iterations"`
	Disabled   bool      `json:"disabled,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// publicAccount is what the API returns: never salts or hashes.
type publicAccount struct {
	ID        string    `json:"id"`
	Username  string    `json:"username"`
	Role      string    `json:"role"`
	Disabled  bool      `json:"disabled"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (a account) public() publicAccount {
	return publicAccount{ID: a.ID, Username: a.Username, Role: a.Role, Disabled: a.Disabled, CreatedAt: a.CreatedAt, UpdatedAt: a.UpdatedAt}
}

type accountError struct {
	Status  int
	Code    string
	Message string
}

func (e *accountError) Error() string { return e.Message }

func accountFail(status int, code, message string) error {
	return &accountError{Status: status, Code: code, Message: message}
}

type userStore struct {
	mu       sync.RWMutex
	path     string
	accounts []account
	now      func() time.Time
	// dummy keeps unknown-username logins as slow as real ones.
	dummy account
}

// openUserStore loads the account file, creating it from the legacy
// single-account verifier on first start so the existing login keeps working
// and becomes the first administrator.
func openUserStore(path string, legacy credentials) (*userStore, error) {
	s := &userStore{path: path, now: time.Now}
	s.dummy = account{Salt: make([]byte, 32), Hash: make([]byte, 32), Iterations: passwordIterations}
	if _, err := rand.Read(s.dummy.Salt); err != nil {
		return nil, err
	}
	var raw []byte
	err := error(os.ErrNotExist)
	if path != "" {
		raw, err = os.ReadFile(path)
	}
	switch {
	case err == nil:
		var file struct {
			Accounts []account `json:"accounts"`
		}
		if json.Unmarshal(raw, &file) != nil {
			return nil, errors.New("account file is invalid")
		}
		for _, a := range file.Accounts {
			if a.ID == "" || !validRole(a.Role) || len(a.Salt) < 16 || len(a.Hash) != 32 ||
				a.Iterations < passwordIterations || a.Iterations > 2000000 || validUsername(a.Username) != nil {
				return nil, errors.New("account file is invalid")
			}
		}
		s.accounts = file.Accounts
		if s.enabledAdminsLocked() == 0 {
			return nil, errors.New("account file has no enabled administrator")
		}
		return s, nil
	case errors.Is(err, os.ErrNotExist):
		if legacy.username == "" {
			return nil, errors.New("no accounts and no legacy credentials")
		}
		now := s.now().UTC()
		s.accounts = []account{{ID: newAccountID(), Username: legacy.username, Role: roleAdmin,
			Salt: legacy.salt, Hash: legacy.hash, Iterations: legacy.iterations, CreatedAt: now, UpdatedAt: now}}
		if err := s.saveLocked(); err != nil {
			return nil, err
		}
		return s, nil
	default:
		return nil, err
	}
}

func newAccountID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}

func validUsername(name string) error {
	if name != strings.TrimSpace(name) || name == "" || utf8.RuneCountInString(name) > 64 || len(name) > 128 {
		return accountFail(400, "INVALID_USERNAME", "账号名应为 1 至 64 个字符，且首尾不能有空格。")
	}
	for _, r := range name {
		if unicode.IsControl(r) || r == ':' || unicode.IsSpace(r) {
			return accountFail(400, "INVALID_USERNAME", "账号名不能包含空格、冒号或控制字符。")
		}
	}
	return nil
}

func validPassword(password string) error {
	if len(password) < minPasswordBytes || len(password) > maxPasswordBytes {
		return accountFail(400, "WEAK_PASSWORD", "密码至少 10 个字符。")
	}
	return nil
}

func derive(password string, salt []byte, iterations int) []byte {
	hash, err := pbkdf2.Key(sha256.New, password, salt, iterations, 32)
	if err != nil {
		return nil
	}
	return hash
}

func newVerifier(password string) (salt, hash []byte, err error) {
	salt = make([]byte, 32)
	if _, err = rand.Read(salt); err != nil {
		return nil, nil, err
	}
	return salt, derive(password, salt, passwordIterations), nil
}

func (a account) verifies(password string) bool {
	hash := derive(password, a.Salt, a.Iterations)
	return hash != nil && subtle.ConstantTimeCompare(hash, a.Hash) == 1
}

// Authenticate returns the enabled account matching the credentials. Usernames
// are matched case-insensitively; unknown names still pay the full PBKDF2 cost.
func (s *userStore) Authenticate(username, password string) (publicAccount, bool) {
	s.mu.RLock()
	candidate, found := s.byNameLocked(username)
	s.mu.RUnlock()
	if !found {
		s.dummy.verifies(password)
		return publicAccount{}, false
	}
	if !candidate.verifies(password) || candidate.Disabled {
		return publicAccount{}, false
	}
	return candidate.public(), true
}

// Lookup returns the current state of an account, so role changes and
// disabling take effect on the very next request.
func (s *userStore) Lookup(id string) (publicAccount, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, a := range s.accounts {
		if a.ID == id {
			return a.public(), !a.Disabled
		}
	}
	return publicAccount{}, false
}

// Oldest is the account the space began with.
func (s *userStore) Oldest() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, at := "", time.Time{}
	for _, a := range s.accounts {
		if id == "" || a.CreatedAt.Before(at) {
			id, at = a.ID, a.CreatedAt
		}
	}
	return id
}

func (s *userStore) List() []publicAccount {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := make([]publicAccount, 0, len(s.accounts))
	for _, a := range s.accounts {
		result = append(result, a.public())
	}
	sort.SliceStable(result, func(i, j int) bool { return result[i].CreatedAt.Before(result[j].CreatedAt) })
	return result
}

func (s *userStore) Create(username, role, password string) (publicAccount, error) {
	if err := validUsername(username); err != nil {
		return publicAccount{}, err
	}
	if !validRole(role) {
		return publicAccount{}, accountFail(400, "INVALID_ROLE", "角色无效。")
	}
	if err := validPassword(password); err != nil {
		return publicAccount{}, err
	}
	salt, hash, err := newVerifier(password)
	if err != nil {
		return publicAccount{}, err
	}
	return s.append(account{Username: username, Role: role, Salt: salt, Hash: hash, Iterations: passwordIterations})
}

// Named says whether a name is taken.
func (s *userStore) Named(username string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	_, taken := s.byNameLocked(username)
	return taken
}

// Adopt makes an account of a request that carries its own verifier.
func (s *userStore) Adopt(username, role string, salt, hash []byte, iterations int) (publicAccount, error) {
	if err := validUsername(username); err != nil {
		return publicAccount{}, err
	}
	if !validRole(role) || len(salt) < 16 || len(hash) != 32 || iterations < passwordIterations {
		return publicAccount{}, accountFail(400, "INVALID_REQUEST", "这个申请不完整，请对方重新申请。")
	}
	return s.append(account{Username: username, Role: role, Salt: salt, Hash: hash, Iterations: iterations})
}

// append adds a finished account under a new number.
func (s *userStore) append(created account) (publicAccount, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.byNameLocked(created.Username); exists {
		return publicAccount{}, accountFail(409, "USERNAME_TAKEN", "该账号名已存在。")
	}
	if len(s.accounts) >= maxUsers {
		return publicAccount{}, accountFail(409, "TOO_MANY_ACCOUNTS", "账号数量已达上限。")
	}
	created.ID = newAccountID()
	created.CreatedAt = s.now().UTC()
	created.UpdatedAt = created.CreatedAt
	s.accounts = append(s.accounts, created)
	if err := s.saveLocked(); err != nil {
		s.accounts = s.accounts[:len(s.accounts)-1]
		return publicAccount{}, err
	}
	return created.public(), nil
}

// accountChange is an admin edit; nil fields are left unchanged.
type accountChange struct {
	Role     *string
	Disabled *bool
	Password *string
}

// Update applies an admin change. actor is the administrator making it: they
// may not lock themselves out, and at least one enabled admin always remains.
func (s *userStore) Update(actor, id string, change accountChange) (publicAccount, error) {
	if change.Role != nil && !validRole(*change.Role) {
		return publicAccount{}, accountFail(400, "INVALID_ROLE", "角色无效。")
	}
	var salt, hash []byte
	if change.Password != nil {
		if err := validPassword(*change.Password); err != nil {
			return publicAccount{}, err
		}
		var err error
		if salt, hash, err = newVerifier(*change.Password); err != nil {
			return publicAccount{}, err
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	index := s.indexLocked(id)
	if index < 0 {
		return publicAccount{}, accountFail(404, "NOT_FOUND", "账号不存在。")
	}
	previous := s.accounts[index]
	next := previous
	if change.Role != nil {
		next.Role = *change.Role
	}
	if change.Disabled != nil {
		next.Disabled = *change.Disabled
	}
	if id == actor && (next.Role != previous.Role || next.Disabled) {
		return publicAccount{}, accountFail(409, "SELF_LOCKOUT", "不能修改自己的角色或停用自己。")
	}
	if salt != nil {
		next.Salt, next.Hash, next.Iterations = salt, hash, passwordIterations
	}
	next.UpdatedAt = s.now().UTC()
	s.accounts[index] = next
	if s.enabledAdminsLocked() == 0 {
		s.accounts[index] = previous
		return publicAccount{}, accountFail(409, "LAST_ADMIN", "至少需要保留一个启用的管理员。")
	}
	if err := s.saveLocked(); err != nil {
		s.accounts[index] = previous
		return publicAccount{}, err
	}
	return next.public(), nil
}

func (s *userStore) Delete(actor, id string) error {
	if id == actor {
		return accountFail(409, "SELF_LOCKOUT", "不能删除自己的账号。")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	index := s.indexLocked(id)
	if index < 0 {
		return accountFail(404, "NOT_FOUND", "账号不存在。")
	}
	previous := append([]account{}, s.accounts...)
	s.accounts = append(s.accounts[:index:index], s.accounts[index+1:]...)
	if s.enabledAdminsLocked() == 0 {
		s.accounts = previous
		return accountFail(409, "LAST_ADMIN", "至少需要保留一个启用的管理员。")
	}
	if err := s.saveLocked(); err != nil {
		s.accounts = previous
		return err
	}
	return nil
}

// ChangeOwnPassword requires the current password, so a stolen session alone
// cannot take over the account.
func (s *userStore) ChangeOwnPassword(id, current, next string) error {
	if err := validPassword(next); err != nil {
		return err
	}
	s.mu.RLock()
	index := s.indexLocked(id)
	var existing account
	if index >= 0 {
		existing = s.accounts[index]
	}
	s.mu.RUnlock()
	if index < 0 || existing.Disabled {
		return accountFail(404, "NOT_FOUND", "账号不存在。")
	}
	if !existing.verifies(current) {
		return accountFail(403, "WRONG_PASSWORD", "当前密码不正确。")
	}
	salt, hash, err := newVerifier(next)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if index = s.indexLocked(id); index < 0 {
		return accountFail(404, "NOT_FOUND", "账号不存在。")
	}
	previous := s.accounts[index]
	s.accounts[index].Salt, s.accounts[index].Hash, s.accounts[index].Iterations = salt, hash, passwordIterations
	s.accounts[index].UpdatedAt = s.now().UTC()
	if err := s.saveLocked(); err != nil {
		s.accounts[index] = previous
		return err
	}
	return nil
}

func (s *userStore) byNameLocked(username string) (account, bool) {
	for _, a := range s.accounts {
		if strings.EqualFold(a.Username, username) {
			return a, true
		}
	}
	return account{}, false
}

func (s *userStore) indexLocked(id string) int {
	for i, a := range s.accounts {
		if a.ID == id {
			return i
		}
	}
	return -1
}

func (s *userStore) enabledAdminsLocked() int {
	count := 0
	for _, a := range s.accounts {
		if a.Role == roleAdmin && !a.Disabled {
			count++
		}
	}
	return count
}

// saveLocked writes the file atomically with owner-only permissions.
func (s *userStore) saveLocked() error {
	if s.path == "" { // in-memory store (tests and legacy fallback)
		return nil
	}
	data, err := json.MarshalIndent(struct {
		Accounts []account `json:"accounts"`
	}{s.accounts}, "", "  ")
	if err != nil {
		return err
	}
	return writePrivateFile(s.path, data)
}
