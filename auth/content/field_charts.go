package content

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
)

// What a card of the field log opens with, beside the card and not inside it:
// field.json is read strictly, also by the versions a site may go back to.
// Numbers are kept as the author wrote them. A figure only repeats its card, so
// it is checked against the card when it is saved and again when it is shown.

// FieldParts names the part of the machine a card measures, from near to far.
var (
	FieldParts  = []string{"主机内存与供电", "网口", "多卡通信", "推理服务", "整机验收与交付"}
	fieldLayers = []string{"comp", "net", "sto", "host"}
	fieldRoles  = []string{"main", "base", "ref"}

	fieldNumber  = regexp.MustCompile(`^(?:\d{1,3}(?:,\d{3}){1,3}|\d{1,12})(?:\.\d{1,6})?$`)
	fieldReading = regexp.MustCompile(`^(?:(?:\d{1,3}(?:,\d{3}){1,3}|\d{1,12})(?:\.\d{1,6})?|\d{1,9}/\d{1,9})$`)
	fieldDigits  = regexp.MustCompile(`\d+(?:\.\d+)*(?:/\d+)?`)
)

// FieldFigure opens a card with bars or with readings, never with both.
type FieldFigure struct {
	Part   string         `json:"part,omitempty"`
	Layer  string         `json:"layer,omitempty"` // the colour of the bars
	Charts []FieldChart   `json:"charts,omitempty"`
	Read   []FieldReading `json:"read,omitempty"`
	Blank  *FieldReading  `json:"blank,omitempty"` // how much was not measured
	Calc   []FieldCalc    `json:"calc,omitempty"`
}

type FieldChart struct {
	Title string     `json:"title"`
	Unit  string     `json:"unit"`
	Rows  []FieldBar `json:"rows"`
	Ref   *FieldLine `json:"ref,omitempty"`
}

type FieldBar struct {
	Name  string `json:"name"`
	Value string `json:"value"`
	Role  string `json:"role"`
}

// FieldLine is a threshold drawn across the bars.
type FieldLine struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

type FieldReading struct {
	Value string `json:"value"`
	Unit  string `json:"unit"`
	Note  string `json:"note"`
}

// FieldCalc is worked out from the readings: a piece of the author's sentence,
// and which reading it speaks of when there are several.
type FieldCalc struct {
	Of   string `json:"of,omitempty"`
	Text string `json:"text"`
}

type fieldFigures struct {
	Charts map[string]FieldFigure `json:"charts"`
}

// plainNumbers drops the separators of thousands: 10,363.26 is 10363.26.
func plainNumbers(text string) string {
	digit := func(at int) bool { return at >= 0 && at < len(text) && text[at] >= '0' && text[at] <= '9' }
	var out strings.Builder
	for i := range len(text) {
		if text[i] != ',' || !digit(i-1) || !digit(i+1) || !digit(i+2) || !digit(i+3) {
			out.WriteByte(text[i])
		}
	}
	return out.String()
}

// numbers collects the whole numbers of a text. 12/16 counts as such, and so do its halves.
func numbers(own map[string]bool, text string) {
	for _, number := range fieldDigits.FindAllString(plainNumbers(text), -1) {
		own[number] = true
		for _, half := range strings.Split(number, "/") {
			own[half] = true
		}
	}
}

// stands reports whether every number of these labels and values is one of the
// card's own: 40 is no part of 640, and 96.8 is not 96.80.
func stands(own map[string]bool, texts ...string) error {
	for _, text := range texts {
		for _, number := range fieldDigits.FindAllString(plainNumbers(text), -1) {
			if !own[number] {
				return bad(422, "「"+text+"」里的 "+number+" 不在这张卡公开的文字里。")
			}
		}
	}
	return nil
}

// Check compares a figure with the card it opens.
func (f *FieldFigure) Check(title string, facts *FieldFacts) error {
	sentences := []string{title, facts.Result, facts.Cost, facts.Conditions, facts.Limits}
	own := map[string]bool{}
	for _, sentence := range sentences {
		numbers(own, sentence)
	}
	short := func(limit int, texts ...string) error {
		for _, text := range texts {
			if text == "" || len([]rune(text)) > limit {
				return bad(400, "「"+text+"」空着或者太长。")
			}
		}
		return nil
	}
	if f.Part != "" && !slices.Contains(FieldParts, f.Part) || f.Layer != "" && !slices.Contains(fieldLayers, f.Layer) {
		return bad(400, "分段或图层不是可用的选项。")
	}
	if len(f.Charts) > 0 && (len(f.Read) > 0 || f.Layer == "") || len(f.Charts) > 2 || len(f.Read) > 2 || len(f.Calc) > 2 {
		return bad(400, "一张卡只用一种开头：带图层的横条，或者一两个读数。")
	}
	if len(f.Charts)+len(f.Read) == 0 && (f.Blank != nil || len(f.Calc) > 0) || len(f.Charts) > 0 && f.Blank != nil {
		return bad(400, "没有测的数量要和读数放在一起，算得的要有读数或横条。")
	}
	for _, chart := range f.Charts {
		if err := short(40, chart.Title, chart.Unit); err != nil {
			return err
		}
		if len(chart.Rows) < 2 || len(chart.Rows) > 4 {
			return bad(400, "一幅图放两到四条。")
		}
		if err := stands(own, chart.Title); err != nil {
			return err
		}
		rows := chart.Rows
		if chart.Ref != nil {
			rows = append(slices.Clone(rows), FieldBar{chart.Ref.Name, chart.Ref.Value, "ref"})
		}
		for _, row := range rows {
			if err := short(10, row.Name); err != nil {
				return err
			}
			if !fieldNumber.MatchString(row.Value) || !slices.Contains(fieldRoles, row.Role) {
				return bad(400, "「"+row.Name+"」的数字或角色写法不对。")
			}
			if err := stands(own, row.Name, row.Value); err != nil {
				return err
			}
		}
	}
	readings := f.Read
	if f.Blank != nil {
		readings = append(slices.Clone(readings), *f.Blank)
	}
	for _, reading := range readings {
		if err := short(40, reading.Note); err != nil {
			return err
		}
		if !fieldReading.MatchString(reading.Value) || len([]rune(reading.Unit)) > 10 {
			return bad(400, "「"+reading.Note+"」的读数写法不对。")
		}
		if err := stands(own, reading.Value, reading.Unit, reading.Note); err != nil {
			return err
		}
	}
	for _, calc := range f.Calc {
		if calc.Text == "" || !slices.ContainsFunc(sentences, func(own string) bool { return strings.Contains(own, calc.Text) }) {
			return bad(422, "「"+calc.Text+"」不是这张卡里的原句。")
		}
		if len([]rune(calc.Of)) > 10 {
			return bad(400, "「"+calc.Of+"」太长。")
		}
		if err := stands(own, calc.Of); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) loadFieldFiguresLocked() (map[string]FieldFigure, error) {
	directory, err := s.openReadingRoot()
	if err != nil {
		return nil, err
	}
	defer directory.Close()
	data, err := readResearchFile(directory, "field-charts.json", maxFieldBytes, true)
	if os.IsNotExist(err) {
		return map[string]FieldFigure{}, nil
	}
	if err != nil {
		return nil, err
	}
	state := fieldFigures{}
	if strictResearchJSON(data, &state) != nil {
		return nil, bad(500, "实测图的记录格式异常，请检查备份。")
	}
	if state.Charts == nil {
		state.Charts = map[string]FieldFigure{}
	}
	return state.Charts, nil
}

var saidFigures sync.Once

// FieldFigures gives the stored figures by article. Cards are complete without
// them, so a missing or unreadable file is said once and means there are none.
func (s *Store) FieldFigures() map[string]FieldFigure {
	s.mu.RLock()
	defer s.mu.RUnlock()
	figures, err := s.loadFieldFiguresLocked()
	if err != nil {
		saidFigures.Do(func() { log.Printf("field-charts.json is left out: %v", err) })
	} else if len(figures) == 0 {
		saidFigures.Do(func() { log.Print("field-charts.json holds no figures yet") })
	}
	return figures
}

// putFieldFigure stores what one public card opens with; an empty one takes it away.
func (s *Store) putFieldFigure(id string, figure FieldFigure) error {
	if !documentID.MatchString(id) {
		return bad(400, "文章地址无效。")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	d, err := s.loadLocked(id)
	if err != nil || d.Status == "trash" {
		return bad(404, "这篇文章已经不在了。")
	}
	state, err := s.loadFieldLocked()
	if err != nil {
		return err
	}
	at := slices.IndexFunc(state.Records, func(r FieldRecord) bool { return r.ID == id && r.Shown != nil })
	if at < 0 || d.Status != "published" || !isPublic(d.Published) {
		return bad(422, "这张卡还没有公开，图要和公开的文字核对。")
	}
	if err := figure.Check(d.Published.Title, state.Records[at].Shown); err != nil {
		return err
	}
	figures, err := s.loadFieldFiguresLocked()
	if err != nil {
		return err
	}
	if figure.Part == "" && len(figure.Charts)+len(figure.Read) == 0 {
		delete(figures, id)
	} else {
		figures[id] = figure
	}
	data, err := json.Marshal(fieldFigures{figures})
	if err != nil || len(data) > maxFieldBytes || len(figures) > maxFieldCases {
		return bad(413, "实测图太多，请先整理。")
	}
	return s.replaceFieldLocked("field-charts.json", data)
}

// fieldChart serves PUT /api/field/{id}/chart, behind the checks of FieldHTTP.
func (s *Store) fieldChart(w http.ResponseWriter, r *http.Request, id string) {
	var figure FieldFigure
	err := decodeJSON(w, r, &figure)
	if err == nil {
		err = s.putFieldFigure(id, figure)
	}
	if err != nil {
		respondError(w, err)
		return
	}
	respond(w, 200, figure)
}
