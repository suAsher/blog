package content

// PublicGraph is the published graph cut down to what a page may show: a node
// or a line that touches anything else is left out, and so is its number.
func (s *Store) PublicGraph(shown map[string]bool) (GraphData, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	index, err := s.linksLocked("published")
	if err != nil {
		return GraphData{}, err
	}
	out := GraphData{Nodes: []GraphNode{}, Edges: []GraphEdge{}}
	for _, id := range index.order {
		if shown[id] {
			node := index.documents[id].node
			node.Tags = append([]string{}, node.Tags...)
			out.Nodes = append(out.Nodes, node)
		}
	}
	for _, edge := range index.edges {
		if shown[edge.Source] && shown[edge.Target] {
			out.Edges = append(out.Edges, edge)
		}
	}
	out.TotalNodes, out.TotalEdges = len(out.Nodes), len(out.Edges)
	return out, nil
}
