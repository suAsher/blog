package public

import (
	"strings"
	"testing"

	"asher.space/auth/content"
)

func TestACardOpensWithWhatItKnows(t *testing.T) {
	card := fieldCard{FieldFacts: content.FieldFacts{Result: "写到 445.14 Gb/s <b>"}}
	if got := string(card.Leading()); got != `<dl class="figure sentence"><div class="f-r"><dt>结果</dt><dd>写到 <span class="nb">445.14 Gb/s</span> &lt;b&gt;</dd></div></dl>` {
		t.Errorf("sentence: %s", got)
	}

	card.Figure = &content.FieldFigure{
		Read:  []content.FieldReading{{Value: "10,712", Unit: "条", Note: "已核验请求"}, {Value: "12/12", Note: "个固定答案"}},
		Blank: &content.FieldReading{Value: "7", Unit: "项", Note: "未测"},
		Calc:  []content.FieldCalc{{Of: "写", Text: "约为标称的 55.6%"}, {Text: "提高约 12.5%"}},
	}
	if got := string(card.Leading()); got != `<div class="figure rd"><p class="rd-1"><b>10,712</b> <span>条</span> <em>已核验请求</em></p><p class="rd-2"><b>12/12</b> <em>个固定答案</em></p><p class="rd-0"><b>7</b> <span>项</span> <em>未测</em></p><p class="calc"><span>算得</span> 写约为标称的 55.6%；提高约 12.5%</p></div>` {
		t.Errorf("readings: %s", got)
	}

	// The drawing is the one of the design, with the reference line spoken as well.
	card.Figure = &content.FieldFigure{Layer: "net", Charts: []content.FieldChart{{Title: "单 QP，64 KiB 消息，主机内存", Unit: "Gb/s",
		Rows: []content.FieldBar{{Name: "端口标称", Value: "800", Role: "ref"}, {Name: "RDMA 写", Value: "445.14", Role: "main"}},
		Ref:  &content.FieldLine{Name: "草稿线 640", Value: "640"}}}}
	want := `<div class="figure"><figure class="chart l-net"><figcaption>单 QP，64 KiB 消息，主机内存<span>Gb/s</span></figcaption><svg class="bars" viewBox="0 0 350 80" role="img" aria-label="单位 Gb/s。端口标称 800，RDMA 写 445.14，草稿线 640"><path d="M224 16V78" class="ln"/><text x="0" y="39" class="b-n">端口标称</text><rect x="72" y="24.75" width="190" height="18.5" class="b-ref"/><text x="270" y="39" class="b-v">800</text><text x="0" y="69" class="b-n">RDMA 写</text><rect x="72" y="54" width="105.72" height="20" class="b-main"/><text x="171.72" y="69" class="b-i" text-anchor="end">445.14</text><path d="M72 20V78" class="axis"/><text x="224" y="11" class="b-g" text-anchor="middle">草稿线 640</text></svg></figure></div>`
	if got := string(card.Leading()); got != want {
		t.Errorf("bars:\n%s\nwant\n%s", got, want)
	}
	if got := string(card.Leading(300)); !strings.Contains(got, `viewBox="0 0 300 80"`) {
		t.Errorf("a narrow column: %s", got)
	}

	// A bar too short for its number leaves it outside; nothing but zeros draws no nonsense.
	card.Figure.Charts[0].Rows[1].Value = "3"
	if got := string(card.Leading()); strings.Contains(got, "b-i") {
		t.Errorf("a short bar: %s", got)
	}
	card.Figure.Charts[0].Ref, card.Figure.Charts[0].Rows = nil, []content.FieldBar{{Name: "甲", Value: "0", Role: "main"}, {Name: "乙", Value: "0", Role: "base"}}
	if got := string(card.Leading()); strings.Contains(got, "NaN") || strings.Contains(got, "Inf") {
		t.Errorf("zeros: %s", got)
	}
}
