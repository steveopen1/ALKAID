// exploration_stall.go：停滞反思（可配置策略）。
//
// 为什么需要：
//
//	自主渗透最典型的一种失败不是"报错"，而是**在同一个假设下反复换 payload**。
//	系统看起来一直在跑、日志也正常，但产出为零。这种情况下缺的不是算力，
//	而是一次「元认知反思」——回头质疑"我们是不是把某个前提当成了事实"。
//
// 做法（参考 Gatyusha 的 stall-review，按本仓库模型重写并做成可配置策略）：
//
//	触发条件（三者同时满足才触发，避免无病呻吟）：
//	  1. 有效运行时长 ≥ StallMinMinutes（默认 20 分钟）
//	  2. 规划轮次 ≥ StallMinRounds（默认 3 轮）
//	  3. 自上次触发以来**没有新增已验证高危/严重发现**（否则说明还在出成果）
//
//	触发后：往 planner 的【本轮 user 输入】追加一段反思提示词，
//	要求它先自查假设、再提出最多 3 条机制上不同的新方向。
//
// 可配置项（沿用任务级策略列的既有做法，0 = 用默认值）：
//
//	stall_min_minutes  默认 20，范围 5..240
//	stall_min_rounds   默认 3，范围 1..30
//	stall_mode         默认 "balanced"：off（关闭）/ balanced（只看高危）/
//	                   strict（连中危也算"有成果"）
//
// 为什么不放进 system prompt：
//
//	system 每轮保持不变才利于缓存（见 planner.go 的注释）；
//	而且停滞判断依赖运行时状态，必须每轮现算。
package agent

import (
	"fmt"
	"strings"
)

// StallMode 是停滞反思的严格度档位。
const (
	StallModeOff      = "off"      // 完全关闭
	StallModeBalanced = "balanced" // 只有高危/严重发现算"有成果"（默认）
	StallModeStrict   = "strict"   // 连中危也算，更不容易触发
)

// StallPolicy 是任务级的停滞反思配置。
type StallPolicy struct {
	Mode       string
	MinMinutes int
	MinRounds  int
}

// StallPolicyDefaults 是未配置时的默认值。
var StallPolicyDefaults = StallPolicy{
	Mode:       StallModeBalanced,
	MinMinutes: 20,
	MinRounds:  3,
}

// NormalizeStallPolicy 把任务级覆盖值规整成合法策略。
// 非法值一律回落到默认，不让一个手误的配置把机制关掉或开到疯狂。
func NormalizeStallPolicy(mode string, minMinutes, minRounds int) StallPolicy {
	out := StallPolicyDefaults
	switch mode {
	case StallModeOff, StallModeBalanced, StallModeStrict:
		out.Mode = mode
	case "":
		// 未配置，沿用默认
	default:
		out.Mode = StallModeBalanced
	}
	if minMinutes > 0 {
		out.MinMinutes = clampInt(minMinutes, 5, 240)
	}
	if minRounds > 0 {
		out.MinRounds = clampInt(minRounds, 1, 30)
	}
	return out
}

func clampInt(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// StallInput 是判定停滞所需的运行时事实。
type StallInput struct {
	Policy        StallPolicy
	ActiveMinutes int  // 有效运行分钟数（暂停期间不计）
	Rounds        int  // 已完成的规划轮次
	HighVerified  int  // 已验证的高危/严重发现数
	MidVerified   int  // 已验证的中危发现数（strict 模式才用）
	LastTriggered bool // 本任务是否已经触发过（避免每轮都提示）
}

// ShouldReflect 判断本轮是否该插入停滞反思。
//
// 刻意设计成「纯函数」：所有输入都是调用方算好传进来的，
// 便于单测覆盖边界条件，也避免这里偷偷读库。
func ShouldReflect(in StallInput) (bool, string) {
	if in.Policy.Mode == StallModeOff {
		return false, ""
	}
	if in.ActiveMinutes < in.Policy.MinMinutes {
		return false, ""
	}
	if in.Rounds < in.Policy.MinRounds {
		return false, ""
	}
	// 有成果就不算停滞。strict 档把中危也算成果，所以更不容易触发。
	if in.HighVerified > 0 {
		return false, ""
	}
	if in.Policy.Mode == StallModeStrict && in.MidVerified > 0 {
		return false, ""
	}
	reason := fmt.Sprintf("已运行 %d 分钟、完成 %d 轮规划，期间没有新增已验证的高危发现",
		in.ActiveMinutes, in.Rounds)
	return true, reason
}

// StallReviewPrompt 是插入 planner 本轮输入的反思提示词。
//
// 写法上刻意要求「先自查假设、再提新方向」，而不是简单说"换个思路"——
// 后者模型通常只会换 payload。同时明确禁止为了显得有产出而夸大严重度。
const StallReviewPrompt = `【研究停滞：启动元认知反思】

你已经持续探索了一段时间，仍没有取得经验证的高价值成果。现在请暂停惯性重复，采用顶尖漏洞研究者的审稿标准，重新审视自己的研究方法。

先简洁总结（不要写成长篇报告）：
1. 哪些结论有直接证据，哪些只是你一直没有质疑的假设？
2. 你是否过早认定了技术栈、权限模型、入口边界或某条攻击路线？
3. 最近的尝试是否只是在同一种机制下更换方法、参数或 payload？
4. 哪些入口、身份、业务状态、解析层和信任边界一直没有被认真检查？
5. 当前缺少什么信息，导致你只能猜测而不能推进？

然后主动考虑小众思路、偏门机制、跨层组合，允许剑走偏锋，但每个新方向都必须有具体依据和可验证假设。遇到目标侧过滤或限制时，重新分析限制成立的条件、覆盖范围与实现假设，寻找不同机制的替代路径——不要把一次失败当成路线穷尽，也不要把无休止的 fuzz 当成深入研究。

最后提出**最多三条与此前机制实质不同**的新假设。每条说明：
- 新依据，以及它与旧路线的区别；
- 最小验证或证伪实验；
- 可能形成的实际危害；
- 继续投入或停止的判断条件。

选择其中最有依据的一条执行。发现任何问题都要深入验证实际危害、前置条件和影响边界，**不能为了高价值产出而夸大严重程度**。确实没有新依据时，如实记录缺口，不要硬凑。`

// BuildStallPrompt 组装最终插入文本；reason 为空表示不触发。
func BuildStallPrompt(triggered bool, reason string) string {
	if !triggered {
		return ""
	}
	return "\n\n【本轮附加：停滞反思触发】触发依据：" + reason + "。\n" + StallReviewPrompt
}

// StallPolicyFromTask 从任务列读出的三个原始值构造策略。
// 传入 0 表示"未配置"，由 NormalizeStallPolicy 填默认。
func StallPolicyFromTask(mode string, minMinutes, minRounds int) StallPolicy {
	return NormalizeStallPolicy(strings.TrimSpace(mode), minMinutes, minRounds)
}
