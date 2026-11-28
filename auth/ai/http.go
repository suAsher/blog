package ai

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// Routes (all behind the owner session, mounted at /api/ai/):
//
//	GET  /api/ai/status
//	POST /api/ai/reindex                       start a background refresh
//	POST /api/ai/search   {query, limit}
//	POST /api/ai/ask      {question}
//	POST /api/ai/related  {id?, text?, limit}  link suggestions for the editor
type Handler struct {
	engine *Engine
	// Each call may reach a paid model service; bound concurrency.
	slots chan struct{}
}

func NewHandler(engine *Engine) *Handler {
	return &Handler{engine: engine, slots: make(chan struct{}, 2)}
}

var documentID = regexp.MustCompile(`^[a-f0-9]{32}$`)

func respond(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "data": data})
}

func fail(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "code": code, "message": message})
}

func decode(w http.ResponseWriter, r *http.Request, value any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(value) != nil || decoder.Decode(new(any)) != io.EOF {
		fail(w, http.StatusBadRequest, "BAD_REQUEST", "请求格式无效。")
		return false
	}
	return true
}

// Disabled answers every AI route when no model service is configured.
func Disabled() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/ai/status" && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
			respond(w, http.StatusOK, Status{Enabled: false})
			return
		}
		fail(w, http.StatusServiceUnavailable, "AI_DISABLED", "AI 功能未启用：请在服务端配置 AI_BASE_URL 与 AI_EMBED_MODEL。")
	})
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/ai/")
	if path == "status" {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			fail(w, http.StatusMethodNotAllowed, "METHOD", "请求方式无效。")
			return
		}
		respond(w, http.StatusOK, h.engine.Status())
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		fail(w, http.StatusMethodNotAllowed, "METHOD", "请求方式无效。")
		return
	}
	switch path {
	case "reindex":
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), refreshInterval)
			defer cancel()
			if err := h.engine.Refresh(ctx); err != nil && !errors.Is(err, errBusy) {
				log.Printf("ai reindex: %v", err)
			}
		}()
		respond(w, http.StatusAccepted, h.engine.Status())
	case "search":
		var input struct {
			Query string `json:"query"`
			Limit int    `json:"limit"`
		}
		if !decode(w, r, &input) || !h.text(w, input.Query, 500, "请输入不超过 500 字的检索内容。") {
			return
		}
		if input.Limit < 1 || input.Limit > 30 {
			input.Limit = 12
		}
		h.call(w, r, func(ctx context.Context) (any, error) {
			hits, err := h.engine.Search(ctx, strings.TrimSpace(input.Query), input.Limit, 2)
			return map[string]any{"hits": hits}, err
		})
	case "ask":
		var input struct {
			Question string `json:"question"`
		}
		if !decode(w, r, &input) || !h.text(w, input.Question, 500, "请输入不超过 500 字的问题。") {
			return
		}
		h.call(w, r, func(ctx context.Context) (any, error) {
			return h.engine.Ask(ctx, strings.TrimSpace(input.Question))
		})
	case "related":
		var input struct {
			ID    string `json:"id"`
			Text  string `json:"text"`
			Limit int    `json:"limit"`
		}
		if !decode(w, r, &input) {
			return
		}
		if (input.ID != "" && !documentID.MatchString(input.ID)) || (input.ID == "" && strings.TrimSpace(input.Text) == "") || utf8.RuneCountInString(input.Text) > 20000 {
			fail(w, http.StatusBadRequest, "BAD_REQUEST", "请提供文档标识或不超过 20000 字的正文。")
			return
		}
		if input.Limit < 1 || input.Limit > 20 {
			input.Limit = 8
		}
		h.call(w, r, func(ctx context.Context) (any, error) {
			documents, err := h.engine.Related(ctx, input.ID, input.Text, input.Limit)
			return map[string]any{"documents": documents}, err
		})
	default:
		fail(w, http.StatusNotFound, "NOT_FOUND", "接口不存在。")
	}
}

func (h *Handler) text(w http.ResponseWriter, value string, limit int, message string) bool {
	value = strings.TrimSpace(value)
	if value == "" || utf8.RuneCountInString(value) > limit {
		fail(w, http.StatusBadRequest, "BAD_REQUEST", message)
		return false
	}
	return true
}

func (h *Handler) call(w http.ResponseWriter, r *http.Request, run func(context.Context) (any, error)) {
	select {
	case h.slots <- struct{}{}:
		defer func() { <-h.slots }()
	default:
		w.Header().Set("Retry-After", "5")
		fail(w, http.StatusTooManyRequests, "AI_BUSY", "AI 请求较多，请稍后再试。")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
	defer cancel()
	data, err := run(ctx)
	if err == nil {
		respond(w, http.StatusOK, data)
		return
	}
	switch {
	case errors.Is(err, errChatDisabled):
		fail(w, http.StatusServiceUnavailable, "AI_CHAT_DISABLED", "问答需要配置 AI_CHAT_MODEL。")
	case errors.Is(err, context.DeadlineExceeded):
		fail(w, http.StatusGatewayTimeout, "AI_TIMEOUT", "模型服务响应超时，请稍后重试。")
	default:
		log.Printf("ai request failed: %v", err)
		fail(w, http.StatusBadGateway, "AI_UPSTREAM", "模型服务暂时不可用："+err.Error())
	}
}
