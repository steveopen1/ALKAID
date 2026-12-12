package reportx

// 本包现只保留「漏洞复现结构」与「从对话补录漏洞」两件与交付报告无关的能力。
// 任务级交付报告（docx/markdown 渲染、模板、报告设置）已整体下线。

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"artex/agent"
	"artex/db"
	"norma/llm"
)

// Reproduction 是 agent 在 report_finding 时就地记录的结构化复现过程
// （与工具 schema 对齐）。它是权威复现数据，供漏洞详情页分步展示。
type Reproduction struct {
	EntryPoint    string      `json:"entry_point"`
	Prerequisites []string    `json:"prerequisites"`
	Steps         []ReproStep `json:"steps"`
	Provenance    string      `json:"provenance"`
}

// ReproStep 是一步复现：逐字请求、预期响应、这一步证明了什么。
// ExchangeID 指向真实录制的流量包，用于跳转原文/截图。
type ReproStep struct {
	Request    string `json:"request"`
	Response   string `json:"response"`
	Expected   string `json:"expected"`
	Proves     string `json:"proves"`
	ExchangeID string `json:"exchange_id,omitempty"`
}

// complete 执行一次单轮 LLM 调用（system + user，无工具），返回正文。
// 复用「报告角色」绑定的 profile，未绑定则用全局激活 profile。
func complete(ctx context.Context, pg *db.DB, system, user string, maxTokens int) (string, error) {
	p, err := pg.ReportRoleProfile()
	if err != nil || p == nil || strings.TrimSpace(p.APIKey) == "" {
		return "", fmt.Errorf("no active LLM profile")
	}
	cfg := agent.ConfigFrom(p.Format, p.Model, p.BaseURL, p.APIKey, p.Proxy)
	cfg.RatePerSecond, cfg.RatePerMinute = p.RatePerSecond, p.RatePerMinute
	cfg.ReasoningEffort = p.ReasoningEffort
	prov, err := cfg.NewProvider()
	if err != nil {
		return "", err
	}
	cctx, cancel := context.WithTimeout(ctx, 6*time.Minute)
	defer cancel()
	msg, _, _, err := prov.Complete(cctx, llm.CompletionRequest{
		System:    []string{system},
		Messages:  []llm.Message{llm.UserText(user)},
		MaxTokens: maxTokens,
		Thinking:  llm.SummarizeThinking(prov),
	})
	if err != nil {
		return "", err
	}
	return cleanJSON(msg.Text()), nil
}

// cleanJSON 去掉模型输出外的 markdown 围栏与前后废话，只保留 JSON 对象。
func cleanJSON(s string) string {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(s, "```json")
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSuffix(s, "```")
	s = strings.TrimSpace(s)
	if i := strings.Index(s, "{"); i >= 0 {
		if j := strings.LastIndex(s, "}"); j > i {
			s = s[i : j+1]
		}
	}
	return s
}

var _ = json.Marshal
