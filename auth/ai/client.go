// Package ai adds optional semantic search, question answering and related
// document suggestions on top of published snapshots. It talks to any
// OpenAI-compatible endpoint (GMI Cloud, OpenAI, vLLM, Ollama, ...) and stays
// completely disabled until configured.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config is read from the environment by ConfigFromEnv.
type Config struct {
	BaseURL    string // e.g. https://api.example.com/v1
	APIKey     string
	EmbedModel string
	ChatModel  string
	MaxChunks  int
}

const (
	defaultMaxChunks = 3000
	maxEmbedResponse = 16 << 20
	maxChatResponse  = 1 << 20
)

// ConfigFromEnv returns ok=false when AI is not configured. A partially
// configured or unsafe setup is an error so the operator notices at startup.
//
//	AI_BASE_URL       OpenAI-compatible base URL ending in /v1
//	AI_API_KEY_FILE   file holding the API key (preferred), or AI_API_KEY
//	AI_EMBED_MODEL    embedding model name
//	AI_CHAT_MODEL     chat model name (optional: Q&A disabled without it)
//	AI_MAX_CHUNKS     index size cap, default 3000
func ConfigFromEnv() (Config, bool, error) {
	c := Config{BaseURL: strings.TrimRight(strings.TrimSpace(os.Getenv("AI_BASE_URL")), "/"),
		EmbedModel: strings.TrimSpace(os.Getenv("AI_EMBED_MODEL")), ChatModel: strings.TrimSpace(os.Getenv("AI_CHAT_MODEL")),
		MaxChunks: defaultMaxChunks}
	if c.BaseURL == "" && c.EmbedModel == "" {
		return c, false, nil
	}
	if c.BaseURL == "" || c.EmbedModel == "" {
		return c, false, errors.New("AI_BASE_URL and AI_EMBED_MODEL must be set together")
	}
	if err := checkBaseURL(c.BaseURL); err != nil {
		return c, false, err
	}
	if path := os.Getenv("AI_API_KEY_FILE"); path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			return c, false, errors.New("AI_API_KEY_FILE is unreadable")
		}
		c.APIKey = strings.TrimSpace(string(data))
	} else {
		c.APIKey = strings.TrimSpace(os.Getenv("AI_API_KEY"))
	}
	if value := os.Getenv("AI_MAX_CHUNKS"); value != "" {
		n, err := strconv.Atoi(value)
		if err != nil || n < 1 || n > 20000 {
			return c, false, errors.New("AI_MAX_CHUNKS must be between 1 and 20000")
		}
		c.MaxChunks = n
	}
	return c, true, nil
}

// checkBaseURL requires HTTPS, except for plain HTTP to loopback or private
// addresses (a self-hosted model on the same machine or private network).
func checkBaseURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return errors.New("AI_BASE_URL is not a valid URL")
	}
	if u.Scheme == "https" {
		return nil
	}
	if u.Scheme == "http" {
		host := u.Hostname()
		if host == "localhost" {
			return nil
		}
		if ip := net.ParseIP(host); ip != nil && (ip.IsLoopback() || ip.IsPrivate()) {
			return nil
		}
		if !strings.Contains(host, ".") { // a Docker service name such as "ollama"
			return nil
		}
	}
	return errors.New("AI_BASE_URL must use https (plain http only for local or private hosts)")
}

type client struct {
	config Config
	http   *http.Client
}

func newClient(c Config) *client {
	return &client{config: c, http: &http.Client{Timeout: 90 * time.Second}}
}

// upstreamError never includes the API key or the upstream response body,
// which may echo request content.
type upstreamError struct{ status int }

func (e *upstreamError) Error() string {
	return fmt.Sprintf("model service returned HTTP %d", e.status)
}

func (c *client) post(ctx context.Context, path string, body any, limit int64, out any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.config.BaseURL+path, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	if c.config.APIKey != "" {
		request.Header.Set("Authorization", "Bearer "+c.config.APIKey)
	}
	response, err := c.http.Do(request)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("model service is unreachable")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 64<<10))
		return &upstreamError{response.StatusCode}
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return errors.New("model service response is too large or incomplete")
	}
	if json.Unmarshal(data, out) != nil {
		return errors.New("model service response is not valid JSON")
	}
	return nil
}

func (c *client) embed(ctx context.Context, inputs []string) ([][]float32, error) {
	var response struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := c.post(ctx, "/embeddings", map[string]any{"model": c.config.EmbedModel, "input": inputs}, maxEmbedResponse, &response); err != nil {
		return nil, err
	}
	if len(response.Data) != len(inputs) {
		return nil, errors.New("model service returned a different number of embeddings")
	}
	vectors := make([][]float32, len(inputs))
	for _, item := range response.Data {
		if item.Index < 0 || item.Index >= len(inputs) || vectors[item.Index] != nil || len(item.Embedding) == 0 || len(item.Embedding) > 8192 {
			return nil, errors.New("model service returned malformed embeddings")
		}
		vectors[item.Index] = item.Embedding
	}
	return vectors, nil
}

type message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func (c *client) chat(ctx context.Context, messages []message) (string, error) {
	var response struct {
		Choices []struct {
			Message message `json:"message"`
		} `json:"choices"`
	}
	body := map[string]any{"model": c.config.ChatModel, "messages": messages, "temperature": 0.2, "max_tokens": 1200, "stream": false}
	if err := c.post(ctx, "/chat/completions", body, maxChatResponse, &response); err != nil {
		return "", err
	}
	if len(response.Choices) == 0 || strings.TrimSpace(response.Choices[0].Message.Content) == "" {
		return "", errors.New("model service returned an empty answer")
	}
	return strings.TrimSpace(response.Choices[0].Message.Content), nil
}
