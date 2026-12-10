package agent

import (
	"strings"
	"testing"
)

// 回归：worker 的 system prompt 必须带「批量化取证」硬约束。
//
// 背景：实测 73% 的工具轮只发 1 个调用，而每次往返固定 ~13s，一个意图 40–93 次
// 调用 → 9–20 分钟。harness 支持一轮多调用，但模型不会主动合并 —— 靠这段提示词。
// 一旦有人在重构模板/覆盖路径时把它丢了，这条测试会红。
func TestWorkerSystemIncludesBatchGuidance(t *testing.T) {
	for _, override := range []string{"", "只做资产梳理，不要动目标"} {
		got := workerSystem("", "", "/tmp/data", "/tmp/run", "work#1", override)
		for _, want := range []string{"批量化取证", "多个工具调用", "run_in_background"} {
			if !strings.Contains(got, want) {
				t.Fatalf("override=%q 时 system prompt 缺少 %q（批量化约束被丢了）", override, want)
			}
		}
	}
}

// 回归：压缩窗口按配置透传，超大窗口不静默改写（只告警）。
func TestCompactionConfigHonorsConfiguredWindow(t *testing.T) {
	for _, k := range []int{32, 200, 1000} {
		cfg := compactionConfig(Config{ContextWindowK: k}.CompactionWindow())
		if cfg == nil {
			t.Fatalf("window=%dK 返回 nil", k)
		}
		if cfg.ContextWindow != k*1000 {
			t.Fatalf("window=%dK 应为 %d，实际 %d", k, k*1000, cfg.ContextWindow)
		}
	}
	// 未配置时回落默认 200K。
	if got := compactionConfig(0).ContextWindow; got != defaultWindowK*1000 {
		t.Fatalf("未配置窗口应为 %d，实际 %d", defaultWindowK*1000, got)
	}
}
