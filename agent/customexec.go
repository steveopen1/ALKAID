// customexec.go：意图级自定义执行器执行链——用声明 executor_key 的自定义 agent 跑一条意图。
// 主要函数/类型：
//   - CustomExecutorConfig：自定义执行器输入（agent/provider/意图/工具回调/工作目录等）。
//   - RunCustomExecutor：装配工具与系统提示词执行意图，骨架与 worker.execute 对齐、终态分流零改动。

// ═══ ALKAID 增强 · [P-EXEC·A2 自定义执行器] ═══
// 功能介绍：RunCustomExecutor——意图级自定义执行器执行链（K18/K23）；骨架复刻 worker execute() 装配（agent/worker.go:365-470），
//
//	差异只在：①系统提示词=自定义 agent 的模板（renderSystem 按 agent.Key）②工具=WorkerTools 底座+agent augment ③意图块=A1 导出的 RenderIntentTask
//
// 日期：2026-10-21
package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"log" // 【增强·P-LOG·A2】INFO/WARN 级别直接用 log
	"time"

	"artex/db"
	"artex/intercept"
	"norma/agentcore"
	"norma/harness"
	"norma/llm"
	"norma/transcript"
)

// CustomExecutorConfig 自定义执行器输入。Provider 由 engine 侧按 Agent.LLMProfileID 解析注入（S1 Provider 注）。
type CustomExecutorConfig struct {
	Agent    *db.Agent // S2 resolveExecutor 三层校验后的自定义 agent
	Provider llm.Provider
	TaskID   int64
	Intent   *db.Node
	Assets   *db.AssetStore
	Store    *db.ExplorationStore
	Goal     string
	Hooks    harness.HookRunner
	Emit     func(db.Activity)
	// Enrich/NotifyFinding：tsx.SetEnrich / tsx.SetNotifyFinding 由 ToolSet 内部消费——
	// finding 落库回填与 DNS/HTTP 异步补全均在 ToolSet 层完成（与 worker 同一回调链路），A2 无需自调。
	Enrich        EnrichTrigger
	NotifyFinding func(int64, string)
	WorkDir       string
	ProxyAddr     string
	ProxyCACert   string
	// Transcript, when non-nil, enables conversation resume for repeat runs of the
	// SAME intent (the standing-intel path re-queues one intent id many times).
	// Without it every re-run starts from zero context — the standing intent would
	// re-derive what it already learned instead of continuing.
	Transcript *transcript.Store
}

// intentIsStanding 判断这条意图是否为「信息收集常驻」（payload.standing=true）。
func intentIsStanding(intent *db.Node) bool {
	if intent == nil || len(intent.Payload) == 0 {
		return false
	}
	var p struct {
		Standing bool `json:"standing"`
	}
	if err := json.Unmarshal(intent.Payload, &p); err != nil {
		return false
	}
	return p.Standing
}

// renderExecutorGraphOverview 是给自定义执行器（尤其信息收集常驻）的全局态势渲染。
//
// 为什么必须有：worker 每轮启动的 user 消息就是全局态势（renderWorkerGraphOverview），
// 而自定义执行器此前拿到的只有一句「执行你领到的意图」——等于蒙眼干活。任何"自主决定
// 这轮补什么"的设计都要求先看见现状：已经有哪些资产/事实/漏洞，别人做到哪了。
//
// 与 worker 版本的差异只在措辞：worker 的约束是"别动手做别人的意图"，而常驻侦察的
// 约束是"别重复别人已经确认的结论"，所以这里换成后者的表述。
func renderExecutorGraphOverview(tsx *ToolSet, agentKey string) string {
	if tsx == nil {
		return ""
	}
	data := tsx.graphOverviewData()
	// coverage 是给规划者判断"哪类测得少"的信号；执行器只关心"我这一轮补什么"，
	// 带着它反而容易诱导执行器去追覆盖度指标而不是补齐攻击面信息。
	delete(data, "coverage")
	b, err := json.Marshal(data)
	if err != nil {
		return ""
	}
	return "\n\n【全局探索态势（只读，用来判断这一轮该补什么）】：\n" +
		"下面是整个任务当前的探索概况——已有资产、事实、漏洞，以及别的 worker 做到哪了。" +
		"你自己的职责是补齐**攻击面基础信息**，所以这里最该看的是：哪些基础信息还缺（登录入口没梳理过？接口清单不全？没有客户端线索？），" +
		"以及**哪些结论已经被别人确认过、不要重复查**。\n" +
		"recent_facts 里每条的 from_intent 是产生它的意图；confidence=inferred 的是推断不是实证，别当成已知事实。" +
		"发现可深入的方向就写成事实交规划者，不要自己去打。\n" +
		string(b)
}

// RunCustomExecutor 用声明 executor_key 的自定义 agent 执行一条意图。
// 与 worker.execute() 的差异只有三处（其余逐行对齐）：
//  1. 系统提示词：renderSystem(cfg.Agent.Key, "", vars)——模板从该 agent 的提示词覆盖链取；
//  2. 意图任务块：RenderIntentTask（A1 导出，与 worker 同文案）；
//  3. ToolSet.worker 名 = "exec:"+cfg.Agent.Key（活动流可追溯是哪个执行器跑的）。
//
// 返回 (终态原因, 写入统计, 错误)，与 worker.Execute 同签名语义，runIntent 终态分流零改动。
func RunCustomExecutor(ctx context.Context, cfg CustomExecutorConfig) (harness.TerminalReason, WriteCounts, error) {
	name := "exec:" + cfg.Agent.Key
	tsx := NewToolSet(cfg.Store, name)
	tsx.SetTaskID(cfg.TaskID)
	coverageEnabled := cfg.Assets == nil || cfg.Assets.CoverageEnabled(cfg.TaskID)
	tsx.SetCoverageEnabled(coverageEnabled)
	if cfg.Assets != nil {
		tsx.SetAssetStore(cfg.Assets, cfg.Assets.Companies())
	}
	tsx.SetOwnerNode(cfg.Intent.ID)         // 发现的资产锚定到本意图 → 任务可见
	tsx.SetEnrich(cfg.Enrich)               // DNS/HTTP 异步补全
	tsx.SetNotifyFinding(cfg.NotifyFinding) // report_finding 落库当场唤醒 planner
	// 工具底座与 worker 同款：WorkerTools + 默认工具族（去 MultiEdit/Glob/Grep）+ agent augment。
	base := append(tsx.WorkerTools(), defaultToolsExcept("MultiEdit", "Glob", "Grep")...)
	ctx = WithRunInfo(ctx, RunInfo{TaskID: cfg.TaskID, ExplorationID: explorationID(cfg.Store), IntentID: cfg.Intent.ID})
	tools, def, cleanup := AugmentTools(ctx, cfg.Agent.Key, base)
	defer cleanup()
	// 本意图的专属工作目录 <workDir>/tasks/<taskID>/i<intentID>（与 worker 同款）。
	runDir := ensureRunDir(cfg.WorkDir, cfg.TaskID, cfg.Intent.ID)
	// 动作审核上下文：工作目录即会话归属（与 worker 同机制；不继承父 run 的 background）。
	ctx = intercept.WithReviewContext(ctx, runDir, intercept.ReviewBackground{})
	// 【增强·P-LOG·A2】启动日志：INFO 记开始执行（排障：这个意图是谁在跑）。
	log.Printf("[executor] 自定义执行器启动：task %d 意图 #%d agent=%s（%s）", cfg.TaskID, cfg.Intent.ID, cfg.Agent.Name, cfg.Agent.Key)
	// 系统提示词：该自定义 agent 的模板（renderSystem 走提示词覆盖链）+ 意图块（A1）+ 启动指令。
	sysBody := renderSystem(cfg.Agent.Key, "", map[string]any{
		"Goal": cfg.Goal, "DataDir": cfg.WorkDir, "Now": time.Now().Format("2006-01-02 15:04"),
	})
	sysBody += RenderIntentTask(cfg.Intent) // A1
	sysBody += "\n\n开始执行上面这条意图：只做它、只产生事实、assets、finding、做完即停。"
	system, boundary := deferredSystem(sysBody, def)
	// 公共装配块（intent_exec_base.go）：权限旁路/代理/工作目录/输出溢出目录/待办。
	// 差异字段在本函数覆写：Provider/SystemPrompt 用本 agent 模板、行预算用 agent 行预算、
	// 墙钟预算用该 agent 的 run_seconds（0 = 不限，任务级 deadline 夹逼由 ctx 层负责 taskclock）、
	// 命中预算 → SDK 收尾一轮（与 worker 同款 settlement 语义）。
	opts := baseAgentOptions(runDir, cfg.WorkDir, cfg.ProxyAddr, cfg.ProxyCACert)
	opts.Provider = cfg.Provider
	opts.SystemPrompt = system
	opts.DynamicBoundary = boundary
	opts.Tools = tools
	opts.DeferredTools = def.Deferred
	opts.UnlockSet = def.Unlock
	opts.MaxTurns = cfg.Agent.MaxTurns // 0 = 不限
	opts.MaxDuration = time.Duration(cfg.Agent.RunSecs) * time.Second
	opts.Settlement = wrapupSettlement(cfg.Agent.Key, []string{"Bash"})
	if cfg.Hooks != nil { // typed-nil guard：只挂非空 hook（避免 harness panic）
		// 信息收集常驻意图额外套一层「周期状态上报」：侦察层主动把进展写成事实，
		// planner 就不必靠翻 trace 来了解侦察到哪了（见 recon_report_hook.go）。
		opts.Hooks = withReconReport(cfg.Hooks, intentIsStanding(cfg.Intent), cfg.TaskID, cfg.Intent.ID)
	}
	// emit 包装：打上执行器名与意图 id，活动流可追溯是哪个执行器跑的。
	emitWrap := wrapIntentEmit(cfg.Emit, name, cfg.Intent.ID)
	// 全局态势：与 worker 对齐（见 renderExecutorGraphOverview 的注释）。
	// 追加在启动消息里而不是 system，是为了让它随每轮重排刷新——常驻意图重排后
	// 需要看到上一轮期间别人新产出的东西。
	overview := renderExecutorGraphOverview(tsx, cfg.Agent.Key)
	input := "执行你领到的意图。" + overview
	// 会话复用：同一条意图被重排多次时（信息收集常驻），续用上次的对话，
	// 否则每轮都从零开始、重复推导已确认的结论。会话 id 与 worker 同构，
	// 但带 exec: 前缀，避免两种执行路径共用同一份 transcript 互相污染。
	var s *agentcore.Session
	if cfg.Transcript != nil {
		opts.Transcript = cfg.Transcript
		opts.SessionID = fmt.Sprintf("exp%d-exec-%s-i%d", explorationID(cfg.Store), cfg.Agent.Key, cfg.Intent.ID)
		s = agentcore.NewSession(opts)
		if resumeErr := s.Resume(opts.SessionID); resumeErr != nil {
			log.Printf("[executor] task %d 意图 #%d 续跑会话读取失败（按全新会话继续）：%v", cfg.TaskID, cfg.Intent.ID, resumeErr)
		} else if len(s.Messages()) > 0 {
			// 续跑也要带态势：上一轮结束后到现在，别的 worker 可能已经把某些基础信息
			// 补齐了。不带就等于拿着旧地图干活，会重复查已经确认过的内容——这恰恰是
			// 常驻意图最该避免的浪费。
			input = "继续执行。" + overview
		}
	} else {
		s = agentcore.NewSession(opts)
	}
	defer s.Close()
	_, reason, err := captureRunSession(ctx, s, input, emitWrap)
	if err != nil {
		// 【增强·P-LOG·A2】异常 WARN（排障：执行器为什么没跑完）。
		log.Printf("[executor] 自定义执行器异常 ⚠ task %d 意图 #%d agent=%s：%v", cfg.TaskID, cfg.Intent.ID, cfg.Agent.Key, err)
		return reason, tsx.Writes(), err
	}
	// 兜底：什么都没写回时落一条事实，保证图上有执行痕迹（与 worker 兜底同语义）。
	if tsx.Writes().Total() == 0 {
		// 【增强·P-LOG·A2】零写占位 INFO（排障：这条占位 fact 是怎么来的）。
		log.Printf("[executor] 自定义执行器零写入兜底：task %d 意图 #%d agent=%s 补占位 fact", cfg.TaskID, cfg.Intent.ID, cfg.Agent.Key)
		_, _ = cfg.Store.AddNode("fact", map[string]any{
			"text": fmt.Sprintf("意图 #%d 已由执行器 %s 执行（无结构化写回）", cfg.Intent.ID, cfg.Agent.Key),
		}, 0, "confirmed", name, []int64{cfg.Intent.ID})
	}
	// 【增强·P-LOG·A2】完成 INFO（排障：跑没跑完、写了多少、怎么收的官）。
	log.Printf("[executor] 自定义执行器完成：task %d 意图 #%d agent=%s 写入=%d 终止=%s", cfg.TaskID, cfg.Intent.ID, cfg.Agent.Key, tsx.Writes().Total(), reason)
	return reason, tsx.Writes(), nil
}

// 【增强·P-EXEC·A2】止
