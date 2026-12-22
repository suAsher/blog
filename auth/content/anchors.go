package content

import (
	"regexp"

	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/renderer"
	"github.com/yuin/goldmark/util"
)

// Long documents often carry their own contents list and jump to empty
// <a id="…"> markers. Raw HTML stays disabled: only the validated name survives,
// with a prefix so it can never collide with an element of the page itself.
const anchorPrefix = "anchor-"

var rawAnchor = regexp.MustCompile(`^<a\s+(?:id|name)=["']([A-Za-z0-9][\w.:-]{0,127})["']\s*/?>$`)

type anchorNode struct {
	ast.BaseInline
	id string
}

var kindAnchor = ast.NewNodeKind("KnowledgeAnchor")

func (n *anchorNode) Kind() ast.NodeKind            { return kindAnchor }
func (n *anchorNode) Dump(source []byte, level int) { ast.DumpHelper(n, source, level, nil, nil) }

type anchorRenderer struct{}

func (anchorRenderer) RegisterFuncs(register renderer.NodeRendererFuncRegisterer) {
	register.Register(kindAnchor, func(w util.BufWriter, _ []byte, node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		_, err := w.WriteString(`<span id="` + anchorPrefix + node.(*anchorNode).id + `" class="passage-anchor" aria-hidden="true"></span>`)
		return ast.WalkSkipChildren, err
	})
}

func resolveAnchors(document ast.Node, source []byte) {
	markers := map[*ast.RawHTML]string{}
	links := []*ast.Link{}
	_ = ast.Walk(document, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		switch value := node.(type) {
		case *ast.RawHTML:
			if match := rawAnchor.FindSubmatch(value.Segments.Value(source)); match != nil {
				markers[value] = string(match[1])
			}
		case *ast.Link:
			if len(value.Destination) > 1 && value.Destination[0] == '#' {
				links = append(links, value)
			}
		}
		return ast.WalkContinue, nil
	})
	known := map[string]bool{}
	for marker, id := range markers {
		if known[id] {
			continue
		}
		known[id] = true
		marker.Parent().ReplaceChild(marker.Parent(), marker, &anchorNode{id: id})
	}
	for _, link := range links {
		if id := string(link.Destination[1:]); known[id] {
			link.Destination = []byte("#" + anchorPrefix + id)
		}
	}
}
