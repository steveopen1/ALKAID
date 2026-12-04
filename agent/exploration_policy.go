// exploration_policy.go：任务级探索策略 —— 「深度优先」与「广度覆盖」的仲裁阈值。
// 主要函数/类型：
//   - ExplorationPolicy / PolicyThresholds：三档策略与解析后的阈值。
//   - ResolveThresholds：合并档位默认值与任务级覆盖值。
//   - PolicyPromptBlock：把策略渲染成 planner 提示词里的一段硬约束。
//
// 为什么要做成任务级而不是全局常量：
// 一个授权范围只有单个站点的任务，最优策略是「打穿为止」；一个 300 资产的大范围任务，
// 最优策略是「先把面铺开」。同一个阈值套在所有任务上必然有一半是错的。
//
// 三档的差别只在阈值松紧，仲裁逻辑本身完全一致 —— 避免出现三套并行规则，
// 那样改一处就会漏改另外两处。
package agent

import (
	"fmt"
	"strings"
)

// ExplorationPolicy 是任务的调度倾向。
type ExplorationPolicy string

const (
	// PolicyDefault 原版行为：不注入任何量化仲裁，完全依赖 ARTEX 原版提示词里
	// 的「深度优先于覆盖度」+「保持路线多样 + 服从操作约束」三条软规则。
	//
	// 这是**默认值**，理由：不改变老用户既有行为。新用户想要更强的覆盖保障时
	// 才主动选后三档。
	PolicyDefault ExplorationPolicy = "default"
	// PolicyBalanced 均衡：未覆盖面超过阈值时强制先补测，否则允许深挖。
	PolicyBalanced ExplorationPolicy = "balanced"
	// PolicyDepth 深度优先：几乎不打断正在出成果的链，只在极端情况才转。
	PolicyDepth ExplorationPolicy = "depth"
	// PolicyBreadth 广度优先：先把范围内资产铺满基础测试，再回头深挖。
	PolicyBreadth ExplorationPolicy = "breadth"
)

// PolicyThresholds 是仲裁用的四个阈值。零值表示「用档位默认」，
// 由 ResolveThresholds 填成实际值。
type PolicyThresholds struct {
	// UntestedMinCount 未测资产数达到多少算「覆盖不足」。
	UntestedMinCount int `json:"untested_min_count"`
	// UntestedPct 未测资产占比达到多少算「覆盖不足」（百分数，0-100）。
	UntestedPct int `json:"untested_pct"`
	// StaleMinutes 资产多久没被触碰算「陈旧」。
	StaleMinutes int `json:"stale_minutes"`
	// DryRunStreak 连续多少条意图无产出算「该换方向」。
	DryRunStreak int `json:"dry_run_streak"`
}

// policyDefaults 是各档位的默认阈值。default 档不参与仲裁，故无阈值。
//
// 设计依据（不是拍脑袋的数字）：
//   - balanced 用 10 个 / 25%：10 个以下属于零散尾巴，为它打断深挖不划算；
//     25% 是「四分之一还没碰」——这时继续深挖会让漏测变成系统性问题。
//   - depth 放宽到 30 个 / 60%：只拦「大半个范围还没碰」这种明显失控的情况。
//   - breadth 收紧到 1 个 / 5%：几乎只要还有没测的就先测完。
//   - stale：balanced 6 小时（一个工作时段）、depth 24 小时、breadth 1 小时。
//   - streak：balanced 3 条（约三轮 planner 唤醒）、depth 6 条、breadth 2 条。
var policyDefaults = map[ExplorationPolicy]PolicyThresholds{
	// default 不注入仲裁块，这些值不会被使用；给零值避免 callers 拿到 nil。
	PolicyDefault:  {UntestedMinCount: 0, UntestedPct: 0, StaleMinutes: 180, DryRunStreak: 0},
	PolicyBalanced: {UntestedMinCount: 10, UntestedPct: 25, StaleMinutes: 360, DryRunStreak: 3},
	PolicyDepth:    {UntestedMinCount: 30, UntestedPct: 60, StaleMinutes: 1440, DryRunStreak: 6},
	PolicyBreadth:  {UntestedMinCount: 1, UntestedPct: 5, StaleMinutes: 60, DryRunStreak: 2},
}

// NormalizePolicy 把任意输入收敛到合法档位。空值/未知值 → default（原版行为）。
func NormalizePolicy(p string) ExplorationPolicy {
	switch ExplorationPolicy(strings.TrimSpace(strings.ToLower(p))) {
	case PolicyBalanced:
		return PolicyBalanced
	case PolicyDepth:
		return PolicyDepth
	case PolicyBreadth:
		return PolicyBreadth
	default:
		return PolicyDefault
	}
}

// ArbitrationEnabled 表示该档位是否启用「量化仲裁 + 欠账」机制。
// default 档不启用 —— 那是 ARTEX 原版行为。
func ArbitrationEnabled(p ExplorationPolicy) bool {
	return NormalizePolicy(string(p)) != PolicyDefault
}

// PolicyLabel 是给 UI/日志用的中文名。
func PolicyLabel(p ExplorationPolicy) string {
	switch p {
	case PolicyBalanced:
		return "均衡"
	case PolicyDepth:
		return "深度优先"
	case PolicyBreadth:
		return "广度优先"
	default:
		return "默认（原版）"
	}
}

// ResolveThresholds 合并档位默认值与任务级覆盖值。
//
// 覆盖语义：字段 > 0 时用任务值，否则用档位默认。之所以用 0 而不是指针：
// 这四个阈值的合法值都 > 0，0 天然是「未设置」，省掉一层 nil 判断。
func ResolveThresholds(p ExplorationPolicy, override PolicyThresholds) PolicyThresholds {
	base, ok := policyDefaults[NormalizePolicy(string(p))]
	if !ok {
		base = policyDefaults[PolicyBalanced]
	}
	if override.UntestedMinCount > 0 {
		base.UntestedMinCount = override.UntestedMinCount
	}
	if override.UntestedPct > 0 {
		base.UntestedPct = override.UntestedPct
	}
	if override.StaleMinutes > 0 {
		base.StaleMinutes = override.StaleMinutes
	}
	if override.DryRunStreak > 0 {
		base.DryRunStreak = override.DryRunStreak
	}
	return base
}

// MaxPolicyDebtMinutes 是「策略让位」的宽限时长上限（分钟）。
//
// **按时间而不是按轮次**：planner 会被 edge 触发频繁唤醒（实测 22 分钟唤醒 8 次），
// 按轮次计会让欠账在几十分钟内暴涨到上限——任务才刚越过阈值就被判"欠账超限"。
// 按时间计才是"这条路线多久没进展"的真实语义。
//
// 取 120 分钟：够一条攻击链完成取证与验证，又不至于让宽限变成永久豁免。
const MaxPolicyDebtMinutes = 120

// PolicyDebt 是策略欠账的当前状态。
type PolicyDebt struct {
	// DeferredMinutes 是「阈值越界且未测数未改善」已持续的分钟数。
	DeferredMinutes int
	// Overdue 表示本轮阈值确实越界了（需要模型决策是否让位）。
	Overdue bool
}

// PolicyPromptBlock 渲染成 planner 提示词里的一段。
//
// 关键设计：三档共用**同一套仲裁判定**，只是阈值不同。不写三套流程，
// 否则模型在档位间切换时要重新理解规则，容易只记住其中一套。
func PolicyPromptBlock(p ExplorationPolicy, th PolicyThresholds, debt PolicyDebt) string {
	norm := NormalizePolicy(string(p))
	// default 档 = ARTEX 原版行为：**不注入任何策略块**。
	// 原版的软规则（深度优先 / 路线多样 / 服从操作约束）已经在 plannerDefaultTmpl
	// 正文里，这里再加一段量化仲裁反而会改变老用户既有行为。
	if norm == PolicyDefault {
		return ""
	}
	label := PolicyLabel(norm)

	var stance string
	switch norm {
	case PolicyDepth:
		stance = "本任务选择【深度优先】：找到高价值入口后就往深打穿，广度覆盖只在极端情况下才让位。" +
			"判定阈值放得很宽，触发了说明已经明显失控（大半个范围没碰）。"
	case PolicyBreadth:
		stance = "本任务选择【广度优先】：先把范围内资产铺满基础测试，再回头深挖高价值线索。" +
			"判定阈值收得很紧，几乎只要还有没测的就该先测完。"
	default:
		stance = "本任务选择【均衡】：默认允许深挖，但未覆盖面越过阈值时必须先补测。" +
			"目标是「既有突破、又不留下成片的漏测」。"
	}

	// 优先级声明必须放在最前面：这一段是"调度偏好"，而目标与操作约束是硬约束。
	// 不写明层级的话，模型面对冲突只能自由心证——实测会退化成"哪条看着更强制就听哪条"。
	const priority = `
**优先级（冲突时按此裁决，不得颠倒）**：
1. **任务目标与操作约束最高**。操作约束越界的意图一律不得派；目标未达成且没有任何
   open/running 意图时，即使策略阈值越界也必须派推进目标的意图（否则任务停摆）。
   本策略只是最后一级、可以让步的调度偏好。
2. 本策略只在**目标已被现有意图覆盖、需要决定"下一个方向选哪个"**时起作用，
   它不能否决目标、也不能否决约束。
3. **目标形态优先于档位**：若目标本身是"打穿某一台主机/拿到某个权限"这类
   **单一成果**（而非"覆盖 N 个资产/挖够 M 个漏洞"这类量化广度目标），
   则本策略的覆盖阈值**不适用**——把资源集中在那条链上是对的，此时
   untested_surface 再大也不构成让位理由。反之，目标是量化广度类时，
   本策略正是为它服务的，阈值必须遵守。`

	// 宽限与欠账：允许模型先深挖一轮，但必须在下一轮补上。
	// 连续欠账达到上限后不再给宽限 —— 否则"宽限"会变成永久豁免。
	var debtBlock string
	switch {
	case debt.Overdue && debt.DeferredMinutes >= MaxPolicyDebtMinutes:
		debtBlock = fmt.Sprintf(`

**⚠️ 欠账已超限（已连续 %d 分钟未测资产数未下降，上限 %d 分钟）**：本轮**不再给宽限**。
第一个意图必须是覆盖类，且必须点名 coverage.untested_surface.sample 里的具体资产。
深挖推迟到补测之后。`, debt.DeferredMinutes, MaxPolicyDebtMinutes)
	case debt.Overdue:
		debtBlock = fmt.Sprintf(`

**本轮可宽限（已连续 %d 分钟未补测，上限 %d 分钟）**：若确有正在逼近目标的线索，
可以先深挖；但应在下次唤醒前安排补测，累计到 %d 分钟后强制转。`,
			debt.DeferredMinutes, MaxPolicyDebtMinutes, MaxPolicyDebtMinutes)
	}

	return fmt.Sprintf(`【探索策略：%s（任务级配置，本轮生效）】
%s

%s%s

**硬性仲裁规则（先核对 coverage 与 exploration_balance，再决定本轮第一个意图）**：
下列任一成立时，本轮**第一个**意图必须是覆盖类（把未测资产补掉），深挖让位到下一轮：
- untested_surface.total ≥ %d，且占比 ≥ %d%%（分母取 coverage.denominator）
- sites_without_endpoints_total ≥ %d
- untested_surface.stale 非空，且其中最大 last_touched_minutes ≥ %d
- exploration_balance.dry_run_streak ≥ %d

**反例边界（不要滥用）**：untested_surface.total 低于 %d 且占比低于 %d%% 时，即使上面
某条因其它条件触发，也不需要牺牲正在出成果的链——覆盖是下限、不是配额，
为凑覆盖率打断一条正在逼近目标的链是错的。`,
		label, priority, stance, debtBlock,
		th.UntestedMinCount, th.UntestedPct,
		th.UntestedMinCount, // 站点阈值与资产数阈值同源，避免多一个无人理解的旋钮
		th.StaleMinutes,
		th.DryRunStreak,
		th.UntestedMinCount, th.UntestedPct,
	)
}
