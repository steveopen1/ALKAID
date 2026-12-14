package llm

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// captureReq runs one arbitrary request and returns the raw + parsed request body.
func captureReq(t *testing.T, cfg Config, req CompletionRequest, stub string) (string, map[string]any) {
	t.Helper()
	var raw []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ = io.ReadAll(r.Body)
		w.Write([]byte(stub))
	}))
	defer srv.Close()
	cfg.BaseURL, cfg.APIKey, cfg.Model = srv.URL, "k", "m"
	p, err := NewProvider(cfg)
	if err != nil {
		t.Fatalf("NewProvider: %v", err)
	}
	collect(t, p, req)
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal: %v\n%s", err, raw)
	}
	return string(raw), m
}

func thinkingType(m map[string]any) string {
	if th, ok := m["thinking"].(map[string]any); ok {
		s, _ := th["type"].(string)
		return s
	}
	return ""
}

// A per-request Thinking="disabled" override must win over an enabled config AND
// strip replayed thinking blocks (Anthropic rejects them when thinking is off).
func TestAnthropicPerRequestThinkingDisabledStrips(t *testing.T) {
	stub := sse(`data: {"type":"message_stop"}`, ``)
	req := CompletionRequest{
		Thinking: "disabled",
		Messages: []Message{
			UserText("hi"),
			{Role: RoleAssistant, Content: []ContentBlock{
				{Type: BlockThinking, Thinking: "SECRET_THOUGHT"},
				TextBlock("answer"),
			}},
		},
	}
	raw, m := captureReq(t, Config{Format: FormatAnthropic, ThinkingType: "enabled"}, req, stub)
	if thinkingType(m) != "disabled" {
		t.Fatalf("override should force disabled, got %q", thinkingType(m))
	}
	if strings.Contains(raw, "SECRET_THOUGHT") {
		t.Fatal("thinking block must be stripped when thinking is disabled")
	}
	if !strings.Contains(raw, "answer") {
		t.Fatal("sibling text block should survive")
	}
}

func TestAnthropicPerRequestThinkingEnabledKeeps(t *testing.T) {
	stub := sse(`data: {"type":"message_stop"}`, ``)
	req := CompletionRequest{
		Thinking: "enabled",
		Messages: []Message{
			{Role: RoleAssistant, Content: []ContentBlock{{Type: BlockThinking, Thinking: "KEPT_THOUGHT", Signature: "s"}, TextBlock("a")}},
		},
	}
	raw, m := captureReq(t, Config{Format: FormatAnthropic}, req, stub) // cfg thinking unset
	if thinkingType(m) != "enabled" {
		t.Fatalf("override should force enabled, got %q", thinkingType(m))
	}
	if !strings.Contains(raw, "KEPT_THOUGHT") {
		t.Fatal("thinking block should be replayed when enabled")
	}
}

func TestAnthropicThinkingInheritsConfigWhenUnset(t *testing.T) {
	stub := sse(`data: {"type":"message_stop"}`, ``)
	req := CompletionRequest{Messages: []Message{UserText("hi")}} // Thinking == ""
	_, m := captureReq(t, Config{Format: FormatAnthropic, ThinkingType: "enabled"}, req, stub)
	if thinkingType(m) != "enabled" {
		t.Fatalf("empty override should inherit config, got %q", thinkingType(m))
	}
	// And with config also unset, thinking is omitted entirely.
	_, m2 := captureReq(t, Config{Format: FormatAnthropic}, req, stub)
	if _, ok := m2["thinking"]; ok {
		t.Fatalf("thinking should be omitted, got %v", m2["thinking"])
	}
}

func TestOpenAIPerRequestThinkingOverride(t *testing.T) {
	// A non-empty stub: an empty completion would trip the empty-response retry
	// (this test only inspects the request body, so give it minimal content).
	stub := sse(`data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}`, ``, `data: [DONE]`, ``)
	req := CompletionRequest{Thinking: "disabled", Messages: []Message{UserText("hi")}}
	_, m := captureReq(t, Config{Format: FormatOpenAI, ThinkingType: "enabled"}, req, stub)
	if thinkingType(m) != "disabled" {
		t.Fatalf("override should force disabled, got %q", thinkingType(m))
	}
	// Empty override inherits config.
	req2 := CompletionRequest{Messages: []Message{UserText("hi")}}
	_, m2 := captureReq(t, Config{Format: FormatOpenAI, ThinkingType: "enabled"}, req2, stub)
	if thinkingType(m2) != "enabled" {
		t.Fatalf("empty override should inherit config, got %q", thinkingType(m2))
	}
}

// TestOpenAIPerRoleThinkingOffOmitsBothFields pins the "off" contract used by the
// per-role Agent override: neither thinking.type NOR reasoning_effort may be sent.
// An explicit "disabled" is NOT portable — MiniMax-M3.1-Flash and friends reject it
// with HTTP 400 — so a role-level "turn reasoning off" must emit neither field.
func TestOpenAIPerRoleThinkingOffOmitsBothFields(t *testing.T) {
	stub := sse(`data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}`, ``, `data: [DONE]`, ``)
	req := CompletionRequest{Thinking: "off", ReasoningEffort: "off", Messages: []Message{UserText("hi")}}
	raw, m := captureReq(t, Config{Format: FormatOpenAI, ThinkingType: "enabled", ReasoningEffort: "high"}, req, stub)
	if got := thinkingType(m); got != "" {
		t.Fatalf("off must omit thinking.type, got %q", got)
	}
	if _, ok := m["reasoning_effort"]; ok {
		t.Fatalf("off must omit reasoning_effort, body=%s", raw)
	}
}

// TestOpenAIDisabledDropsEffort proves "disabled" still sends the explicit switch
// (compaction's contract) but no longer leaks a configured reasoning_effort — the
// old code emitted thinking.type=disabled + reasoning_effort=high, which re-enables
// reasoning on most gateways.
func TestOpenAIDisabledDropsEffort(t *testing.T) {
	stub := sse(`data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}`, ``, `data: [DONE]`, ``)
	req := CompletionRequest{Thinking: "disabled", Messages: []Message{UserText("hi")}}
	raw, m := captureReq(t, Config{Format: FormatOpenAI, ThinkingType: "enabled", ReasoningEffort: "high"}, req, stub)
	if got := thinkingType(m); got != "disabled" {
		t.Fatalf("thinking.type should be disabled, got %q", got)
	}
	if _, ok := m["reasoning_effort"]; ok {
		t.Fatalf("disabled must not carry reasoning_effort, body=%s", raw)
	}
}

// TestOpenAIEnabledKeepsProfileEffort: forcing thinking on leaves the profile's
// effort alone (the role only controls the switch, not the strength).
func TestOpenAIEnabledKeepsProfileEffort(t *testing.T) {
	stub := sse(`data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}`, ``, `data: [DONE]`, ``)
	req := CompletionRequest{Thinking: "enabled", Messages: []Message{UserText("hi")}}
	_, m := captureReq(t, Config{Format: FormatOpenAI, ThinkingType: "disabled", ReasoningEffort: "medium"}, req, stub)
	if got := thinkingType(m); got != "enabled" {
		t.Fatalf("thinking.type should be enabled, got %q", got)
	}
	if got := m["reasoning_effort"]; got != "medium" {
		t.Fatalf("enabled should keep the profile effort, got %v", got)
	}
}
