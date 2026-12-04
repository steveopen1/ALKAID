package agent

// ═══ 任务级探索策略：档位与阈值解析 ═══
//
// 这些数字直接决定 planner 何时被迫从深挖转向补测，算错会让任务要么
// 一直漏测、要么频繁打断正在出成果的链。所以把三档默认值与覆盖语义钉死。

import (
	"strings"
	"testing"
)

func TestNormalizePolicyFallsBackToBalanced(t *testing.T) {
	cases := map[string]ExplorationPolicy{
		"":         PolicyBalanced,
		"balanced": PolicyBalanced,
		"DEPTH":    PolicyDepth,
		" depth  ": PolicyDepth,
		"breadth":  PolicyBreadth,
		"whatever": PolicyBalanced,
		"深度优先":     PolicyBalanced, // 中文只用于展示，不作为存储值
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
	block := PolicyPromptBlock(PolicyDepth, th)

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
	a := PolicyPromptBlock(PolicyBalanced, ResolveThresholds(PolicyBalanced, PolicyThresholds{}))
	b := PolicyPromptBlock(PolicyBreadth, ResolveThresholds(PolicyBreadth, PolicyThresholds{}))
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
