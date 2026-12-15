// recon_report_hook.go：给「信息收集常驻」执行器加周期性状态上报。
//
// 问题：常驻侦察跑完只把结论写进 fact，planner 想知道「侦察到哪了」只能自己翻
// trace（实测 task49 一轮就翻了 39 次 search_all_worker_traces，每次都是一整轮
// LLM 往返）。侦察层不主动说话，规划层就只能自己去挖。
//
// 做法：按**工具调用次数**计（不是轮次——一轮里可能调十几次工具），累计每
// reconReportEvery 次就在本 run 收尾时注入一条提醒，让它补写一条
// 「【信息收集进展N】」事实，供 planner 直接从 recent_facts 读到。
//
// 为什么注入放在 Stop 而不是 PreToolUse：
//   - PreToolUse 返回 block 的语义是「本次工具调用被拒绝」，harness 把它包成
//     `Blocked by hook: …` 的**错误结果**（is_error=true）交给模型。模型看到错误的
//     第一反应往往是换个方式重试，而不是停下来写摘要——用错误通道传正常指令，
//     语义就是拧的。
//   - Stop 的 blockingErrors 是「追加一条 user 消息并继续」的通道（steerHooks 的
//     空转续跑就靠它），指令以正常对话形式送达，不冒充工具失败。
//
// 频率上限：每 run 至多注入一次（injectedThisRun）。Stop 在模型每次结束时都会被
// 调用，不设这层会在「写事实 → 继续侦察 → 又停」之间反复打断。
package agent

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"

	"norma/harness"
	"norma/llm"
)

// reconReportEvery 是「累计多少次工具调用提醒上报一次」。
//
// 取 12 的依据：实测一个侦察意图一轮约调 8-20 次工具，12 约等于「一轮一次」到
// 「两轮一次」之间；太小会把侦察打断成碎片，太大会让 planner 等太久才看到进展。
const reconReportEvery = 12

// reconReportCounter 是跨 run 存活的计数，按「任务:意图」维度。
//
// 为什么必须在 run 之外：常驻意图会被反复重排，每次重排新建一次 run（也就新建一个
// hook 实例）。计数若跟着实例走，每次都从 0 开始，永远到不了阈值——实测 task50 三轮
// 共 19 次工具调用、单轮最多 7 次，一次上报都没触发。
type reconReportCounter struct {
	// calls 累计工具调用次数（跨 run）。
	calls atomic.Int64
	// reportedAt 上次上报时的 calls 值，用于判断「距上次上报又过了 N 次」。
	reportedAt atomic.Int64
	// fired 已投放次数，用于文案里的 #N。
	fired atomic.Int64
}

// reconReportHook 包装内层 HookRunner，周期注入状态上报提醒。
// 只对信息收集常驻意图启用（见 withReconReport）。
type reconReportHook struct {
	inner   harness.HookRunner
	counter *reconReportCounter
	// injectedThisRun 保证本 run 至多注入一次（见文件头注释）。
	injectedThisRun bool
}

func (h *reconReportHook) PreToolUse(ctx context.Context, name string, input []byte) (bool, string, []byte) {
	// 只计数、不拦截：拦截会被 harness 包成工具失败，误导模型去重试（见文件头）。
	// 内层（guard / steer）的拦截判断仍优先。
	if h.inner != nil {
		if block, msg, upd := h.inner.PreToolUse(ctx, name, input); block {
			return block, msg, upd
		}
	}
	h.counter.calls.Add(1)
	return false, "", nil
}

func (h *reconReportHook) PostToolUse(ctx context.Context, name string, input, result []byte, isErr bool) {
	if h.inner != nil {
		h.inner.PostToolUse(ctx, name, input, result, isErr)
	}
}

func (h *reconReportHook) Stop(ctx context.Context, messages []llm.Message) (bool, []string, string) {
	var (
		prevent  bool
		blocking []string
		msg      string
	)
	if h.inner != nil {
		prevent, blocking, msg = h.inner.Stop(ctx, messages)
	}
	// 内层已硬停、或已要注入自己的续跑消息 → 尊重它，不叠加。
	if prevent || len(blocking) > 0 {
		return prevent, blocking, msg
	}
	if h.injectedThisRun {
		return false, nil, ""
	}
	calls := h.counter.calls.Load()
	if calls-h.counter.reportedAt.Load() < reconReportEvery {
		return false, nil, ""
	}
	h.injectedThisRun = true
	h.counter.reportedAt.Store(calls)
	round := h.counter.fired.Add(1)
	// 文案刻意**不要求复述本轮结论**：那些内容你已经用 record_fact 写过了，
	// 再写一遍只是把同一条信息换措辞塞进 recent_facts，既稀释 planner 的上下文
	// （实测 B 组 18 条 fact 里约 4 条是自我复述），又推高它的单轮延迟。
	//
	// 这条上报的唯一增量价值是**规划者原本看不到的东西**：进度、缺口、卡点。
	// 结论部分一律降级成引用（写 fact id），不重复正文。
	return false, []string{fmt.Sprintf(
		"【周期性状态上报】本次侦察已累计执行 %d 次工具调用。结束这轮前，用 record_fact 写一条**进度**事实（不是结论汇总）："+
			"①**不要复述结论**——本轮已写进图的内容只写一句「本轮结论见 fact #N、#M」，不要重述正文；"+
			"②**下一步最该补什么**（规划者最需要这条，之前没人告诉它）；"+
			"③**卡在哪**（登录墙 / WAF 拦截 / 无响应 / 超出授权范围，写清具体路径与表现）。"+
			"summary 以「【信息收集进展#%d】」开头。写完就正常收尾，不必展开新的侦察。",
		calls, round)}, ""
}

// standingReportCounters 按「任务:意图」存活跨 run 的上报计数。
var standingReportCounters sync.Map // string -> *reconReportCounter

func standingCounterKey(taskID, intentID int64) string {
	return fmt.Sprintf("%d:%d", taskID, intentID)
}

// ForgetStandingReport 清理某意图的累计计数。
func ForgetStandingReport(taskID, intentID int64) {
	standingReportCounters.Delete(standingCounterKey(taskID, intentID))
}

// ForgetStandingReportsForTask 清理某任务下所有意图的累计计数（任务终止时调用）。
// 不清理的话，长期运行的进程会为每个跑过的任务留一条计数（体积很小，但语义上是泄漏）。
func ForgetStandingReportsForTask(taskID int64) {
	prefix := fmt.Sprintf("%d:", taskID)
	standingReportCounters.Range(func(k, _ any) bool {
		if s, ok := k.(string); ok && strings.HasPrefix(s, prefix) {
			standingReportCounters.Delete(k)
		}
		return true
	})
}

// withReconReport 在需要时包一层周期上报 hook。
// standing 为 true（信息收集常驻意图）才启用；其它自定义执行器保持原行为。
func withReconReport(inner harness.HookRunner, standing bool, taskID, intentID int64) harness.HookRunner {
	if !standing {
		return inner
	}
	v, _ := standingReportCounters.LoadOrStore(standingCounterKey(taskID, intentID), &reconReportCounter{})
	return &reconReportHook{inner: inner, counter: v.(*reconReportCounter)}
}
