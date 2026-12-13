// finding_recorder.go：finding 上报侧接线——recorder 接口、注入方法与流量证据指引文案。
// 主要函数/类型：
//   - FindingRecorder：report_finding 落库时的上报/登记回调接口。
//   - findingTrafficGuidance：report_finding 流量证据可选绑定的模型指引文案。
//   - SetFindingRecorder（ToolSet / Worker / Planner / MainAgent）：向各 agent 注入 recorder。
package agent

import (
	"context"
	"encoding/json"

	"artex/db"
)

// FindingRecorder is injected by the host; agents never synthesize or copy
// evidence bodies themselves. Its implementation owns the atomic write.
type FindingRecorder interface {
	Record(context.Context, db.RecordFindingInput, []db.TrafficRef) (*db.RecordedFinding, error)
}

// Tool-use guidance is appended without replacing the user's editable prompt.
// It does not require capture or claim that unavailable traffic tools exist.
const findingTrafficGuidance = "\n\n**漏洞流量证据（HTTP 漏洞必绑）**：调用 report_finding 上报漏洞时，只要该漏洞是 HTTP 类且已有可支持的请求/响应，**必须**用 traffic_refs 按复现顺序绑定真实流量 ID；域名和时间只作候选筛选，不推定关联。仅以下三种情况可以留空，此时必须带 no_traffic_reason 并在 evidence 写清依据：① 非HTTP（TCP/UDP/命令行/文件类）；② 目标未过捕获代理、确实没有录制到报文；③ 有候选但都不足以支持结论。缺 traffic_refs 又不说明原因的 HTTP 漏洞会被工具直接拒绝。不要为了补包重复探测，不要猜测 ID。"

func (t *ToolSet) SetFindingRecorder(r FindingRecorder)   { t.findingRecorder = r }
func (w *Worker) SetFindingRecorder(r FindingRecorder)    { w.findingRecorder = r }
func (p *Planner) SetFindingRecorder(r FindingRecorder)   { p.findingRecorder = r }
func (m *MainAgent) SetFindingRecorder(r FindingRecorder) { m.findingRecorder = r }

// ── 【 证据驱动交付】复现步骤 → 真实流量包 解析回调 ──
//
// resolveTraffic 把 report_finding 传入的结构化复现步骤映射到「当时真实录制的
// MITM 报文」，让每一步一开始就带上可跳转的真实流量链接（而不是事后由 AI 复述）。

// SetTrafficResolver wires the reproduction→traffic resolver on a Worker.
func (w *Worker) SetTrafficResolver(fn func(taskID int64, repro json.RawMessage) json.RawMessage) {
	w.resolveTraffic = fn
}

// SetTrafficResolver wires the reproduction→traffic resolver on a Planner.
func (p *Planner) SetTrafficResolver(fn func(taskID int64, repro json.RawMessage) json.RawMessage) {
	p.resolveTraffic = fn
}

// SetTrafficResolver wires the reproduction→traffic resolver on a MainAgent.
func (m *MainAgent) SetTrafficResolver(fn func(taskID int64, repro json.RawMessage) json.RawMessage) {
	m.resolveTraffic = fn
}
