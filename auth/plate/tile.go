package plate

import "html/template"

// glyphs are the small signs of the chapters: the colour says which line of the
// drawing a chapter belongs to, the sign what it is about.
var glyphs = map[string][2]string{
	"Linux 与 Shell": {"gray", `<path d="M5 7l4.5 4.5L5 16M12 17h7"/>`},
	"网络与高可用":        {"teal", `<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c5 5 5 11 0 16M12 4c-5 5-5 11 0 16"/>`},
	"Python":        {"gray", `<path d="M8.5 7L4 12l4.5 5M15.5 7L20 12l-4.5 5"/>`},
	"Go":            {"gray", `<path d="M4 9h6M3 12.5h5M4 16h6"/><circle cx="16" cy="12.5" r="4.2"/>`},
	"跨语言项目":         {"gray", `<path d="M5 8h12l-3-3M19 16H7l3 3"/>`},
	"Git、自动化与交付":    {"gray", `<circle cx="7" cy="6" r="2"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="9" r="2"/><path d="M7 8v8M17 11c0 4-6 2-9 5.5"/>`},
	"Docker 与容器":    {"blue", `<path d="M12 4l7.5 4v8L12 20l-7.5-4V8zM4.5 8l7.5 4 7.5-4M12 12v8"/>`},
	"Kubernetes":    {"blue", `<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6"/><path d="M12 3v7.4M12 13.6V21M4.2 7.5l6.4 3.7M13.4 12.8l6.4 3.7M4.2 16.5l6.4-3.7M13.4 11.2l6.4-3.7"/>`},
	"数据库与缓存":        {"orange", `<ellipse cx="12" cy="6.5" rx="7" ry="2.8"/><path d="M5 6.5v11c0 1.5 3 2.8 7 2.8s7-1.3 7-2.8v-11M5 12c0 1.5 3 2.8 7 2.8s7-1.3 7-2.8"/>`},
	"分布式系统与数据处理":    {"orange", `<circle cx="12" cy="5.5" r="2.2"/><circle cx="5.5" cy="17.5" r="2.2"/><circle cx="18.5" cy="17.5" r="2.2"/><path d="M11 7.5l-4.4 8M13 7.5l4.4 8M7.7 17.5h8.6"/>`},
	"可观测性与 SRE":     {"green", `<path d="M3.5 13h4l2.5-7 4 12 2.5-5h4"/>`},
	"GPU、互联与 RDMA":  {"red", `<rect x="6.5" y="6.5" width="11" height="11" rx="2"/><path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>`},
	"训练平台与分布式训练":    {"red", `<path d="M4 19V5M4 19h16M7.5 8c2 6.5 5.5 8 12 8.3"/>`},
	"推理服务与智能体":      {"red", `<path d="M5 6.5h14a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-7L7.5 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V8A1.5 1.5 0 0 1 5 6.5z"/>`},
	"实测、交付与复盘":      {"green", `<path d="M6 4.5h12v15H6zM9 9h6M9 12.5l1.8 1.8L15 11"/>`},
}

// Sign is the sign of a chapter, or nothing for any other heading.
func Sign(title string) template.HTML {
	if _, known := glyphs[title]; !known {
		return ""
	}
	return Tile(title)
}

// Tile is the sign of a chapter. One that has none yet gets a plain sheet.
func Tile(title string) template.HTML {
	sign, known := glyphs[title]
	if !known {
		sign = [2]string{"gray", `<path d="M7 4h7l3.5 3.5V20H7zM10 12h5M10 15.5h5"/>`}
	}
	return template.HTML(`<span class="tile is-` + sign[0] + `" aria-hidden="true"><svg viewBox="0 0 24 24" class="ic">` + sign[1] + `</svg></span>`)
}

// Tone is the colour of a chapter's sign.
func Tone(title string) string {
	if sign, known := glyphs[title]; known {
		return sign[0]
	}
	return "gray"
}
