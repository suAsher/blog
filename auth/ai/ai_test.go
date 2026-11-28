package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"hash/fnv"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"asher.space/auth/content"
)

// fakeModel is an OpenAI-compatible stub. Embeddings are bag-of-characters
// vectors, so texts sharing words are similar.
type fakeModel struct {
	mu        sync.Mutex
	embedded  []string
	chats     []string
	auth      []string
	failEmbed bool
}

func (f *fakeModel) server(t *testing.T) *httptest.Server {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.auth = append(f.auth, r.Header.Get("Authorization"))
		fail := f.failEmbed
		f.mu.Unlock()
		switch r.URL.Path {
		case "/v1/embeddings":
			if fail {
				http.Error(w, "upstream echo: secret-key", 500)
				return
			}
			var input struct {
				Input []string `json:"input"`
			}
			_ = json.NewDecoder(r.Body).Decode(&input)
			f.mu.Lock()
			f.embedded = append(f.embedded, input.Input...)
			f.mu.Unlock()
			data := []map[string]any{}
			for i, text := range input.Input {
				data = append(data, map[string]any{"index": i, "embedding": charVector(text)})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
		case "/v1/chat/completions":
			var input struct {
				Messages []message `json:"messages"`
			}
			_ = json.NewDecoder(r.Body).Decode(&input)
			f.mu.Lock()
			f.chats = append(f.chats, input.Messages[len(input.Messages)-1].Content)
			f.mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"role": "assistant", "content": "Go 调度依赖 GMP 模型 [1]。"}}}})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	return server
}

func charVector(text string) []float32 {
	vector := make([]float32, 64)
	for _, r := range text {
		h := fnv.New32a()
		_, _ = h.Write([]byte(string(r)))
		vector[h.Sum32()%64]++
	}
	return vector
}

func (f *fakeModel) embedCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.embedded)
}

func publish(t *testing.T, store *content.Store, title, source string) content.Detail {
	t.Helper()
	d, err := store.Create(content.Content{Title: title, Date: "2026-11-01", Source: source}, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	d, err = store.Action(d.ID, "publish", d.Version)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

type env struct {
	model  *fakeModel
	store  *content.Store
	engine *Engine
	config Config
	dir    string
	goID   string
	netID  string
}

func setup(t *testing.T, chat bool) env {
	t.Helper()
	model := &fakeModel{}
	server := model.server(t)
	store, err := content.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	e := env{model: model, store: store, dir: t.TempDir()}
	e.config = Config{BaseURL: server.URL + "/v1", APIKey: "secret-key", EmbedModel: "embed", MaxChunks: 100}
	if chat {
		e.config.ChatModel = "chat"
	}
	e.goID = publish(t, store, "Go 调度器", "# Go 调度器\n\nGo 的 goroutine 调度使用 GMP 模型，P 持有本地运行队列。\n\n抢占式调度避免长时间占用。").ID
	e.netID = publish(t, store, "Linux 网络排障", "TCP 连接超时时，先用 ss 和 tcpdump 检查握手与重传。").ID
	if _, err := store.Create(content.Content{Title: "未发布草稿", Date: "2026-11-02", Source: "草稿里的秘密内容 xyzzy"}, "", nil); err != nil {
		t.Fatal(err)
	}
	e.engine = NewEngine(e.config, store, e.dir)
	if err := e.engine.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	return e
}

func TestRefreshIsIncrementalAndSkipsDrafts(t *testing.T) {
	e := setup(t, false)
	first := e.model.embedCount()
	if first == 0 {
		t.Fatal("nothing was embedded")
	}
	for _, text := range e.model.embedded {
		if strings.Contains(text, "xyzzy") {
			t.Fatal("draft content was sent to the model service")
		}
	}
	if e.model.auth[0] != "Bearer secret-key" {
		t.Fatalf("missing bearer token: %q", e.model.auth[0])
	}
	if err := e.engine.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if e.model.embedCount() != first {
		t.Fatal("unchanged content was embedded again")
	}
	current, _ := e.store.Get(e.netID, "")
	updated, err := e.store.Update(e.netID, content.Content{Title: "Linux 网络排障", Date: "2026-11-01", Source: "DNS 解析失败时检查 resolv.conf。"}, current.Version)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.engine.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if e.model.embedCount() != first {
		t.Fatal("unpublished working changes must not be embedded")
	}
	if _, err := e.store.Action(e.netID, "publish", updated.Version); err != nil {
		t.Fatal(err)
	}
	if err := e.engine.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := e.model.embedCount(); got != first+1 {
		t.Fatalf("republish should embed exactly the changed chunk, embedded %d", got-first)
	}
	if status := e.engine.Status(); status.Documents != 2 || status.Chunks < 2 || status.Indexing {
		t.Fatalf("unexpected status %+v", status)
	}
}

func TestSearchRanksRelevantPassageWithAnchor(t *testing.T) {
	e := setup(t, false)
	hits, err := e.engine.Search(context.Background(), "goroutine 调度 GMP", 5, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) == 0 || hits[0].ID != e.goID || !strings.HasPrefix(hits[0].Anchor, "passage-") {
		t.Fatalf("unexpected hits %+v", hits)
	}
}

func TestIndexPersistsAcrossRestart(t *testing.T) {
	e := setup(t, false)
	before := e.model.embedCount()
	restarted := NewEngine(e.config, e.store, e.dir)
	if err := restarted.load(); err != nil {
		t.Fatal(err)
	}
	if err := restarted.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if e.model.embedCount() != before {
		t.Fatal("a restart must reuse the saved index")
	}
	other := e.config
	other.EmbedModel = "another-model"
	if err := NewEngine(other, e.store, e.dir).load(); err == nil {
		t.Fatal("index from a different model must be rejected")
	}
}

func TestRelatedExcludesSelf(t *testing.T) {
	e := setup(t, false)
	related, err := e.engine.Related(context.Background(), e.goID, "", 5)
	if err != nil || len(related) != 1 || related[0].ID != e.netID {
		t.Fatalf("related by id: %v %+v", err, related)
	}
	related, err = e.engine.Related(context.Background(), "", "TCP 握手 重传 tcpdump", 5)
	if err != nil || len(related) != 2 || related[0].ID != e.netID {
		t.Fatalf("related by text: %v %+v", err, related)
	}
}

func call(t *testing.T, h http.Handler, method, path string, body any) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		data, _ := json.Marshal(body)
		reader = bytes.NewReader(data)
	} else {
		reader = bytes.NewReader(nil)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(method, path, reader))
	var envelope map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &envelope)
	return w, envelope
}

func TestAskGroundsAnswerInSources(t *testing.T) {
	e := setup(t, true)
	h := NewHandler(e.engine)
	w, envelope := call(t, h, "POST", "/api/ai/ask", map[string]string{"question": "Go 的 goroutine 调度怎么工作？"})
	if w.Code != 200 {
		t.Fatalf("ask failed %d %s", w.Code, w.Body.String())
	}
	data := envelope["data"].(map[string]any)
	if !strings.Contains(data["answer"].(string), "[1]") || len(data["sources"].([]any)) == 0 {
		t.Fatalf("unexpected answer %+v", data)
	}
	prompt := e.model.chats[0]
	if !strings.Contains(prompt, "[1] 《Go 调度器》") || !strings.Contains(prompt, "问题：Go 的 goroutine 调度怎么工作？") || strings.Contains(prompt, "xyzzy") {
		t.Fatalf("prompt is not grounded in published sources: %s", prompt)
	}
}

func TestHandlerErrorsAndDisabledMode(t *testing.T) {
	e := setup(t, false)
	h := NewHandler(e.engine)
	if w, _ := call(t, h, "POST", "/api/ai/ask", map[string]string{"question": "x"}); w.Code != 503 {
		t.Fatalf("ask without chat model: %d", w.Code)
	}
	for _, body := range []any{map[string]string{"query": ""}, map[string]string{"query": strings.Repeat("长", 501)}, map[string]any{"query": "x", "extra": 1}} {
		if w, _ := call(t, h, "POST", "/api/ai/search", body); w.Code != 400 {
			t.Fatalf("bad search accepted: %v %d", body, w.Code)
		}
	}
	if w, _ := call(t, h, "POST", "/api/ai/related", map[string]string{"id": "../x"}); w.Code != 400 {
		t.Fatal("bad related id accepted")
	}
	if w, _ := call(t, h, "GET", "/api/ai/search", nil); w.Code != 405 {
		t.Fatal("GET search should be rejected")
	}
	e.model.failEmbed = true
	w, _ := call(t, h, "POST", "/api/ai/search", map[string]string{"query": "调度"})
	if w.Code != 502 || strings.Contains(w.Body.String(), "secret-key") {
		t.Fatalf("upstream failure must be 502 without leaking: %d %s", w.Code, w.Body.String())
	}
	if w, envelope := call(t, Disabled(), "GET", "/api/ai/status", nil); w.Code != 200 || envelope["data"].(map[string]any)["enabled"] != false {
		t.Fatal("disabled status wrong")
	}
	if w, _ := call(t, Disabled(), "POST", "/api/ai/search", map[string]string{"query": "x"}); w.Code != 503 {
		t.Fatal("disabled search should be 503")
	}
}

func TestPartialFailureKeepsProgress(t *testing.T) {
	e := setup(t, false)
	before := e.engine.Status().Chunks
	publish(t, e.store, "新文章", "全新的内容")
	e.model.failEmbed = true
	if err := e.engine.Refresh(context.Background()); err == nil {
		t.Fatal("expected refresh error")
	}
	status := e.engine.Status()
	if status.Chunks != before || status.LastError == "" || strings.Contains(status.LastError, "secret-key") {
		t.Fatalf("existing vectors must survive a failed refresh: %+v", status)
	}
}

func TestConfigFromEnv(t *testing.T) {
	cases := []struct {
		base, model string
		enabled     bool
		fails       bool
	}{
		{"", "", false, false},
		{"https://api.example.com/v1", "", false, true},
		{"https://api.example.com/v1", "m", true, false},
		{"http://127.0.0.1:11434/v1", "m", true, false},
		{"http://ollama:11434/v1", "m", true, false},
		{"http://api.example.com/v1", "m", false, true},
		{"ftp://x/v1", "m", false, true},
	}
	for _, c := range cases {
		t.Setenv("AI_BASE_URL", c.base)
		t.Setenv("AI_EMBED_MODEL", c.model)
		t.Setenv("AI_API_KEY_FILE", "")
		_, enabled, err := ConfigFromEnv()
		if enabled != c.enabled || (err != nil) != c.fails {
			t.Errorf("%q %q: enabled=%v err=%v", c.base, c.model, enabled, err)
		}
	}
}
