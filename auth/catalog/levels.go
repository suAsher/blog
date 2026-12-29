package catalog

import (
	"fmt"

	"asher.space/auth/plate"
)

// Level is a field with its chapters, the first of three steps: field, chapter,
// section. The three stand side by side, and every step is a link by itself.
type Level struct {
	Key, Title string // the key is its place on this page only
	Texts      int
	On         bool
	Chapters   []LevelChapter
}

type LevelChapter struct {
	*Chapter
	On bool
}

// levels opens at the field and the chapter that are asked for. When nothing is,
// it opens where the drawing on the front page begins.
func (c *Catalog) levels(group, chapter string) []Level {
	var out []Level
	at, in := 0, -1
	for _, g := range c.ByNumber() {
		if len(g.Chapters) == 0 {
			continue
		}
		level := Level{Key: fmt.Sprintf("g%d", len(out)+1), Title: g.Title}
		for i, ch := range g.Chapters {
			level.Texts += ch.Texts
			level.Chapters = append(level.Chapters, LevelChapter{Chapter: ch})
			if ch.Key == chapter || group == "" && chapter == "" && ch.Title == plate.Main[0] {
				at, in = len(out), i
			}
		}
		if group != "" && g.Title == group && in < 0 {
			at, in = len(out), 0
		}
		out = append(out, level)
	}
	if len(out) > 0 {
		out[at].On = true
		out[at].Chapters[max(in, 0)].On = true
	}
	return out
}

// Levels is what the template asks for.
func (v view) Levels() []Level {
	chapter := ""
	if v.Chapter != nil {
		chapter = v.Chapter.Key
	}
	return v.Catalog.levels(v.Field, chapter)
}
