package llm

import (
	"encoding/json"
	"testing"
)

// TestRoleOverrideEndToEnd 覆盖「按角色覆盖」的完整三态矩阵，
// 断言真实的请求体字段（不是内部变量），因为线上事故就是字段发错。
func TestRoleOverrideEndToEnd(t *testing.T) {
	stub := sse(`data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}`, ``, `data: [DONE]`, ``)

	cases := []struct {
		name       string
		cfg        Config
		req        CompletionRequest
		wantThink  string // 期望 thinking.type（空=不应出现该字段）
		wantEffort string // 期望 reasoning_effort（空=不应出现）
	}{
		{
			name:      "跟随profile：enabled+high 原样发送",
			cfg:       Config{Format: FormatOpenAI, ThinkingType: "enabled", ReasoningEffort: "high"},
			req:       CompletionRequest{Messages: []Message{UserText("hi")}},
			wantThink: "enabled", wantEffort: "high",
		},
		{
			name:      "兼容模式off：两个字段都不发（仅用于拒绝disabled的模型）",
			cfg:       Config{Format: FormatOpenAI, ThinkingType: "enabled", ReasoningEffort: "high"},
			req:       CompletionRequest{Thinking: "off", ReasoningEffort: "off", Messages: []Message{UserText("hi")}},
			wantThink: "", wantEffort: "",
		},
		{
			// 实测：deepseek 走 opencode.ai 时，不发字段 = 网关默认开推理（更慢）；
			// 只有显式 disabled 才能真正关掉（reasoning 0 字符，快 41%）。
			name:      "真关闭：显式 disabled 且不发 effort",
			cfg:       Config{Format: FormatOpenAI, ThinkingType: "enabled", ReasoningEffort: "high"},
			req:       CompletionRequest{Thinking: "disabled", ReasoningEffort: "off", Messages: []Message{UserText("hi")}},
			wantThink: "disabled", wantEffort: "",
		},
		{
			name:      "planner强制开启：保留profile强度",
			cfg:       Config{Format: FormatOpenAI, ThinkingType: "disabled", ReasoningEffort: "medium"},
			req:       CompletionRequest{Thinking: "enabled", Messages: []Message{UserText("hi")}},
			wantThink: "enabled", wantEffort: "medium",
		},
		{
			name:      "compaction显式disabled：发disabled但不带effort",
			cfg:       Config{Format: FormatOpenAI, ThinkingType: "enabled", ReasoningEffort: "high"},
			req:       CompletionRequest{Thinking: "disabled", Messages: []Message{UserText("hi")}},
			wantThink: "disabled", wantEffort: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw, m := captureReq(t, tc.cfg, tc.req, stub)
			if got := thinkingType(m); got != tc.wantThink {
				t.Fatalf("thinking.type=%q want %q; body=%s", got, tc.wantThink, raw)
			}
			got, ok := m["reasoning_effort"].(string)
			if tc.wantEffort == "" {
				if ok {
					t.Fatalf("reasoning_effort should be absent, got %q; body=%s", got, raw)
				}
			} else if got != tc.wantEffort {
				t.Fatalf("reasoning_effort=%q want %q; body=%s", got, tc.wantEffort, raw)
			}
			// 额外断言：关闭时绝不允许出现矛盾的 thinking 字段
			if tc.wantThink == "" && tc.wantEffort == "" {
				var body map[string]any
				_ = json.Unmarshal([]byte(raw), &body)
				if _, has := body["thinking"]; has {
					t.Fatalf("thinking field must be absent when off; body=%s", raw)
				}
			}
		})
	}
}
