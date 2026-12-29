package content

import (
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"
)

// The field log: what an article about real work measured, under which
// conditions, and how far it can be trusted. Each record belongs to one existing
// article and never copies its text. Nothing is shown before an editor says so.

const (
	maxFieldBytes = 2 << 20
	maxFieldCases = 500
)

var (
	FieldKinds    = []string{"实测记录", "故障复盘", "工程手记"}
	FieldEvidence = []string{"真机实测", "历史数据回放", "构造实验", "演练示例", "现场记录", "资料整理"}
	FieldStatus   = []string{"条件成立", "待验证", "已复测", "历史状态", "已被新结论替代"}
	fieldOrigins  = []string{"作者亲历", "资料整理", "构造场景"}
	fieldDate     = regexp.MustCompile(`^(?:\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$`)
	fieldAnchor   = regexp.MustCompile(`^(?:#[^\s"<>]{1,200})?$`)
)

// FieldFacts is what a reader sees beside the article's own title.
type FieldFacts struct {
	Kinds      []string `json:"kinds"`
	Project    string   `json:"project"`
	Components []string `json:"components"`
	Evidence   []string `json:"evidence"`
	Origin     string   `json:"origin"` // empty until the author has said whose work it is
	Date       string   `json:"date"`   // of the work, not of the article; empty means unknown
	Conditions string   `json:"conditions"`
	Result     string   `json:"result"`
	Cost       string   `json:"cost"`
	Limits     string   `json:"limits"`
	Status     string   `json:"status"`
	Anchor     string   `json:"anchor"` // the passage the result can be checked in
	Related    string   `json:"related"`
	Pick       bool     `json:"pick"`
}

type FieldRecord struct {
	ID        string      `json:"id"`
	Version   int         `json:"version"`
	Draft     FieldFacts  `json:"draft"`
	Shown     *FieldFacts `json:"shown,omitempty"`
	Note      string      `json:"note"` // for editors only
	UpdatedAt string      `json:"updatedAt"`
	ShownAt   string      `json:"shownAt,omitempty"`
}

type fieldFile struct {
	Records []FieldRecord `json:"records"`
}

func (f *FieldFacts) clean() error {
	list := func(values []string, allowed []string, limit int) ([]string, error) {
		out := []string{}
		for _, v := range values {
			v = strings.TrimSpace(v)
			if v == "" || slices.Contains(out, v) {
				continue
			}
			if len([]rune(v)) > 40 || allowed != nil && !slices.Contains(allowed, v) {
				return nil, bad(400, "「"+v+"」不是可用的选项。")
			}
			out = append(out, v)
		}
		if len(out) > limit {
			return nil, bad(400, "选项太多，请只留最重要的几个。")
		}
		return out, nil
	}
	var err error
	if f.Kinds, err = list(f.Kinds, FieldKinds, 3); err != nil {
		return err
	}
	if f.Evidence, err = list(f.Evidence, FieldEvidence, 6); err != nil {
		return err
	}
	if f.Components, err = list(f.Components, nil, 6); err != nil {
		return err
	}
	for name, value := range map[string]*string{"条件": &f.Conditions, "结果": &f.Result, "代价": &f.Cost, "限制": &f.Limits, "项目": &f.Project} {
		*value = strings.TrimSpace(*value)
		if len([]rune(*value)) > 300 {
			return bad(400, name+"最多 300 个字。")
		}
	}
	if f.Origin != "" && !slices.Contains(fieldOrigins, f.Origin) || f.Status != "" && !slices.Contains(FieldStatus, f.Status) {
		return bad(400, "来源或结论状态不是可用的选项。")
	}
	if !fieldDate.MatchString(f.Date) {
		return bad(400, "日期写成 2026-11-21 或 2026-11；不清楚就留空。")
	}
	if !fieldAnchor.MatchString(f.Anchor) || f.Related != "" && !documentID.MatchString(f.Related) {
		return bad(400, "核对段落或关联文章的写法不对。")
	}
	return nil
}

// missing names what keeps a record from being shown.
func (f *FieldFacts) missing() []string {
	var gaps []string
	need := func(ok bool, name string) {
		if !ok {
			gaps = append(gaps, name)
		}
	}
	need(f.Origin != "", "来源（作者亲历、资料整理或构造场景）")
	need(len(f.Kinds) > 0, "内容类型")
	need(len(f.Evidence) > 0, "证据类型")
	need(f.Conditions != "", "条件")
	need(f.Result != "", "主要结果")
	need(f.Limits != "", "适用范围或未测部分")
	need(f.Status != "", "结论状态")
	need(f.Status != "已被新结论替代" || f.Related != "", "替代它的文章")
	return gaps
}

func (s *Store) loadFieldLocked() (*fieldFile, error) {
	directory, err := s.openReadingRoot()
	if err != nil {
		return nil, err
	}
	defer directory.Close()
	data, err := readResearchFile(directory, "field.json", maxFieldBytes, true)
	if os.IsNotExist(err) {
		return &fieldFile{}, nil
	}
	if err != nil {
		return nil, err
	}
	state := &fieldFile{}
	if strictResearchJSON(data, state) != nil {
		return nil, bad(500, "工程现场的记录格式异常，请检查备份。")
	}
	return state, nil
}

func (s *Store) saveFieldLocked(state *fieldFile) error {
	data, err := json.Marshal(state)
	if err != nil || len(data) > maxFieldBytes || len(state.Records) > maxFieldCases {
		return bad(413, "工程现场的记录太多，请先整理。")
	}
	return s.replaceFieldLocked("field.json", data)
}

// replaceFieldLocked writes a file of the field log whole or not at all.
func (s *Store) replaceFieldLocked(target string, data []byte) error {
	return s.replacePersonal("", target, data)
}

// replacePersonal is replaceFieldLocked in the folder of one account.
func (s *Store) replacePersonal(who, target string, data []byte) error {
	release, err := s.reserveSpace(int64(len(data)))
	if err != nil {
		return err
	}
	defer release()
	directory, err := s.openPersonRoot(who, true)
	if err != nil {
		return err
	}
	defer directory.Close()
	id, err := researchID()
	if err != nil {
		return err
	}
	failed := bad(500, "记录尚未保存，请重试。")
	name := ".field-" + id
	file, err := directory.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return failed
	}
	defer directory.Remove(name)
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err != nil || closeErr != nil || directory.Rename(name, target) != nil {
		return failed
	}
	return nil
}

// changeField applies one edit to one record under its version.
func (s *Store) changeField(id string, version int, change func(*FieldRecord) error) (FieldRecord, error) {
	if !documentID.MatchString(id) {
		return FieldRecord{}, bad(400, "文章地址无效。")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	d, err := s.loadLocked(id)
	if err != nil || d.Status == "trash" {
		return FieldRecord{}, bad(404, "这篇文章已经不在了。")
	}
	state, err := s.loadFieldLocked()
	if err != nil {
		return FieldRecord{}, err
	}
	at := slices.IndexFunc(state.Records, func(r FieldRecord) bool { return r.ID == id })
	if at < 0 {
		state.Records = append(state.Records, FieldRecord{ID: id})
		at = len(state.Records) - 1
	}
	r := &state.Records[at]
	if r.Version != version {
		return *r, bad(409, "这条记录刚被改过，请刷新后再改。")
	}
	if err := change(r); err != nil {
		return *r, err
	}
	r.Version++
	r.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	return *r, s.saveFieldLocked(state)
}

// ShownField lists what readers may see. The caller joins it with the articles
// that reader can open; a record of any other article stays out.
func (s *Store) ShownField() ([]FieldRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	state, err := s.loadFieldLocked()
	if err != nil {
		return nil, err
	}
	shown := []FieldRecord{}
	for _, r := range state.Records {
		if r.Shown != nil {
			shown = append(shown, FieldRecord{ID: r.ID, Shown: r.Shown, ShownAt: r.ShownAt})
		}
	}
	return shown, nil
}

func (s *Store) fieldRecords() ([]FieldRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	state, err := s.loadFieldLocked()
	if err != nil {
		return nil, err
	}
	return append([]FieldRecord{}, state.Records...), nil
}

// FieldHTTP serves /api/field to editors.
func (s *Store) FieldHTTP(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/field"), "/")
	id, action, _ := strings.Cut(path, "/")
	switch {
	case path == "" && (r.Method == "GET" || r.Method == "HEAD"):
		records, err := s.fieldRecords()
		if err != nil {
			respondError(w, err)
			return
		}
		respond(w, 200, map[string]any{"records": records, "kinds": FieldKinds, "evidence": FieldEvidence, "origins": fieldOrigins, "status": FieldStatus})
	case action == "" && r.Method == "PUT":
		var value struct {
			Version int        `json:"version"`
			Facts   FieldFacts `json:"facts"`
			Note    string     `json:"note"`
		}
		if err := decodeJSON(w, r, &value); err != nil {
			respondError(w, err)
			return
		}
		record, err := s.changeField(id, value.Version, func(record *FieldRecord) error {
			if err := value.Facts.clean(); err != nil {
				return err
			}
			if len([]rune(value.Note)) > 500 {
				return bad(400, "备注最多 500 个字。")
			}
			record.Draft, record.Note = value.Facts, strings.TrimSpace(value.Note)
			return nil
		})
		fieldAnswer(w, record, err)
	case action == "chart" && r.Method == "PUT":
		s.fieldChart(w, r, id)
	case (action == "show" || action == "hide") && r.Method == "POST":
		var value struct {
			Version int `json:"version"`
		}
		if err := decodeJSON(w, r, &value); err != nil {
			respondError(w, err)
			return
		}
		record, err := s.changeField(id, value.Version, func(record *FieldRecord) error {
			if action == "hide" {
				record.Shown, record.ShownAt = nil, ""
				return nil
			}
			if gaps := record.Draft.missing(); len(gaps) > 0 {
				return bad(422, "还缺："+strings.Join(gaps, "、")+"。")
			}
			d, err := s.loadLocked(id)
			if err != nil || d.Status != "published" || !isPublic(d.Published) {
				return bad(422, "这篇文章还没有公开发布，不能放进工程现场。")
			}
			facts := record.Draft
			record.Shown, record.ShownAt = &facts, time.Now().UTC().Format(time.RFC3339)
			return nil
		})
		fieldAnswer(w, record, err)
	default:
		method(w, "GET, HEAD, PUT, POST")
	}
}

func fieldAnswer(w http.ResponseWriter, record FieldRecord, err error) {
	if err != nil {
		respondError(w, err)
		return
	}
	respond(w, 200, record)
}
