package public

import (
	"fmt"
	"html/template"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// The article cover repeats what the private reader draws, so an article has
// the same colour and the same growth rings on both sites. The generator is a
// port of src/lib/rings.ts; cover_test.go holds the two together.

var (
	titleSplit  = regexp.MustCompile(`^(.{1,40}?)｜(.+)$`)
	titleNumber = regexp.MustCompile(`(?:^|\s)(\d{1,3})$`)
)

type cover struct {
	Kicker, Headline string
	Tone             int
	Rings            template.HTML
}

func newCover(id, title, category string, minutes int) cover {
	c := cover{Headline: title, Tone: toneOf(category)}
	number := ""
	if parts := titleSplit.FindStringSubmatch(title); parts != nil && strings.TrimSpace(parts[1]) != "" && strings.TrimSpace(parts[2]) != "" {
		c.Kicker, c.Headline = parts[1], parts[2]
		if found := titleNumber.FindStringSubmatch(strings.TrimSpace(parts[1])); found != nil {
			number = found[1]
		}
	}
	c.Rings = coverRings(id, minutes, number)
	return c
}

func hashText(text string) uint32 {
	value := uint32(2166136261)
	for _, r := range text {
		value = (value ^ uint32(r)) * 16777619
	}
	return value
}

func toneOf(category string) int {
	if category == "" {
		category = "文章"
	}
	return int(hashText(category) % 6)
}

type ringSet struct {
	radii, phases  []float64
	centre, radius float64
}

func growRings(seed string, count int, radius, centre float64) ringSet {
	state := hashText(seed)
	next := func() float64 {
		state += 0x6d2b79f5
		value := (state ^ state>>15) * (1 | state)
		value = (value + (value^value>>7)*(61|value)) ^ value
		return float64(value^value>>14) / 4294967296
	}
	set := ringSet{centre: centre, radius: radius}
	for i := 0; i < 3; i++ {
		set.phases = append(set.phases, next()*math.Pi*2)
	}
	total, gaps := 0.0, make([]float64, count)
	for i := range gaps {
		gaps[i] = 0.72 + next()*0.56
		total += gaps[i]
	}
	travelled := 0.0
	for _, gap := range gaps {
		travelled += gap
		set.radii = append(set.radii, travelled/total*radius)
	}
	return set
}

// tenth rounds the way Math.round does, so both sites print the same digits.
func tenth(value float64) float64 { return math.Floor(value*10+0.5) / 10 }

func digits(value float64) string { return strconv.FormatFloat(value, 'f', -1, 64) }

func (s ringSet) point(ring int, angle float64) (float64, float64) {
	wobble := 1 + 0.055*math.Sin(2*angle+s.phases[0]) + 0.035*math.Sin(3*angle+s.phases[1]) + 0.012*math.Sin(5*angle+s.phases[2])
	return tenth(s.centre + math.Cos(angle)*s.radii[ring]*wobble), tenth(s.centre + math.Sin(angle)*s.radii[ring]*wobble)
}

func (s ringSet) closed(ring int) string {
	size := int(min(40, max(16, math.Floor(s.radii[ring]/7+0.5))))
	xs, ys := make([]float64, size), make([]float64, size)
	for i := range xs {
		xs[i], ys[i] = s.point(ring, float64(i)/float64(size)*math.Pi*2)
	}
	middle := func(a, b int) string {
		return digits(tenth((xs[a]+xs[b])/2)) + " " + digits(tenth((ys[a]+ys[b])/2))
	}
	var path strings.Builder
	path.WriteString("M" + middle(size-1, 0))
	for i := range xs {
		path.WriteString("Q" + digits(xs[i]) + " " + digits(ys[i]) + " " + middle(i, (i+1)%size))
	}
	return path.String() + "Z"
}

func (s ringSet) arc(ring int, from, to float64) string {
	steps := int(max(2, math.Ceil(math.Abs(to-from)/5)))
	var path strings.Builder
	for step := 0; step <= steps; step++ {
		x, y := s.point(ring, (from+(to-from)*float64(step)/float64(steps))*math.Pi/180)
		command := "L"
		if step == 0 {
			command = "M"
		}
		path.WriteString(command + digits(x) + " " + digits(y))
	}
	return path.String()
}

// coverRings writes only numbers it computed itself, plus up to three digits
// matched from the title, so the result is safe to place in a page as it is.
func coverRings(id string, minutes int, number string) template.HTML {
	const size, middle = 900.0, 450.0
	count := min(8, max(3, 2+int(math.Ceil(float64(minutes)/3)))) + 9
	set := growRings(id, count, size*0.62, middle)
	var out strings.Builder
	out.WriteString(`<svg class="cover-rings" viewBox="0 0 900 900" fill="none" aria-hidden="true" focusable="false"><g>`)
	for ring := range set.radii {
		if ring < len(number) {
			continue
		}
		fmt.Fprintf(&out, `<path stroke-opacity="%.2f" d="%s"/>`, 0.62-float64(ring)*0.028, set.closed(ring))
	}
	out.WriteString(`</g>`)
	for _, mark := range []struct {
		share, from, to float64
		class           string
	}{{0.5, -44, 16, "cover-arc"}, {0.36, 194, 240, "cover-arc is-second"}} {
		ring := int(math.Floor(float64(count)*mark.share + 0.5))
		x, y := set.point(ring, mark.to*math.Pi/180)
		fmt.Fprintf(&out, `<path class="%s" pathLength="1" d="%s"/><circle class="%s" cx="%s" cy="%s" r="6"/>`,
			mark.class, set.arc(ring, mark.from, mark.to), mark.class, digits(x), digits(y))
	}
	if number != "" {
		out.WriteString(`<text class="cover-numeral" x="450" y="450" dy="0.36em" text-anchor="middle">` + template.HTMLEscapeString(number) + `</text>`)
	} else {
		out.WriteString(`<circle class="cover-core" cx="450" cy="450" r="7"/>`)
	}
	out.WriteString(`</svg>`)
	return template.HTML(out.String())
}
