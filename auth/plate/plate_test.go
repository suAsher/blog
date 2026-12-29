package plate

import (
	"strings"
	"testing"
)

func chapters(titles ...string) []Chapter {
	var out []Chapter
	for i, title := range titles {
		key := string(rune('a' + i))
		out = append(out, Chapter{Key: key, Title: title, Href: "/blog/catalog/" + key + "/", Texts: i + 1})
	}
	return out
}

func names(list []Chapter) string {
	var out []string
	for _, c := range list {
		out = append(out, c.Title)
	}
	return strings.Join(out, " ")
}

func TestChaptersStandAtTheirPartByName(t *testing.T) {
	var known []string
	for title := range place {
		known = append(known, title)
	}
	all := On(chapters(append(known, "Python", "Go")...))
	if names(all.Outside) != "Python Go" {
		t.Errorf("outside: %s", names(all.Outside))
	}
	for _, sheet := range []string{string(all.Wide), string(all.Medium)} {
		if strings.Count(sheet, `class="lk `) != len(place) {
			t.Errorf("%d names on the drawing, want %d", strings.Count(sheet, `class="lk `), len(place))
		}
	}
	for _, title := range Main {
		if place[title] == "" {
			t.Errorf("%s has no place", title)
		}
	}
	for title := range place {
		if band := string(Band(title)); !strings.HasPrefix(band, "<svg") || strings.Contains(band, "style=") {
			t.Errorf("%s has no picture of its own", title)
		}
	}
}

func TestWhatTheDrawingDoesNotKnowStaysOutside(t *testing.T) {
	long := strings.Repeat("很长的名字", 8)
	place[long] = "net"
	defer delete(place, long)
	got := On(chapters("容器编排", long, "GPU、互联与 RDMA"))
	if names(got.Outside) != "容器编排 "+long {
		t.Errorf("a renamed chapter and one with too long a name go below the drawing: %s", names(got.Outside))
	}
	if strings.Contains(string(got.Wide), "容器编排") || strings.Count(string(got.Wide), "<a ") != 1 {
		t.Error("a part without a chapter keeps its lines and gets no link")
	}
	if Band("容器编排") != "" || Slice("none") != "" {
		t.Error("nothing is drawn for an unknown name")
	}
	if only := On(chapters("<b>")); strings.Contains(string(only.Wide), "<b>") {
		t.Error("names are escaped")
	}
	for _, name := range []string{"infer", "train", "box", "port", "gpu", "watch"} {
		if Slice(name) == "" {
			t.Errorf("no slice %s", name)
		}
	}
	if !strings.Contains(string(Server()), "右边是同一个集群") {
		t.Error("the picture for a site without chapters says what it shows")
	}
}
