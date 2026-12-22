package content

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
)

const (
	maxDescriptionRunes  = 140
	maxDescriptionSource = 64 << 10
	passageLinkLabel     = "引用段落"
)

var calloutMarker = regexp.MustCompile(`^\[![A-Za-z]+\][+-]?\s*`)
var wikiToken = regexp.MustCompile(`\[\[([^\[\]|]+)(?:\|([^\[\]]*))?\]\]`)
var openWikiToken = regexp.MustCompile(`\[\[[^\[\]]*\]?$`)

// automaticDescription summarizes the prose a reader would see: link labels
// instead of targets, and no Markdown syntax, omitted HTML or display formulas.
// Headings, tables and code are used only when a document has no prose.
func automaticDescription(source string) string {
	if len(source) > maxDescriptionSource {
		source = source[:maxDescriptionSource]
		if end := strings.LastIndexByte(source, '\n'); end > 0 {
			source = source[:end]
		}
		source = strings.ToValidUTF8(source, "")
	}
	data := []byte(source)
	document := knowledgeMarkdown(nil).Parser().Parse(text.NewReader(data))
	prose, fallback := "", ""
	_ = ast.Walk(document, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		if node.Kind() == kindMathBlock {
			return ast.WalkSkipChildren, nil
		}
		if heading, ok := node.(*ast.Heading); ok {
			hidePassageLabels(node)
			if fallback == "" {
				fallback = passageHeading(heading, data).Text
			}
			return ast.WalkSkipChildren, nil
		}
		hidePassageLabels(node)
		kind, body := passageNodeText(node, data)
		if kind == "" {
			return ast.WalkContinue, nil
		}
		if kind != "paragraph" && kind != "list" {
			if fallback == "" {
				fallback = body
			}
			return ast.WalkSkipChildren, nil
		}
		body = calloutMarker.ReplaceAllString(body, "")
		if body != "" {
			prose = strings.TrimSpace(prose + " " + body)
		}
		if utf8.RuneCountInString(prose) >= maxDescriptionRunes {
			return ast.WalkStop, nil
		}
		return ast.WalkSkipChildren, nil
	})
	if prose == "" {
		prose = fallback
	}
	return compactPrefix(prose)
}

// Public pages replace the label of a passage reference, which often quotes
// private text. Summaries must not bring that label back.
func hidePassageLabels(node ast.Node) {
	for child := node.FirstChild(); child != nil; child = child.NextSibling() {
		if link, ok := child.(*wikiNode); ok && link.fragment != "" {
			link.Label = passageLinkLabel
		} else if child.Type() == ast.TypeInline {
			hidePassageLabels(child)
		}
	}
}

// compactPrefix is also the summary format used through 1.4.0, when it was
// applied to the raw Markdown source.
func compactPrefix(value string) string {
	var out strings.Builder
	count, space := 0, false
	for _, r := range value {
		if unicode.IsSpace(r) {
			space = count > 0
			continue
		}
		if space {
			out.WriteByte(' ')
			count++
			space = false
		}
		if count >= maxDescriptionRunes {
			break
		}
		out.WriteRune(r)
		count++
	}
	return strings.TrimSpace(out.String())
}

func legacyDescription(c Content) bool {
	// Truncation could leave a trailing space in a stored summary.
	description := strings.TrimSpace(c.Description)
	return description != "" && description == compactPrefix(c.Source)
}

// displayDescription repairs summaries stored through 1.4.0 without rewriting
// the working copy, whose exported bytes are a baseline for folder sync.
func displayDescription(c Content) string {
	if legacyDescription(c) {
		return automaticDescription(c.Source)
	}
	return c.Description
}

// refreshDescription lets an untouched automatic summary follow the text. The
// editor and folder sync both send the stored summary back with every save.
func refreshDescription(next, previous Content) Content {
	next.Description = strings.TrimSpace(next.Description)
	if stored := strings.TrimSpace(previous.Description); next.Source != previous.Source && next.Description == stored &&
		(legacyDescription(previous) || stored == automaticDescription(previous.Source)) {
		next.Description = ""
	}
	return next
}

// publicDescription also covers older automatic summaries that no longer match
// their text, and handwritten ones: a link target is never anonymous content.
func publicDescription(c Content) string {
	value := wikiToken.ReplaceAllStringFunc(displayDescription(c), func(token string) string {
		parts := wikiToken.FindStringSubmatch(token)
		target, label := strings.TrimSpace(parts[1]), strings.TrimSpace(parts[2])
		if id, anchor, ok := strings.Cut(target, "#"); ok && documentID.MatchString(id) && wikiPassage.MatchString("#"+anchor) {
			return passageLinkLabel
		}
		if label != "" {
			return label
		}
		return target
	})
	// Truncation may have removed the closing brackets, and with them the alias.
	if utf8.RuneCountInString(c.Description) >= maxDescriptionRunes-1 {
		value = strings.TrimSpace(openWikiToken.ReplaceAllString(value, ""))
	}
	return value
}
