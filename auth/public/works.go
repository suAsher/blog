package public

import (
	"html/template"

	"asher.space/auth/content"
)

// The articles that stand for the site, chosen with their author on 2026-12-30:
// the lead and two groups of measurements, each with the two readings it turns
// on, and one group that is worked through on paper. Bars belong to
// measurements only. An article that is not public any more is left out, and so
// are its bars once it no longer says their figures.
type (
	workPick struct {
		id, of, unit string
		base, main   [2]string // name and value, as the article writes it
		said         string    // what to look for when the values alone say too little
	}
	workGroup struct {
		name, layer string
		picks       []workPick
	}
)

var (
	measuredWorks = []workGroup{
		{"推理", "comp", []workPick{
			{"7992501a376166e8c7820246c86c4c5f", "首字 P95", "ms", [2]string{"输入 128", "239.88"}, [2]string{"输入 32K", "10,363.26"}, ""},
			{"6842c6e8755011ec46d2f6f28ff8f290", "总输出", "tok/s", [2]string{"聚合", "665.56"}, [2]string{"分离", "613.37"}, ""},
			{"1c0aa61b88d246ec3e11ef80dc1d0da7", "首字 P95", "ms", [2]string{"调整前", "501.86"}, [2]string{"调整后", "587.82"}, ""},
			{"1227358674e8bc842c26189f6670af89", "首字", "ms", [2]string{"重新算", "55.2"}, [2]string{"磁盘取回", "65.1"}, ""},
			{"85b8c0da1404964241f37905a860fe5a", "并发 64 输出", "tok/s", [2]string{"普通解码", "3,352.1"}, [2]string{"投机解码", "1,218.8"}, ""},
		}},
		{"网络与硬件", "net", []workPick{
			{"205d73c3d682f4f0329dd506afe270eb", "AllToAll", "GB/s", [2]string{"64 卡", "566.58"}, [2]string{"72 卡", "440.77"}, ""},
			{"4af57ff14c7cebe4385d97bb1b988f9f", "八卡合计", "GB/s", [2]string{"就近内存", "443.57"}, [2]string{"远端内存", "173.15"}, ""},
			{"f888cc8394ba17392017f0d916d487d1", "AllReduce", "GB/s", [2]string{"八个口", "774.96"}, [2]string{"一个口", "96.94"}, ""},
			{"3b92a8f35e566fe62cc71a6c5cdcc241", "AllReduce", "GB/s", [2]string{"默认", "555.435"}, [2]string{"调整后", "624.84"}, ""},
			{"894fe783ab409068ca647caa6d797e17", "板级功率", "W", [2]string{"临界门限", "3,107"}, [2]string{"最高读值", "3,315"}, ""},
			{"5182736deb32ac87d3bcf09f2275a823", "三条警告", "条", [2]string{"属实", "1"}, [2]string{"误报", "2"}, "三条 WARN"},
		}},
	}
	workedOut = []string{
		"2cc0a99e160b6550f0611451c1cdb1a6",
		"8cad92503a48c36c6af69433728afe41",
		"34a6e8456d524c0615fb0f752ea996df",
		"908ce30f6fe6e6e2dd3ea190e0a774cb",
		"0543d15f798f3e2c7fff02a4a14d3b95",
		"1edfa84406e6880c9656dc7f31f2bd85",
		"cd22f0738249b6b65c3bdfd69ce82baa",
		"d152e12b6947cb1b747dc3ec9933ed1e",
	}
)

const workBars = 270 // the width their drawing is made for

type frontWork struct {
	frontCase
	Of, Unit   string
	Base, Main content.FieldBar
	Bars       template.HTML
	Row        listRow
}

type frontGroup struct {
	Name, Layer string
	Works       []frontWork
}

func (view *frontPage) works(known map[string]listRow, says func(string, ...string) bool) {
	for _, group := range measuredWorks {
		one := frontGroup{Name: group.name, Layer: group.layer}
		for _, p := range group.picks {
			row, ok := known[p.id]
			if !ok {
				continue
			}
			work := frontWork{frontCase: frontCase{fieldCard{ID: p.id, Title: row.Title}}, Row: row}
			figures := []string{p.base[1], p.main[1]}
			if p.said != "" {
				figures = []string{p.said}
			}
			if says(p.id, figures...) {
				work.Of, work.Unit = p.of, p.unit
				work.Base, work.Main = content.FieldBar{Name: p.base[0], Value: p.base[1], Role: "base"}, content.FieldBar{Name: p.main[0], Value: p.main[1], Role: "main"}
				work.Bars = template.HTML(bars(content.FieldChart{Title: p.of, Unit: p.unit, Rows: []content.FieldBar{work.Base, work.Main}}, workBars))
			}
			one.Works = append(one.Works, work)
		}
		if len(one.Works) > 0 {
			view.Works = append(view.Works, one)
			view.Measured += len(one.Works)
		}
	}
	for _, id := range workedOut {
		if row, ok := known[id]; ok {
			view.Worked = append(view.Worked, row)
		}
	}
	if view.Lead != nil {
		view.Measured++
	}
}
