package catalog

import "strings"

// Symptom is a problem as a reader meets it, with the articles to begin with.
type Symptom struct {
	Name, Slice string
	Articles    []string
}

// Symptoms stand on the front page; a search for their words finds the same articles.
var Symptoms = []Symptom{
	{"首字变慢", "infer", []string{"9fb15aeb70be268f7903cdae8815a316", "5e7bd47bc62ae886f67ead02b8617d28", "8ce7744b20d947622fd6bb445ea122d3"}},
	{"任务一直排队", "train", []string{"aef4d140ddb3c2bd94441e070d8c14d8", "800fb24e759fdc8ce8cd84beb4a6d70c", "86bcdc074b6f7382a5a4faa60ed1b2fc"}},
	{"容器被杀掉", "box", []string{"0053501a6606a1016ade13fb144ed8c0", "cf5fc9a4ed2e3a447522f4928c9983ae", "5cb06295eeec8c47dbcfeefadd1aaf0a"}},
	{"带宽只有一半", "port", []string{"6e2ee4578070cb59da1997d7b3989260", "80d93af45cc4b21286c496501063778f", "ceb92dcc4e6a8df291aabb022d19c14c"}},
	{"显存不够用", "gpu", []string{"a3c35d31af40a671c3ab886c82b68067", "cd5ad3dffae426fb775091d40f337842", "2d8d8221424ab7799f35e617c214726f"}},
	{"指标查不到，告警没响", "watch", []string{"08b93eaf218eecf60942cb61e6a6bd87", "87d69813f5f864106190efe285ae85ab", "533d4af7fe52601dab99cdbc3d6b711a"}},
}

// symptom finds the problem that is asked for in its own words, or in the one
// half of them that says it: "告警没响".
func (c *Catalog) symptom(asked string) (string, []Hit) {
	for _, s := range Symptoms {
		name := strings.ReplaceAll(plainly(fold(s.Name)), " ", "")
		if asked != name && !(len([]rune(asked)) >= 4 && strings.Contains(name, asked)) {
			continue
		}
		var hits []Hit
		for _, id := range s.Articles {
			if a := c.articles[id]; a != nil {
				hits = append(hits, Hit{Article: a, Place: c.places[id]})
			}
		}
		if len(hits) > 0 {
			return s.Name, hits
		}
	}
	return "", nil
}
