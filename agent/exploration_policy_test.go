package agent

// ═══ 任务级探索策略：档位与阈值解析 ═══
//
// 这些数字直接决定 planner 何时被迫从深挖转向补测，算错会让任务要么
// 一直漏测、要么频繁打断正在出成果的链。所以把三档默认值与覆盖语义钉死。

import (
	"strings"
	"testing"
)

func TestNormalizePolicyFallsBackToDefault(t *testing.T) {
	cases := map[string]ExplorationPolicy{
		"":         PolicyDefault, // 空/未知 -> 原版行为
		"default":  PolicyDefault,
		"balanced": PolicyBalanced,
		"DEPTH":    PolicyDepth,
		" depth  ": PolicyDepth,
		"breadth":  PolicyBreadth,
		"whatever": PolicyDefault, // 未知值回落到原版，不是均衡
		"深度优先":     PolicyDefault, // 中文只用于展示，不作为存储值
	}
	for in, want := range cases {
		if got := NormalizePolicy(in); got != want {
			t.Fatalf("NormalizePolicy(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestResolveThresholdsDefaultsPerPolicy(t *testing.T) {
	// 三档的松紧关系必须保持：depth 最松、breadth 最紧。
	// 这个断言防的是「有人调阈值时不小心让 depth 比 breadth 还严」。
	depth := ResolveThresholds(PolicyDepth, PolicyThresholds{})
	balanced := ResolveThresholds(PolicyBalanced, PolicyThresholds{})
	breadth := ResolveThresholds(PolicyBreadth, PolicyThresholds{})

	if !(depth.UntestedMinCount > balanced.UntestedMinCount && balanced.UntestedMinCount > breadth.UntestedMinCount) {
		t.Fatalf("未测数阈值的松紧关系错乱: depth=%d balanced=%d breadth=%d",
			depth.UntestedMinCount, balanced.UntestedMinCount, breadth.UntestedMinCount)
	}
	if !(depth.DryRunStreak > balanced.DryRunStreak && balanced.DryRunStreak > breadth.DryRunStreak) {
		t.Fatalf("空转阈值的松紧关系错乱: depth=%d balanced=%d breadth=%d",
			depth.DryRunStreak, balanced.DryRunStreak, breadth.DryRunStreak)
	}
	if !(depth.StaleMinutes > balanced.StaleMinutes && balanced.StaleMinutes > breadth.StaleMinutes) {
		t.Fatalf("陈旧阈值的松紧关系错乱: depth=%d balanced=%d breadth=%d",
			depth.StaleMinutes, balanced.StaleMinutes, breadth.StaleMinutes)
	}
}

func TestResolveThresholdsOverrideOnlyPositive(t *testing.T) {
	// 0 表示「用档位默认」，不是「阈值 0」。
	got := ResolveThresholds(PolicyBalanced, PolicyThresholds{})
	if got.UntestedMinCount != 10 {
		t.Fatalf("0 覆盖值应保留档位默认 10，实际 %d", got.UntestedMinCount)
	}

	// 部分覆盖：只改一个，其余保持默认。
	got = ResolveThresholds(PolicyBalanced, PolicyThresholds{UntestedMinCount: 3})
	if got.UntestedMinCount != 3 {
		t.Fatalf("显式覆盖应生效，实际 %d", got.UntestedMinCount)
	}
	if got.DryRunStreak != 3 {
		t.Fatalf("未覆盖的字段应保持默认 3，实际 %d", got.DryRunStreak)
	}
}

func TestResolveThresholdsAllFieldsOverridable(t *testing.T) {
	got := ResolveThresholds(PolicyBalanced, PolicyThresholds{
		UntestedMinCount: 7,
		UntestedPct:      42,
		StaleMinutes:     90,
		DryRunStreak:     5,
	})
	if got.UntestedMinCount != 7 || got.UntestedPct != 42 || got.StaleMinutes != 90 || got.DryRunStreak != 5 {
		t.Fatalf("四个字段都应可覆盖，实际 %+v", got)
	}
}

func TestPolicyPromptBlockCarriesThresholdsAndWarning(t *testing.T) {
	th := ResolveThresholds(PolicyDepth, PolicyThresholds{})
	block := PolicyPromptBlock(PolicyDepth, th, PolicyDebt{})

	// 必须带上档位名，否则模型不知道当前是哪种倾向。
	if !strings.Contains(block, "深度优先") {
		t.Fatal("提示词应标明当前档位")
	}
	// 必须带上实际阈值数字，否则模型只能猜。
	if !strings.Contains(block, "30") {
		t.Fatalf("提示词应包含 depth 档的未测数阈值 30，实际：%s", block[:200])
	}
	// 反例边界必须在：只给强制规则会让模型为凑覆盖率打断正在出成果的链。
	if !strings.Contains(block, "反例") {
		t.Fatal("缺少反例边界说明")
	}
}

func TestPolicyPromptBlockDiffersAcrossPolicies(t *testing.T) {
	// 三档生成的提示词必须不同，否则档位形同虚设。
	a := PolicyPromptBlock(PolicyBalanced, ResolveThresholds(PolicyBalanced, PolicyThresholds{}), PolicyDebt{})
	b := PolicyPromptBlock(PolicyBreadth, ResolveThresholds(PolicyBreadth, PolicyThresholds{}), PolicyDebt{})
	if a == b {
		t.Fatal("不同档位生成的提示词不应完全相同")
	}
}

func TestPolicyLabelCoverage(t *testing.T) {
	for _, p := range []ExplorationPolicy{PolicyBalanced, PolicyDepth, PolicyBreadth} {
		if PolicyLabel(p) == "" {
			t.Fatalf("档位 %q 缺少中文名", p)
		}
	}
	// 未知档位不能让 UI 显示空字符串。
	if PolicyLabel(ExplorationPolicy("bogus")) == "" {
		t.Fatal("未知档位也应有兜底名称")
	}
}

// ── 冲突裁决：目标 > 约束 > 策略 ──

func TestPolicyPromptDeclaresPriorityOrder(t *testing.T) {
	block := PolicyPromptBlock(PolicyBalanced, ResolveThresholds(PolicyBalanced, PolicyThresholds{}), PolicyDebt{})

	// 优先级声明是这套机制成立的前提：不写明层级，模型面对冲突只能自由心证。
	// 历史上策略块没有任何优先级声明，且插在约束块之前 —— 等于隐含地跟
	// 「操作约束最高优先级」抢位置。
	if !strings.Contains(block, "优先级") {
		t.Fatal("策略块必须声明优先级")
	}
	if !strings.Contains(block, "操作约束") {
		t.Fatal("必须说明操作约束高于策略")
	}
	if !strings.Contains(block, "任务目标") {
		t.Fatal("必须说明任务目标高于策略")
	}
	// 必须明确「可以让步」，否则模型会把它当成硬约束去否决目标。
	if !strings.Contains(block, "让步") {
		t.Fatal("必须说明策略可以让步")
	}
}

func TestPolicyPromptGoalShapeOverride(t *testing.T) {
	block := PolicyPromptBlock(PolicyBalanced, ResolveThresholds(PolicyBalanced, PolicyThresholds{}), PolicyDebt{})

	// 单一成果类目标（打穿某主机）应让覆盖阈值失效 —— 否则一个 getshell 任务
	// 会被"还有 50 个资产没测"反复打断。
	if !strings.Contains(block, "单一成果") {
		t.Fatal("缺少「单一成果类目标时策略不适用」的规则")
	}
}

func TestPolicyPromptDebtGraceOnlyWhenOverdue(t *testing.T) {
	th := ResolveThresholds(PolicyBalanced, PolicyThresholds{})

	// 未越界：不该出现任何欠账/宽限文案（避免每轮刷无意义的提示）。
	notOverdue := PolicyPromptBlock(PolicyBalanced, th, PolicyDebt{Overdue: false})
	if strings.Contains(notOverdue, "宽限") {
		t.Fatal("未越界时不该提宽限")
	}

	// 越界且在宽限内：给出"应该安排补测"的约束。
	grace := PolicyPromptBlock(PolicyBalanced, th, PolicyDebt{Overdue: true, DeferredMinutes: 30})
	if !strings.Contains(grace, "宽限") {
		t.Fatal("越界时应给宽限说明")
	}
	if !strings.Contains(grace, "安排补测") {
		t.Fatal("宽限必须带条件，不能是免费豁免")
	}

	// 欠账达上限：必须升级为强制，不再给宽限。
	maxed := PolicyPromptBlock(PolicyBalanced, th, PolicyDebt{Overdue: true, DeferredMinutes: MaxPolicyDebtMinutes})
	if !strings.Contains(maxed, "不再给宽限") {
		t.Fatal("欠账超限后必须强制转，不能继续宽限")
	}
	if strings.Contains(maxed, "可以先深挖") {
		t.Fatal("欠账超限后不应再允许先深挖")
	}
}

func TestMaxPolicyDebtMinutesIsReasonable(t *testing.T) {
	// 宽限必须有限，否则等于没有策略；也不能太短，否则刚越界就强制。
	// 120 分钟 ≈ 一个完整的攻击链取证周期。
	if MaxPolicyDebtMinutes < 30 || MaxPolicyDebtMinutes > 480 {
		t.Fatalf("宽限时长应在 30–480 分钟之间，实际 %d", MaxPolicyDebtMinutes)
	}
}

// ── default 档 = ARTEX 原版行为 ──

func TestDefaultPolicyInjectsNothing(t *testing.T) {
	// default 档必须注入空串：原版行为不做任何量化仲裁。
	// 这是「不改变老用户既有行为」的技术保证。
	block := PolicyPromptBlock(PolicyDefault, PolicyThresholds{}, PolicyDebt{})
	if block != "" {
		t.Fatalf("default 档不应注入策略块，实际注入 %d 字节", len(block))
	}
}

func TestArbitrationEnabledOnlyForExplicitTiers(t *testing.T) {
	if ArbitrationEnabled(PolicyDefault) {
		t.Fatal("default 档不应启用仲裁")
	}
	for _, p := range []ExplorationPolicy{PolicyBalanced, PolicyDepth, PolicyBreadth} {
		if !ArbitrationEnabled(p) {
			t.Fatalf("%s 档应启用仲裁", p)
		}
	}
	// 未知值归一成 default，因此也不启用仲裁。
	if ArbitrationEnabled(ExplorationPolicy("bogus")) {
		t.Fatal("未知档位应归一成 default，不启用仲裁")
	}
}

func TestDefaultPolicyLabel(t *testing.T) {
	if got := PolicyLabel(PolicyDefault); !strings.Contains(got, "默认") {
		t.Fatalf("default 档标签应含「默认」，实际 %q", got)
	}
}
