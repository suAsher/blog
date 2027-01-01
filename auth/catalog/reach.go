package catalog

import (
	"net/url"
	"slices"
	"strconv"
	"strings"
)

// Entrance is a page of the site itself, found by the words readers use for it.
type Entrance struct {
	Title, Note, words string
	public, member     string
}

var entrances = []Entrance{
	{"学习", "从头学一门语言，按一件事读，按章读", "学习 学习路线 课程 教程 入门 从头学 学习计划", "/blog/learn/", "/learn/"},
	{"专题路线", "几篇文章按一件事串起来读", "路线 专题 专题路线 学习路线 阅读路线", "?view=trails", "?view=trails"},
	{"知识点速查", "直接落到文章里的那一段", "知识点 速查 知识点速查 索引", "?view=components", "?view=components"},
	{"标签", "按标签找文章", "标签 tag tags", "?view=tags", "/articles/"},
	{"知识星图", "文章之间的引用关系", "星图 图谱 知识星图 知识图谱 关系图", "/blog/graph/", "/graph/"},
	{"工程现场", "带条件的实测和案例卡", "工程现场 实测 案例 案例卡 案例卡片 对比 复测", "/blog/field/", "/field/"},
	{"我的阅读", "读到哪里、收藏、已读和批注", "我的 我的阅读 我的书架 书架 收藏 批注 历史 阅读记录 继续阅读", "/blog/me/", "/library/"},
	{"最近发布", "新的在前", "最近 最近发布 最新 更新", "/blog/?view=latest", "/articles/?view=latest"},
}

// Address is where the entrance leads on one of the two sites.
func (e Entrance) Address(s Site) string {
	to := e.member
	if s.Public {
		to = e.public
	}
	if strings.HasPrefix(to, "?") {
		return s.Catalog + to
	}
	return to
}

// kinds are words that say what is looked for, not what it is about: "Python
// 课程" asks for the course, and "Helm 路线" for the route.
var kinds = []string{"课程", "教程", "系列", "章节", "分类", "专题", "路线", "学习路线", "专题路线", "学习", "入门", "从头学", "文章"}

func aboutOf(words []string) (rest []string, asked bool) {
	for _, w := range words {
		if slices.Contains(kinds, w) {
			asked = true
		} else {
			rest = append(rest, w)
		}
	}
	return rest, asked
}

// Facet is one way to narrow the results, with how many it would leave.
type Facet struct {
	Key, Title string
	Count      int
	On         bool
	Address    string
}

// narrowing holds what an address asks of the results besides the words.
type narrowing struct {
	in, kind, sort string
	show           int
}

func (n narrowing) address(s Site, query string) string {
	q := url.Values{"q": {query}}
	for key, value := range map[string]string{"in": n.in, "kind": n.kind, "sort": n.sort} {
		if value != "" {
			q.Set(key, value)
		}
	}
	if n.show > listedHits {
		q.Set("show", strconv.Itoa(n.show))
	}
	return s.Catalog + "?" + q.Encode()
}

// narrow applies the choices to a finished search. Every article found can be
// reached: the list only begins with the first ones and grows on request.
func (c *Catalog) narrow(site Site, r *Results, ask Request) {
	n := narrowing{in: ask.In, kind: ask.Kind, sort: ask.Sort, show: ask.Show}
	if n.sort != "chapter" {
		n.sort = ""
	}
	n.show = max(listedHits, min(n.show, 5000))
	counts := map[string]int{}
	for _, h := range r.Articles {
		if h.Place != nil {
			counts[h.Place.Chapter.Key]++
		}
	}
	if counts[n.in] == 0 {
		n.in = ""
	}
	groups := []struct {
		key, title string
		count      int
	}{{"place", "课程与主题", len(r.Chapters) + len(r.Entrances)}, {"text", "讲解", len(r.Articles) + len(r.Lessons) + len(r.Symptoms)}, {"jump", "知识点", len(r.Jumps)}, {"section", "小节", len(r.Sections)}, {"trail", "专题路线", len(r.Trails)}}
	all, known := 0, false
	for _, g := range groups {
		all += g.count
		known = known || g.key == n.kind && g.count > 0
	}
	if !known {
		n.kind = ""
	}
	r.All = all
	with := func(change func(*narrowing)) string { m := n; m.show = 0; change(&m); return m.address(site, r.Query) }
	r.Kinds = append(r.Kinds, Facet{"", "全部", all, n.kind == "", with(func(m *narrowing) { m.kind, m.in = "", "" })})
	for _, g := range groups {
		if g.count > 0 {
			r.Kinds = append(r.Kinds, Facet{g.key, g.title, g.count, n.kind == g.key, with(func(m *narrowing) { m.kind, m.in = g.key, "" })})
		}
	}
	if len(r.Kinds) < 3 {
		r.Kinds = nil
	}
	if len(counts) > 1 && (n.kind == "" || n.kind == "text") {
		r.In = append(r.In, Facet{"", "全部主题", len(r.Articles), n.in == "", with(func(m *narrowing) { m.in = "" })})
		for _, ch := range c.Numbered() {
			if counts[ch.Key] > 0 {
				r.In = append(r.In, Facet{ch.Key, ch.Title, counts[ch.Key], n.in == ch.Key, with(func(m *narrowing) { m.in = ch.Key })})
			}
		}
		slices.SortStableFunc(r.In[1:], func(a, b Facet) int { return b.Count - a.Count })
	}
	if n.in != "" {
		r.Articles = slices.DeleteFunc(r.Articles, func(h Hit) bool { return h.Place == nil || h.Place.Chapter.Key != n.in })
	}
	if len(r.Articles) > 1 {
		r.Sorts = []Facet{{"", "最相关的在前", 0, n.sort == "", with(func(m *narrowing) { m.sort = "" })}, {"chapter", "按章节顺序", 0, n.sort == "chapter", with(func(m *narrowing) { m.sort = "chapter" })}}
	}
	if n.sort == "chapter" {
		slices.SortStableFunc(r.Articles, func(a, b Hit) int {
			key := func(h Hit) string {
				if h.Place == nil {
					return "~"
				}
				return h.Place.Section.Key
			}
			return strings.Compare(key(a), key(b))
		})
	}
	r.Texts = len(r.Articles)
	if r.Texts > n.show {
		r.More, r.Next = r.Texts-n.show, min(listedHits, r.Texts-n.show)
		m := n
		m.show += listedHits
		r.MoreAt, r.From = m.address(site, r.Query), n.show
		r.Articles = r.Articles[:n.show]
	}
	keep := func(kind string) bool { return n.kind == "" || n.kind == kind }
	if !keep("place") {
		r.Chapters, r.Entrances = nil, nil
	}
	if !keep("text") {
		r.Articles, r.Lessons, r.Symptoms, r.More = nil, nil, nil, 0
	}
	if !keep("jump") {
		r.Jumps = nil
	}
	if !keep("section") {
		r.Sections = nil
	}
	if !keep("trail") {
		r.Trails = nil
	}
}

// alike are names for the same thing. A title may use either.
var alike = func() map[string][]string {
	out := map[string][]string{}
	for _, same := range [][]string{{"kubernetes", "k8s"}, {"service", "svc"}, {"postgresql", "postgres", "pg"}, {"go", "golang"}, {"python", "py"}, {"configmap", "configmaps"}, {"elasticsearch", "es"}, {"infiniband", "ib"}, {"prometheus", "prom"}, {"javascript", "js"}, {"terraform", "tf"}, {"大模型", "llm"}} {
		for _, name := range same {
			out[name] = same
		}
	}
	return out
}()

func hasOne(text, word string) bool {
	if has(text, word) {
		return true
	}
	return slices.ContainsFunc(alike[word], func(other string) bool { return has(text, other) })
}
