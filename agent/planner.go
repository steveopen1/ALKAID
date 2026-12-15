// planner.go：规划者——读态势、判目标、生成探索意图的执行循环与态势渲染。
// 主要函数/类型：
//   - Planner / NewPlanner：规划者状态与构造。
//   - Plan：跑一轮规划（装配工具、渲染触发与态势、执行、返回目标是否达成）。
//   - plannerSystem：四级模板覆盖链渲染规划者系统提示词。
//   - TriggerEvent / renderTriggers：本轮触发事件结构及提示词渲染。
//   - renderGraphOverview / intentSummary / workerOutput：图态势概览与意图/产物摘要。
//   - renderPlannerTodos / todoFor：待办渲染与会话待办存储。
package agent

import (
	"artex/db"
	"artex/intercept"
	"artex/prompts"
	"artex/xlog" // 【增强·P-TPL·A4】四级链命中 DEBUG
	"context"
	"encoding/json"
	"fmt"
	"log" // 【增强·P-TPL·A4】四级链回退 WARN
	"norma/agentcore"
	"norma/hook"
	"norma/llm"
	"norma/permission"
	actool "norma/tool"
	"norma/transcript"
	"strings"
	"sync"
)

// Planner is the event-driven LLM planner (docs §4.3): each time the asset or
// exploration graph changes (debounced), it reads the exploration route, queries
// assets, judges whether the task goal is met, and emits 0..N exploration intents
// into the frontier. It is the sole intent generator.
type Planner struct {
	findingRecorder FindingRecorder
	prov            llm.Provider
	model           string
	tx              *transcript.Store // raw LLM conversation persistence (nil = off)
	window          int               // context window in tokens (for compaction)
	windowFn        func() int        // optional dynamic task-chain minimum
	maxTurns        int               // max agent turns per run (0 = unlimited)
	// workerCountResolver 解析本任务的 worker 槽位数，供 graph_overview 的 work_slots 水位展示。
	workerCountResolver func() int
	killWork            func(intentID int64) error             // engine callback to terminate a running work (nil = off)
	steerWork           func(intentID int64, msg string) error // engine callback to steer a running work mid-run (nil = off)
	proxyAddr           string                                 // recording proxy for WebFetch (empty = direct)
	proxyAddrFn         func() string
	proxyCACert         string        // recording proxy's CA cert path (HTTPS verify)
	webSearch           WebSearchOpts // web_search tool backend selection (off by default)
	workDir             string        // shared work dir (surfaced in prompt as artifact-output target)
	injectConstraints   func() bool   // resolver: inject task operation constraints into system prompt? (nil = yes)
	// stallPolicyFn / stallStatsFn 是停滞反思的注入点：
	// 策略配置与运行时统计都从 server 侧读（planner 不该直接依赖 db/tasks）。
	stallPolicyFn func(taskID int64) StallPolicy
	stallStatsFn  func(taskID int64) StallStats
	// 【增强·P-TPL·A4】起 —— 任务级 planner 提示词快照读取器（tasks.planner_prompt_override；
	// 建任务时原子写入，运行中无修改入口；每轮现读保持与其它 resolver 同风格）
	taskPromptFn func() string
	// 【增强·P-TPL·A4】止
	nonStreamingFn func() bool                      // resolver: use non-streaming (Complete) path? (nil = streaming)
	noaEnabledFn   func() bool                      // resolver: use experimental noa compaction? (nil = off)
	maxTokensFn    func() int                       // resolver: per-reply output cap (nil/0 = send no cap)
	thinkingFn     func() (thinking, effort string) // resolver: per-role thinking override (nil = follow profile)
	compactor      *Compactor                       // cold-node compaction (§7); nil = disabled
	// 【增强·审核流 PR1】planner 侧审核流回调：每轮 Plan 注入 ToolSet。
	notifyReview    func(taskID int64)      // §2.6：送审成功唤醒 ReviewRunner（nil = 只靠 60s ticker 兜底）
	reviewEnabledFn func(taskID int64) bool // §2.4：任务级审核总开关即时解析（nil = 不校验）
	// explorationPolicyFn 任务级探索策略即时解析（每轮现读，跟随任务实时配置）。
	// nil = 用默认档位 balanced + 该档默认阈值。
	explorationPolicyFn func(taskID int64) (string, PolicyThresholds)
	// debtFn 推进策略欠账（读基线 → 比对未测数 → 写回），返回新状态。
	// nil = 不做欠账跟踪（始终无宽限，按越界即强制处理）。
	debtFn func(taskID int64, currentUntested int) (db.PolicyDebtState, error)
	// executorCatalogFn renders the list of dispatchable executors into the
	// planner's system prompt. Without it the planner is asked to fill
	// target_executor but never told which keys exist or what they are good
	// at, so it can only guess.
	executorCatalogFn func() string
	checkExecutor     func(key string) error // §2.9.3：target_executor 合法性校验（nil = 不校验）
	// resolveTraffic maps a finding's structured reproduction steps to the real
	// recorded MITM exchange ids (【 证据驱动交付】host callback).
	resolveTraffic func(taskID int64, repro json.RawMessage) json.RawMessage
	// guardStatsFn returns the task's platform-governance counters for
	// graph_overview (blocked / ask / denied). nil = omit the block.
	guardStatsFn func() any
	// hooksFn 返回该任务的 Guard 钩子注册表。planner 也需要它 —— 它会跑 Bash，
	// 而此前 planner/mainagent 完全没有挂 hooks，于是它们的 Bash 既不经过拦截规则
	// 也不经过范围校验，成了比 worker 更宽的旁路。
	hooksFn func() *hook.Registry

	// todos keeps ONE plan-scratchpad per task (keyed by exploration id) so the
	// planner's multi-step plan survives across wake-ups — each Plan() is a fresh
	// session, but the shared store lets it record a serial exploit chain once and
	// dispatch it step-by-step over rounds instead of front-loading it in parallel.
	todoMu sync.Mutex
	todos  map[int64]*actool.TodoStore
}

func NewPlanner(prov llm.Provider, model, workDir string, tx *transcript.Store, window, maxTurns int) *Planner {
	return &Planner{prov: prov, model: model, workDir: workDir, tx: tx, window: window, maxTurns: maxTurns, todos: map[int64]*actool.TodoStore{}}
}

func (p *Planner) SetCompactionWindowResolver(fn func() int) { p.windowFn = fn }

// SetCompactor wires the cold-node compactor (cold-digest §7). Called each
// planner wake-up to advance the round counter, maintain cold stamps, and
// (off the hot path) fold cold nodes into digests. nil = feature disabled.
func (p *Planner) SetCompactor(c *Compactor) { p.compactor = c }

// SetHooks wires the task's Guard hook registry into the planner session.
func (p *Planner) SetHooks(fn func() *hook.Registry) { p.hooksFn = fn }

// SetGuardStats wires a resolver returning this task's guard/intercept counters.
// Read each round so a rebuilt Guard is picked up without rebuilding the Planner.
func (p *Planner) SetGuardStats(fn func() any) { p.guardStatsFn = fn }

// SetWorkerCountResolver 注入「本任务 worker 槽位数」的解析器，供 graph_overview 的
// 封顶本轮派发量（对齐喀秋莎 plan() 的 limit=min(cap, MAX_WORKERS-active)）。
// nil/unset 或返回 0 = 不封顶，保持旧行为。
func (p *Planner) SetWorkerCountResolver(fn func() int) { p.workerCountResolver = fn }

func (p *Planner) resolvedWorkerCount() int {
	if p.workerCountResolver == nil {
		return 0
	}
	return p.workerCountResolver()
}

// SetNonStreaming wires a resolver deciding whether runs use the non-streaming
// model path (true = non-streaming). nil/unset = streaming (default).
func (p *Planner) SetNonStreaming(fn func() bool) { p.nonStreamingFn = fn }

func (p *Planner) nonStreaming() bool { return p.nonStreamingFn != nil && p.nonStreamingFn() }

// SetNoaEnabled wires a resolver deciding whether runs use the experimental noa
// context-compression mechanism. nil/unset = off (built-in compaction). Read per
// run so the settings toggle takes effect without rebuilding the agent.
func (p *Planner) SetNoaEnabled(fn func() bool) { p.noaEnabledFn = fn }

// SetMaxTokens wires a resolver for the per-reply output cap. nil/unset or 0 =
// send no cap and let the endpoint decide. Read per run, like nonStreaming.
func (p *Planner) SetMaxTokens(fn func() int) { p.maxTokensFn = fn }

// SetThinking wires a per-run resolver for this role's thinking override
// ("" = follow profile, "enabled"/"disabled"; effort "off" suppresses the effort
// field). nil/unset keeps the profile-wide setting.
func (p *Planner) SetThinking(fn func() (thinking, effort string)) { p.thinkingFn = fn }

func (p *Planner) thinking() (thinking, effort string) {
	if p.thinkingFn == nil {
		return "", ""
	}
	return p.thinkingFn()
}

func (p *Planner) maxTokens() int {
	if p.maxTokensFn == nil {
		return 0
	}
	return p.maxTokensFn()
}

func (p *Planner) compactionWindow() int {
	if p.windowFn != nil {
		return p.windowFn()
	}
	return p.window
}

// SetProxy points the planner's WebFetch at the recording proxy plus the CA cert
// it trusts to verify HTTPS through it (empty addr = direct).
func (p *Planner) SetProxy(addr, caCert string)      { p.proxyAddr, p.proxyCACert = addr, caCert }
func (p *Planner) SetProxyProvider(fn func() string) { p.proxyAddrFn = fn }

// SetWebSearch selects the web_search backend for the planner (off by default).
func (p *Planner) SetWebSearch(o WebSearchOpts) { p.webSearch = o }

// SetConstraintInject wires a resolver deciding whether this task's operation
// constraints get injected into the planner system prompt. Read per round so the
// settings toggle takes effect without rebuilding the agent. nil = inject (default).
func (p *Planner) SetConstraintInject(fn func() bool) { p.injectConstraints = fn }

// ═══ ALKAID 增强 · [P-TPL·A4 planner 提示词四级链] ═══
// 功能介绍：SetTaskPromptOverride 接线任务级提示词快照读取器（四级链第①级来源），
//
//	仿 :101 SetConstraintInject 风格；nil = 无任务级覆盖（落②③④）。
//
// 日期：2026-10-21
// SetStallReview 注入停滞反思的策略读取与运行时统计。
//
// 两者分开注入而不是合并成一个：策略是慢变的（用户配置），
// 统计是快变的（每轮都变），调用方实现起来的成本也不一样。
func (p *Planner) SetStallReview(policyFn func(int64) StallPolicy, statsFn func(int64) StallStats) {
	p.stallPolicyFn = policyFn
	p.stallStatsFn = statsFn
}

// StallStats 是判定停滞需要的运行时事实（由 server 侧填充）。
type StallStats struct {
	ActiveMinutes int
	Rounds        int
	HighVerified  int
	MidVerified   int
}

// stallCheck 判断本轮是否该插入停滞反思。
//
// 任一注入点缺失就返回 false：宁可漏提示，也不能让 planner 因为拿不到统计而 panic。
func (p *Planner) stallCheck(taskID int64) (bool, string) {
	if p.stallPolicyFn == nil || p.stallStatsFn == nil {
		return false, ""
	}
	policy := p.stallPolicyFn(taskID)
	stats := p.stallStatsFn(taskID)
	return ShouldReflect(StallInput{
		Policy:        policy,
		ActiveMinutes: stats.ActiveMinutes,
		Rounds:        stats.Rounds,
		HighVerified:  stats.HighVerified,
		MidVerified:   stats.MidVerified,
	})
}

func (p *Planner) SetTaskPromptOverride(fn func() string) { p.taskPromptFn = fn }

// taskPromptOverride 每轮现读任务级快照（空串=未设置）。
func (p *Planner) taskPromptOverride() string {
	if p.taskPromptFn == nil {
		return ""
	}
	return p.taskPromptFn()
}

// evaluatePolicyDebt 判断本轮策略阈值是否越界，并推进欠账计数。
//
// 为什么要跨轮记欠账而不是每轮独立判断：策略越界是"建议先补测"，但如果目标正在
// 逼近，硬转会打断正在出成果的链。给一轮宽限是对的，但必须记账 —— 否则模型
// 可以每轮都以"正在逼近目标"为由无限让位，策略等于不存在。
//
// 判定用**未测资产数的变化**而非意图分类：代码无法可靠区分一条意图是覆盖还是
// 深挖（换个措辞就绕过了），而未测数有没有下降是客观事实。
func (p *Planner) evaluatePolicyDebt(taskID int64, as *db.AssetStore, th PolicyThresholds) PolicyDebt {
	// 拿不到资产库（聊天/无任务上下文）就当作没越界，不干扰。
	if as == nil || taskID <= 0 {
		return PolicyDebt{}
	}
	surface, err := as.UntestedSurfaceWithSources(taskID, th.StaleMinutes, 1)
	if err != nil || surface == nil {
		return PolicyDebt{}
	}
	// 覆盖度分母：越界判定需要占比。
	cov, err := as.TaskCoverageWithSources(taskID)
	if err != nil || cov == nil {
		return PolicyDebt{}
	}

	overdue := surface.Total >= th.UntestedMinCount
	if cov.Denominator > 0 {
		pct := surface.Total * 100 / cov.Denominator
		// 两个条件必须同时成立才算越界（与提示词里的表述一致）。
		overdue = overdue && pct >= th.UntestedPct
	} else {
		// 分母为 0（范围未锚定）：只看绝对数。
		overdue = surface.Total >= th.UntestedMinCount
	}

	// 未接线（测试/其他入口）：不做欠账跟踪，越界即按"无宽限"处理。
	// 这是保守方向 —— 宁可多补测，也不要因为缺少记账而让策略失效。
	if p.debtFn == nil {
		return PolicyDebt{DeferredMinutes: MaxPolicyDebtMinutes, Overdue: overdue}
	}
	st, err := p.debtFn(taskID, surface.Total)
	if err != nil {
		return PolicyDebt{Overdue: overdue}
	}
	return PolicyDebt{DeferredMinutes: st.DeferredMinutes, Overdue: overdue}
}

// wantConstraints reports whether constraint injection is enabled (default yes).
func (p *Planner) wantConstraints() bool { return p.injectConstraints == nil || p.injectConstraints() }

// todoFor returns the task's persistent planning todo store, creating it on first
// use. Shared across all of this task's planner wake-ups.
func (p *Planner) todoFor(expID int64) *actool.TodoStore {
	p.todoMu.Lock()
	defer p.todoMu.Unlock()
	s := p.todos[expID]
	if s == nil {
		s = actool.NewTodoStore()
		p.todos[expID] = s
	}
	return s
}

// SetKillWork wires the engine's per-work terminate callback so the planner's
// kill_work tool can stop a single running worker.
func (p *Planner) SetKillWork(fn func(intentID int64) error) { p.killWork = fn }

// SetSteerWork wires the engine's per-work steering callback so the planner's
// steer_work tool can inject a mid-run course-correction into a running worker.
func (p *Planner) SetSteerWork(fn func(intentID int64, msg string) error) { p.steerWork = fn }

// 【增强·审核流 PR1/§2.6】SetNotifyReview wires the ReviewRunner wake channel for
// the planner's add_review_intent（送审即唤醒，不再空等一个扫描周期）。
func (p *Planner) SetNotifyReview(fn func(taskID int64)) { p.notifyReview = fn }

// 【增强·审核流 PR1/§2.4】SetReviewEnabled wires the per-task review gate resolver
// (tasks.review_enabled，落库前即时现读)。
func (p *Planner) SetReviewEnabled(fn func(taskID int64) bool) { p.reviewEnabledFn = fn }

// SetExplorationPolicy 注入任务级探索策略解析器（每轮现读 tasks.exploration_policy）。
func (p *Planner) SetExplorationPolicy(fn func(taskID int64) (string, PolicyThresholds)) {
	p.explorationPolicyFn = fn
}

// SetPolicyDebt 注入欠账推进函数（读写 tasks.policy_debt / policy_debt_base）。
func (p *Planner) SetPolicyDebt(fn func(taskID int64, currentUntested int) (db.PolicyDebtState, error)) {
	p.debtFn = fn
}

// SetExecutorCatalog wires the renderer that tells the planner which
// executors exist and what each is good at.
func (p *Planner) SetExecutorCatalog(fn func() string) { p.executorCatalogFn = fn }

// 【增强·审核流 PR1+PR8/§2.9.3】SetExecutorChecker wires the target_executor validator
// (server 侧复用 engine.resolveExecutor)。
func (p *Planner) SetExecutorChecker(fn func(key string) error) { p.checkExecutor = fn }

// renderPlannerTodos formats the persistent planning todo for injection into the
// wake-up prompt (empty when there are no todos yet — first wake-up).
func renderPlannerTodos(items []actool.Todo) string {
	if len(items) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n\n【你的规划待办（跨唤醒保留，上一轮你写的）】：\n")
	for _, it := range items {
		mark := map[actool.TodoStatus]string{actool.TodoPending: "☐", actool.TodoInProgress: "▶", actool.TodoCompleted: "✔"}[it.Status]
		if mark == "" {
			mark = "☐"
		}
		b.WriteString(fmt.Sprintf("  %s %s\n", mark, it.Content))
	}
	b.WriteString("据此推进：只对【前置步骤已完成 / 其依赖的 fact 已存在】的下一步派意图；用 TodoWrite 更新清单（把已被 fact 满足的步骤标 completed）。不要重复派已在清单里 pending/in_progress 的步骤。")
	return b.String()
}

// TriggerEvent describes what concretely caused this planning round to fire, so
// the planner looks first at the actual change instead of re-scanning the whole
// overview. Kind:
//
//	"done"    — a worker finished intent IntentID (its output conclusion is fetched).
//	"finding" — a worker reported a finding on intent IntentID (Detail = 摘要).
//	"goal"    — the human (via 主 agent 的 set_goals) added one OR MORE goals in a
//	            single call (Goals = 本次新增的目标文本，1+ 条；set_goals 支持批量).
//	"goal_deleted" — the human deleted a goal from 总览的目标管理 (Detail = 被删目标文本).
//	"goal_edited"  — the human edited a goal from 总览的目标管理 (OldGoal→NewGoal 文本).
//	"cancelled" — the human deleted intent IntentID (Detail = 删除原因). The intent is
//	            stopped (not deleted) and the reason is attached to it as a fact.
//	"revision_requested" — 意图 IntentID 被审核驳回退回修订（Detail = 驳回理由）。
//	            【增强·审核流 PR5/§4.2.3】三件套之一：本 case 必须存在——switch 无枚举
//	            校验，漏加 case 会静默落进 default(="done") 文案，既不报错也不像驳回。
type TriggerEvent struct {
	Kind     string
	IntentID int64
	Detail   string
	Summary  string   // Kind=="cancelled" 专用：删除前捕获的意图摘要（真删除后节点已不存在，无法再查）
	Goals    []string // Kind=="goal" 专用：本次 set_goals 新增的目标文本（1 条或多条）
	OldGoal  string   // Kind=="goal_edited" 专用：修改前的目标文本
	NewGoal  string   // Kind=="goal_edited" 专用：修改后的目标文本
	Hints    []string // Kind=="hint" 专用：本次 add_hint 新增的提示文本（1 条或多条）
}

// renderTriggers spells out the change(s) that fired this round: for a finished
// worker — which intent + its output conclusion; for a finding — which intent +
// what was found. Empty for time/heartbeat wakes. Reads the store (best-effort;
// a blank field never blocks the round).
func renderTriggers(ts *db.ExplorationStore, evs []TriggerEvent) string {
	if len(evs) == 0 || ts == nil {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n\n【本次触发本轮的实际变动（先看这里，再决定是否补方向）】：")
	for _, ev := range evs {
		switch ev.Kind {
		case "goal":
			if len(ev.Goals) == 1 {
				b.WriteString(fmt.Sprintf("\n- 人（主 agent）新增了一个目标：%s —— 新的待达成目标，请据此补充探索方向（若尚无对应意图）。", ev.Goals[0]))
			} else {
				b.WriteString(fmt.Sprintf("\n- 人（主 agent）新增了 %d 个目标：%s —— 均为新的待达成目标，请逐一为尚无对应意图的目标补充探索方向。", len(ev.Goals), strings.Join(ev.Goals, "；")))
			}
		case "hint":
			if len(ev.Hints) == 1 {
				b.WriteString(fmt.Sprintf("\n- 人（主 agent）新增了一条战略提示：%s —— 已挂到探索图上，请据此调整/补充探索方向（若尚无对应意图）。", ev.Hints[0]))
			} else {
				b.WriteString(fmt.Sprintf("\n- 人（主 agent）新增了 %d 条战略提示：%s —— 均已挂到探索图上，请逐一据此调整/补充探索方向。", len(ev.Hints), strings.Join(ev.Hints, "；")))
			}
		case "goal_deleted":
			b.WriteString(fmt.Sprintf("\n- 人删除了该目标：%s —— 该目标已移除，请据此重判剩余目标/方向（不必再为它派意图）。", ev.Detail))
		case "goal_edited":
			b.WriteString(fmt.Sprintf("\n- 人修改了目标，由「%s」变为「%s」—— 请据新目标调整探索方向（原方向若已不适用请停派）。", ev.OldGoal, ev.NewGoal))
		case "finding":
			b.WriteString(fmt.Sprintf("\n- 意图 #%d（%s）的 worker 报告了一个 finding：%s", ev.IntentID, intentSummary(ts, ev.IntentID), ev.Detail))
		case "cancelled":
			// 意图内容优先用删除时捕获的 Summary（真删除后节点已不存在，intentSummary 查不到）。
			sm := ev.Summary
			if sm == "" {
				sm = intentSummary(ts, ev.IntentID)
			}
			b.WriteString(fmt.Sprintf("\n- 意图 #%d 由用户删除，意图内容是：%s、删除原因是：%s。该意图已删除（不再执行）；请据此重新规划。", ev.IntentID, sm, ev.Detail))
		case "revision_requested":
			// 【增强·审核流 PR5/§4.2.3】驳回退回修订：明确指向修订同一节点，禁止新建替代。
			b.WriteString(fmt.Sprintf(
				"\n- 意图 #%d 被审核驳回，理由：%s。请用 update_intent 修改这条意图本身"+
					"（不要新建替代意图，不要丢掉它的资产与血缘），改完会自动重新送审。",
				ev.IntentID, ev.Detail))
		default: // "done"
			b.WriteString(fmt.Sprintf("\n- 意图 #%d（%s）的 worker 结束，输出结论：%s", ev.IntentID, intentSummary(ts, ev.IntentID), workerOutput(ts, ev.IntentID)))
			if fids := factIDsYielded(ts, ev.IntentID); fids != "" {
				b.WriteString(fmt.Sprintf("；本意图新产生的事实 id：%s ", fids))
			}
		}
	}
	b.WriteString("\n（完整细节可 node_detail / get_worker_output / list_findings 再查。）")
	return b.String()
}

// factIDsYielded lists the fact ids an intent produced this run as "#12、#15", so the
// planner can jump straight to the round's incremental facts. Empty (best-effort) when
// the intent yielded no facts or the lookup fails.
func factIDsYielded(ts *db.ExplorationStore, id int64) string {
	ids, err := ts.FactsYielded(id)
	if err != nil || len(ids) == 0 {
		return ""
	}
	parts := make([]string, len(ids))
	for i, fid := range ids {
		parts[i] = fmt.Sprintf("#%d", fid)
	}
	return strings.Join(parts, "、")
}

// intentSummary reads an intent node's one-line summary (best-effort, "?" on miss).
func intentSummary(ts *db.ExplorationStore, id int64) string {
	n, err := ts.GetNode(id)
	if err != nil || n == nil {
		return "?"
	}
	var p map[string]any
	if json.Unmarshal(n.Payload, &p) == nil {
		if s, ok := p["summary"].(string); ok && s != "" {
			return s
		}
	}
	return "?"
}

// workerOutput returns the finished worker's conclusion for an intent — the last
// 'result' (else 'text') activity's full detail, truncated. Same source get_worker_output uses.
func workerOutput(ts *db.ExplorationStore, id int64) string {
	acts, _, err := ts.ActivityList(&id, 0, 1000)
	if err != nil {
		return "(取输出失败)"
	}
	var pick *db.Activity
	for i := range acts {
		if acts[i].Kind == "result" {
			pick = &acts[i]
		} else if acts[i].Kind == "text" && pick == nil {
			pick = &acts[i]
		}
	}
	if pick == nil {
		return "(该 work 尚无输出记录)"
	}
	out, _ := ts.ActivityDetail(pick.ID)
	if out == "" {
		out = pick.Summary
	}
	return truncOutput(out, 800)
}

// truncOutput caps a worker-output blob so the trigger context doesn't bloat the
// system prompt every round; full text is one get_worker_output call away.
func truncOutput(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + " …（已截断，完整见 get_worker_output）"
}

// renderGraphOverview folds the pre-computed graph_overview snapshot into the
// wake-up prompt so the planner starts each round with the full situation in
// hand — saving the round-trip it would otherwise spend calling the tool. It is
// the exact same JSON graph_overview would return; deeper detail is still one
// tool call away (node_detail / list_facts / …).
func renderGraphOverview(data map[string]any) string {
	b, err := json.Marshal(data)
	if err != nil {
		return "" // fall back to the model calling graph_overview itself
	}
	return "\n\n【本轮态势（graph_overview 预取，等同你调用该工具的返回；需要细节再按需调 node_detail/list_facts 等）】：\n" + string(b)
}

// plannerDefaultTmpl is the built-in EDITABLE body (段 [A]) of the planner prompt,
// seeded into agent_prompts. Goal is a {{.Goal}} template var; the 中间产物输出规约
// tail is code-owned (artifactSpec) and appended by plannerSystem after rendering.
var plannerDefaultTmpl = prompts.Text("planner")

// ═══ ALKAID 增强 · [P-TPL·A4 planner 提示词四级链] ═══
// 功能介绍：plannerSystem 四级优先级链（m00521 拍板）——
//
//	① 任务级覆盖（tasks.planner_prompt_override 快照：手改 planner_prompt / 模板正文快照）
//	② 全局 DB（agent_prompts 覆盖链，PromptOverride 现状）
//	③ planner_templates 默认模板（只兜直写库建任务的边角路径——正常路径 S13 已快照进①）
//	④ 内置默认（plannerDefaultTmpl）
//	渲染失败逐级回退；代码占有的尾部规约（artifactSpec）渲染后追加，任何一级不可覆盖。
//
// 日期：2026-10-21
func plannerSystem(goal, dataDir, workDir, taskOverride string) string {
	vars := PlannerVars{Goal: goal, DataDir: dataDir, Now: nowStr()}
	// ① 任务级覆盖快照
	if strings.TrimSpace(taskOverride) != "" {
		if out, err := renderTmpl(taskOverride, vars); err == nil {
			// 【增强·P-LOG·A4】命中①任务级覆盖（DEBUG 级）
			xlog.Debugf("[planner] plannerSystem 命中①任务级覆盖：bytes=%d", len(taskOverride))
			return out + plannerExecutionModeSpec(goal) + artifactSpec(workDir) + discretionSpec()
		} else {
			// 【增强·P-LOG·A4】渲染失败回退（WARN 级）
			log.Printf("[planner] plannerSystem 渲染失败 ⚠ 回退下一级：level=1 err=%v", err)
		}
	}
	// ② 全局 DB 覆盖链（agent_prompts，PromptOverride 现状）
	if PromptOverride != nil {
		if t, ok := PromptOverride("planner"); ok && t != "" {
			if out, err := renderTmpl(t, vars); err == nil {
				// 【增强·P-LOG·A4】命中②全局 DB 覆盖（DEBUG 级）
				xlog.Debugf("[planner] plannerSystem 命中②全局 DB 覆盖：bytes=%d", len(t))
				return out + plannerExecutionModeSpec(goal) + artifactSpec(workDir) + discretionSpec()
			} else {
				log.Printf("[planner] plannerSystem 渲染失败 ⚠ 回退下一级：level=2 err=%v", err)
			}
		}
	}
	// ③ planner_templates 默认模板（is_default 行；只兜直写库建任务的边角路径）
	if PlannerDefaultTemplateBodyFn != nil {
		if body := PlannerDefaultTemplateBodyFn(); body != "" {
			if out, err := renderTmpl(body, vars); err == nil {
				// 【增强·P-LOG·A4】命中③模板库默认模板（DEBUG 级）
				xlog.Debugf("[planner] plannerSystem 命中③模板库默认模板：bytes=%d", len(body))
				return out + plannerExecutionModeSpec(goal) + artifactSpec(workDir) + discretionSpec()
			} else {
				log.Printf("[planner] plannerSystem 渲染失败 ⚠ 回退下一级：level=3 err=%v", err)
			}
		}
	}
	// ④ 内置默认（渲染失败=模板自身坏，返回未渲染原文兜底）
	// 【增强·P-LOG·A4】命中④内置默认模板（DEBUG 级）
	xlog.Debugf("[planner] plannerSystem 命中④内置默认模板")
	if out, err := renderTmpl(plannerDefaultTmpl, vars); err == nil {
		return out + plannerExecutionModeSpec(goal) + artifactSpec(workDir) + discretionSpec()
	}
	return plannerDefaultTmpl + plannerExecutionModeSpec(goal) + artifactSpec(workDir) + discretionSpec()
}

// Plan runs one planning round. emit, if non-nil, receives the planner's execution
// steps (so users can see how it reads the situation and judges goals — the
// planner is the intent generator and was previously a black box). Returns whether
// the planner judged the goal met.
// triggers carries the concrete change(s) that fired this round — worker(s) done
// and/or finding(s) reported (may be several — the engine debounces a burst; empty
// for time/heartbeat wakes). They are spelled out at the top of the prompt so the
// planner looks first at the actual change (which intent, its output/finding).
func (p *Planner) Plan(ctx context.Context, taskID int64, as *db.AssetStore, ts *db.ExplorationStore, goal string, triggers []TriggerEvent, emit func(db.Activity)) (met bool, reason string, err error) {
	// cold-digest §2.3/§7: advance this task's planner-round counter, maintain the
	// cold_since_round stamps, and (if a threshold is hit) kick off background
	// compaction. Synchronous part is cheap (a few queries); the LLM compaction
	// runs in a detached goroutine so it never adds latency to this round.
	p.compactor.OnPlannerRound(ctx, ts)
	tsx := NewToolSet(ts, "planner")
	tsx.SetFindingRecorder(p.findingRecorder)
	tsx.SetTrafficResolver(p.resolveTraffic)
	if as != nil {
		tsx.SetAssetStore(as, as.Companies())
	}
	tsx.SetTaskID(taskID)
	tsx.SetGuardStats(p.guardStatsFn)
	tsx.SetWorkerCount(p.resolvedWorkerCount()) // work_slots 水位展示用；0=未知
	tsx.SetCoverageEnabled(as == nil || as.CoverageEnabled(taskID))
	// default 档不启用仲裁：stale 阈值用中性默认，且不推进欠账。
	// untested_surface.stale 的判定阈值跟随任务级策略：深度优先的任务里
	// 6 小时没碰不算"陈旧"，广度优先里 1 小时就算。渲染上下文和提示词里的
	// 仲裁阈值必须是同一套数字，否则模型会按提示词判定却看到不一样的数据。
	policyForTools := PolicyBalanced
	var policyOverride PolicyThresholds
	if p.explorationPolicyFn != nil {
		raw, th := p.explorationPolicyFn(taskID)
		policyForTools = NormalizePolicy(raw)
		policyOverride = th
	}
	resolvedThresholds := ResolveThresholds(policyForTools, policyOverride)
	tsx.SetStaleMinutes(resolvedThresholds.StaleMinutes)
	// default 档不产生 verdict（那条"该换方向了"的结论是仲裁机制的输出）。
	tsx.SetArbitrationEnabled(ArbitrationEnabled(policyForTools))
	tsx.killWork = p.killWork   // enable kill_work tool (nil = unavailable)
	tsx.steerWork = p.steerWork // enable steer_work tool (nil = unavailable)
	// 【增强·审核流 PR1】审核流三回调注入 planner ToolSet（每轮现接，跟随任务实时配置）。
	tsx.SetNotifyReview(p.notifyReview)
	if p.reviewEnabledFn != nil {
		tsx.SetReviewEnabled(func() bool { return p.reviewEnabledFn(taskID) })
	}
	tsx.SetExecutorChecker(p.checkExecutor)
	if origin, _ := ts.OriginFactID(); origin > 0 {
		tsx.SetOwnerNode(origin) // planner-side anchors default to the task root (origin fact)
	}
	// 领域工具 + 基础默认工具集（Read/Write/Edit/MultiEdit/LS/Glob/Grep/Bash）
	// 资产覆盖度功能关闭时剔除 add_task_scope/list_untested_assets（不入 prompt）。
	base := append(tsx.DropCoverageTools(tsx.PlannerTools()), actool.DefaultTools()...)
	ctx = WithRunInfo(ctx, RunInfo{TaskID: taskID, ExplorationID: explorationID(ts)})
	tools, def, cleanup := AugmentTools(ctx, "planner", base)
	defer cleanup()
	// 关键态势（刚完成的意图 + 预取的完整图）改放【本轮 user 输入】(见下方 input)，system
	// 只留静态规划正文。move-out 让 system 每轮稳定、更利于缓存；代价是若单轮变长，态势可能
	// 被 compaction 压缩（planner 单轮通常短，风险低）。situational 会拼进下方 input。
	situational := renderTriggers(ts, triggers) + renderGraphOverview(tsx.graphOverviewData())
	// 任务级 deadline / 终局模式(经 ctx 注入,见 taskclock.go)。终局那一轮把任务超时
	// planner 收尾词作为【本轮操作指令】拼进本轮 user 输入(随 situational),让它只做最后
	// 目标判定、不产新意图。
	tc := taskClockFrom(ctx)
	if tc.Final {
		situational += "\n\n【任务终局收尾（本轮特殊指令，覆盖上面的常规规划流程）】：" + resolveTaskTimeoutWrapup("planner")
	}
	// ── 停滞反思（任务级可配置）──
	//
	// 为什么放在这里而不是 system prompt：
	//   1. system 每轮保持不变才利于缓存；
	//   2. 停滞判断依赖运行时状态（已跑多久、几轮、有没有新成果），必须现算。
	//
	// 放在 planner 的本轮 user 输入里，和 situational 一起送进去——
	// 模型会把它当作「本轮特殊指令」，优先级高于常规规划流程。
	if p.stallPolicyFn != nil {
		if triggered, reason := p.stallCheck(taskID); triggered {
			situational += BuildStallPrompt(true, reason)
		}
	}

	// 本任务的工作目录 <workDir>/tasks/<taskID>，先建好。
	taskDir := ensureRunDir(p.workDir, taskID, 0)
	ctx = intercept.WithReviewContext(ctx, taskDir, intercept.ReviewBackground{})
	sysBody := plannerSystem(goal, p.workDir, taskDir, p.taskPromptOverride()) // 【增强·P-TPL·A4】第①级任务级快照
	// 【增强·审核流 PR1/审核-2 P0】开审核的任务必须显式送审：该指令对全部四级模板一律追加
	// （含用户自定义模板），保证 add_intent 直投不会在审核任务里绕过待审队列。
	if p.reviewEnabledFn != nil && p.reviewEnabledFn(taskID) {
		sysBody += "\n\n【意图审核已开启（最高优先级约束）】：本任务开启了人工审核流——创建新意图必须改用 add_review_intent 送审（参数同 add_intent，另可带 target_executor 预选执行器、replaces 标注替代的旧意图）；不要用 add_intent 直投 open。被驳回的意图（概览 rejected_intents 块，附驳回理由）用 update_intent 修订原稿后自动重送审；确认无价值的用 cancel_intent 取消（reason 必填）。"
	}
	// 探索策略：把「深度优先 vs 广度覆盖」的仲裁从软提示升级为任务级可配的硬规则。
	// 每轮现读，用户在任务配置里改档位后下一轮就生效。
	//
	// 欠账机制：阈值越界时先给一轮宽限（允许深挖），但要看下一轮未测数有没有下降。
	// 连续让位到上限后不再宽限 —— 否则"宽限"变成永久豁免，等于策略不存在。
	// default 档不计算欠账：既不读也不写 policy_debt，保持原版行为零副作用。
	var policyDebt PolicyDebt
	if ArbitrationEnabled(policyForTools) {
		policyDebt = p.evaluatePolicyDebt(taskID, as, resolvedThresholds)
	}
	if p.wantConstraints() {
		// 与 worker 对称：任务级操作约束必须进入 planner 的 system prompt，否则
		// planner 派生意图时看不到 allow/deny 边界（详见 worker.go 同一处注释）。
		sysBody += constraintBlock(ts)
	}
	// 策略块放在约束块【之后】：约束的正文声明「凌驾于下方一切探索/拓面启发式」，
	// 策略正属于这类启发式。顺序放对，再配合策略块自身的优先级声明，双层保证
	// 模型不会把调度偏好当成硬约束。
	sysBody += "\n\n" + PolicyPromptBlock(policyForTools, resolvedThresholds, policyDebt)
	// 可用执行器清单：planner 被要求填 target_executor，就必须告诉它有哪些
	// 可填、每个擅长什么，否则只能凭空猜 key。
	if p.executorCatalogFn != nil {
		if cat := p.executorCatalogFn(); cat != "" {
			sysBody += cat
		}
	}
	system, boundary := deferredSystem(sysBody, def)
	// planner 无自身墙钟预算;有 deadline 时把 MaxDuration 夹逼到剩余,让在跑的规划轮在
	// 任务到点时进收尾(因超时→任务超时词,因步数→per-run 词)。
	maxDur, clamped := clampMaxDuration(tc.DeadlineUnix, 0)
	settle := wrapupSettlement("planner", nil)
	if tc.DeadlineUnix > 0 {
		settle = wrapupSettlementForTask("planner", nil, clamped)
	}
	proxyAddr := p.proxyAddr
	if p.proxyAddrFn != nil {
		proxyAddr = p.proxyAddrFn()
	}
	// 按角色的思考开关覆盖（agents.thinking_mode）："" 跟随 profile。
	thinkingType, thinkingEffort := p.thinking()
	opts := agentcore.Options{
		Provider:        p.prov,
		SystemPrompt:    system,
		DynamicBoundary: boundary,
		Tools:           append(tools, deepSeekTools(p.webSearch)...),
		DeferredTools:   def.Deferred,
		UnlockSet:       def.Unlock,
		PermissionMode:  permission.ModeBypass,
		EnableWebFetch:  true, // 走记录代理留痕；载入代理 CA 验证 MITM 重签的 HTTPS 证书
		WebFetchProxy:   proxyAddr,
		WebFetchCACert:  p.proxyCACert,
		// 联网搜索(可选)。ddgs 无需 key；brave-free 需 BraveKey；tavily 需 TavilyKey。
		// WebSearchProxy 是独立出口代理(http/https/socks5)，与记录流量的 MITM 代理无关；空则直连。
		EnableWebSearch:       p.webSearch.Enabled,
		WebSearchBackend:      p.webSearch.Backend,
		BraveSearchAPIKey:     p.webSearch.BraveKey,
		TavilySearchAPIKey:    p.webSearch.TavilyKey,
		DeepSeekSearchBaseURL: p.webSearch.DeepSeekBaseURL,
		DeepSeekSearchAPIKey:  p.webSearch.DeepSeekAPIKey,
		DeepSeekSearchModel:   p.webSearch.DeepSeekModel,
		WebSearchProxy:        p.webSearch.Proxy,
		BashEnv:               proxyEnv(proxyAddr, p.proxyCACert), // Bash 子命令默认走代理+信任 CA
		WorkingDir:            taskDir,                            // 本任务工作目录 <workDir>/tasks/<taskID>
		Root:                  p.workDir,                          // 文件工具硬边界（同 worker）
		ToolOutputDir:         cmdOutDir(taskDir),
		MaxTurns:              p.maxTurns, // 0 = unlimited (configurable in agent management)
		MaxDuration:           maxDur,     // 0=不限;有 deadline 时=距 deadline 剩余
		Compaction:            compactionConfig(p.compactionWindow()),
		// 跨唤醒共享的规划待办：让串行链在多轮之间保留（session 是新的，store 不是）。
		Todos: p.todoFor(ts.ID()),
		// 命中【本轮】步数预算→ SDK 跑收尾:把本轮已想清楚的结论落地(该派的 add_intent、
		// 能证的 prove_goal、串行链记 TodoWrite),而非停止规划——planner 之后仍会被反复唤醒。
		// clamped(被任务 deadline 夹逼)时改用 PromptByReason(见 wrapupSettlementForTask)。
		Settlement:      settle,
		NonStreaming:    p.nonStreaming(), // 该 profile 选非流式时走 Provider.Complete
		MaxTokens:       p.maxTokens(),    // 0 = 不发上限,由服务端默认值决定
		Thinking:        thinkingType,     // 按角色覆盖思考开关(""=跟随 profile)
		ReasoningEffort: thinkingEffort,
	}
	if p.hooksFn != nil {
		opts.Hooks = p.hooksFn()
	}
	if p.tx != nil { // persist raw LLM conversation; one accumulating file per task's planner
		opts.Transcript = p.tx
		opts.SessionID = fmt.Sprintf("exp%d-planner", ts.ID())
	}
	// 实验功能:开启后由 noa 接管上下文压缩(归档集中在 <workDir>/noa/<SessionID> 下,持久)。
	noaSession := fmt.Sprintf("exp%d-planner", ts.ID())
	enableNoa(&opts, p.noaEnabledFn, p.workDir, noaSession, noaWarn(noaSession))
	// 态势（刚完成的意图 + 完整图）现在拼进本轮 user 输入（见下方 input）。user 里还有
	// 指令 + 跨唤醒待办（todo 是模型自己的规划便签，可再生，放 user 即可）。
	// 开场白按「本轮有无具体变动」分两种：有变动 → 指向下方【实际变动】块；无变动
	// (心跳定时巡检 / hint / 恢复等) → 别谎称"图发生了变化",转而提示顺带复查在跑意图。
	lead := "刚有具体变动（见下面的【本次触发本轮的实际变动】），据此规划下一步："
	if len(triggers) == 0 {
		lead = "本轮是**定时巡检（心跳到点）/无具体变动信号**的唤醒——图不一定有新变动。顺带复查在跑意图：长时间无进展或跑偏的用 steer_work 纠偏、方向整个错的用 kill_work 止损；再判定目标、决定是否补方向："
		// 心跳/无变动唤醒时,若全图已无任何 open 或 running 意图 → 探索已停摆(没 worker 在跑、
		// 也没排队方向)。明确告知 planner 并强制其本轮补出新方向,别只复查在跑意图后空转一轮。
		if active, err := ts.HasActiveIntent(); err == nil && !active {
			lead = "本轮是**定时巡检（心跳到点）**的唤醒,且当前**已没有任何 open 或 running 的意图**——没有 worker 在跑、也没有排队中的方向,探索已停摆。你**必须**在本轮产出一个或多个向目标推进、且与图中既有意图**互不重复**的新意图(不得产出 0 意图);先据下面的态势判定目标是否已达成,未达成则立即补方向："
		}
	}
	input := lead + situational + "\n\n据上面的态势，判定目标。目标已【真正达成】（已拿到目标成果/已确认目标漏洞）时用 prove_goal 逐个标记。**硬底线：只要目标尚未达成、且当前没有任何 open 或 running 意图（frontier_open=0 且 running_intents 为空），本轮就必须产出至少一个向目标推进的意图——此时没有在跑的 work 可等、也没有在排队的方向，产出 0 意图=任务停摆。仅当已有 open/running 意图在推进、或目标已达成时，本轮才可以不产出新意图。**" +
		renderPlannerTodos(opts.Todos.List())
	// MaxDuration 现在会在墙钟到点打断在跑工具并就地进收尾(在活 ctx 上),单轮卡死不再
	// 绕过收尾,无需外部硬 ctx 兜底。ctx 只承载 pause / kill / shutdown。
	_, _, err = captureRun(ctx, opts, input,
		func(r db.Activity) {
			if emit != nil {
				r.Worker = "planner" // planner activity has no intent_id (it generates them)
				emit(r)
			}
		})
	return tsx.GoalMet, tsx.Reason, err
}
