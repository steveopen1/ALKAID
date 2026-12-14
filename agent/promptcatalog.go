// promptcatalog.go：内置 agent 默认提示词正文（可编辑段）的目录，供服务端幂等播种进 agent_prompts 表。
// 主要函数/类型：
//   - BuiltinPromptSeeds：展开全部内置提示词种子（key + 模板正文）。
//   - autoDefaultTmpl / pentestDefaultTmpl：Auto 操作助手与独立渗透 agent 的默认提示词。
//   - VulnDispatcherDefaultPrompt / ReporterDefaultPrompt / RetesterDefaultPrompt（相邻文件）：漏洞派发、报告撰写、复测 agent 提示词。
//   - DefaultAssistantPrompt / reviewDefaultTmpl：通用助手与意图审核 agent 提示词。

package agent

import "artex/prompts"

// 本文件把内置 agent 的「默认提示词正文」(段 [A]) 变成可枚举、可被服务端幂等
// 播种进 agent_prompts 表的目录 —— 镜像 toolcatalog.go 的 BuiltinToolSeeds()。
//
// 只包含【可编辑正文】：段 [B] trafficTool 与段 [C] 中间产物输出规约 是代码固定
// 注入(见 worker.go 的 workerTrafficBlock/artifactSpec)，不入库、不可编辑，因此
// 不在种子里。种子文本用 Go 模板占位({{.Goal}} 等)，渲染时按运行期变量填充。

// autoDefaultTmpl is the built-in "Auto" platform-operator agent's prompt. Auto
// runs via the chat page and drives the platform through tools: task ops
// (spawn/list/pause/hint + read graph/findings/traces) and platform management
// (create/modify skill, custom tool, MCP). It seeds into agent_prompts like the
// other built-ins.
var autoDefaultTmpl = prompts.Text("auto")

// assetMapperDefaultTmpl is the read-only assistant behind the topology canvas.
var assetMapperDefaultTmpl = prompts.Text("asset_mapper")

// pentestDefaultTmpl is the built-in "渗透测试" (solo pentest) agent's prompt. Unlike
// the orchestration roles (goals/planner/worker), it runs standalone via the chat page
// and is its own planner + executor + auditor. Default tools: list_assets / insert_assets
// / report_finding / list_findings (bound in toolcatalog + seedPentestDefaultBindings).
var pentestDefaultTmpl = prompts.Text("pentest")

// ReconDefaultPrompt is the seeded prompt for the "信息收集"(recon) agent — the
// default executor of the task-level 信息收集常驻 intent: passive/low-intensity
// reconnaissance only (no exploitation), one class of attack-surface basics per
// round, everything written back as facts/assets.
//
// 刻意做成【自定义 agent】而不是内置 agent：内置 agent 不允许声明 executor_key
// （DB CHECK + resolveExecutor 三层校验），而常驻意图要靠 payload.executor 路由到它。
// 与「漏洞复测」「报告撰写」同款——它们也是自定义 agent + 预置提示词。
var ReconDefaultPrompt = prompts.Text("recon")

// DefaultAssistantPrompt is the starter/fallback body for CUSTOM conversational
// agents — they have no per-key in-code default. It is seeded into agent_prompts
// when a custom agent is created (so the editor isn't blank) and used as the
// render fallback in RunChat when the DB prompt is somehow missing.
var DefaultAssistantPrompt = prompts.Text("assistant")

// VulnDispatcherDefaultPrompt 是「漏洞派发」(vuln_dispatcher) 自定义 agent 的预置提示词。
// Planner 显式派发后先读取代码识别的 execution_mode：默认 foothold 模式仍要求 WebShell/C2/交互会话；
// 仅漏洞路径模式允许高危 RCE/上传/反序列化等在确认后派发漏洞利用子任务，不强制建立立足点。
// 审核开关由人决定：子任务 review_enabled 一律继承父任务（spawn_task 代码强制）。判定纪律在
// 提示词里写死；模板快照由代码侧强制（spawn_task 不透传问题已修）。
// 场景通过稳定 nkey 引用；数字 ID 只保留给旧调用兼容，不再进入提示词。
var VulnDispatcherDefaultPrompt = prompts.Text("vuln_dispatcher")

// ReporterDefaultPrompt is the seeded prompt for the "报告撰写"(reporter) custom
// agent — triggered when report_finding fires. It gathers the finding's full
// evidence + how it was found, writes a Markdown vulnerability report, and saves
// it via update_finding_report.
var ReporterDefaultPrompt = prompts.Text("reporter")

// ═══ ALKAID 增强 · [P-AGENT·A8 review agent 默认提示词] ═══
// 功能介绍：内置审核 agent 的系统提示词模板——三通道职责、只读预审/决策走 JSON 的红线、双路线处置规范
// 日期：2026-10-21
var reviewDefaultTmpl = prompts.Text("review")

// BuiltinPromptSeeds returns each built-in agent's default EDITABLE prompt body
// keyed by agent key. The server seeds these into agent_prompts on startup (only
// when an agent has no prompt yet), so the DB becomes the authoritative, editable
// source while the same string stays as the in-code render fallback.
func BuiltinPromptSeeds() map[string]string {
	return map[string]string{
		"goals":        goalsDefaultTmpl,
		"planner":      plannerDefaultTmpl,
		"mainagent":    mainAgentDefaultTmpl,
		"worker":       workerDefaultTmpl,
		"auto":         autoDefaultTmpl,
		"asset_mapper": assetMapperDefaultTmpl,
		"pentest":      pentestDefaultTmpl,
		// 【增强·P-AGENT·A8】起 —— review agent 默认提示词纳入种子目录
		"review": reviewDefaultTmpl,
		// 【增强·P-AGENT·A8】止
	}
}
