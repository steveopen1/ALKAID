package agent

import (
	"context"
	"strings"
	"testing"

	"norma/compaction"
	"norma/llm"
)

// 回归：worker 的 system prompt 必须带「批量化取证」硬约束。
//
// 背景：实测 73% 的工具轮只发 1 个调用，而每次往返固定 ~13s，一个意图 40–93 次
// 调用 → 9–20 分钟。harness 支持一轮多调用，但模型不会主动合并 —— 靠这段提示词。
// 一旦有人在重构模板/覆盖路径时把它丢了，这条测试会红。
func TestWorkerSystemIncludesBatchGuidance(t *testing.T) {
	for _, override := range []string{"", "只做资产梳理，不要动目标"} {
		got := workerSystem("", "", "/tmp/data", "/tmp/run", "work#1", override)
		for _, want := range []string{"批量化取证", "一条命令做完一批事", "默认发 2–4 个工具调用", "run_in_background"} {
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

// 回归（事故本体）：200K 窗口下 180K 输入必须触发压缩；1000K 窗口下不该触发。
//
// 线上事故：profile 配了 1000K → auto 阈值 930K，worker 实际峰值 234K，压缩一次没跑过。
// 这条测试把「窗口 → 阈值 → 是否触发」的因果关系钉死，改回大窗口会红。
func TestCompactionFiresAtDefaultWindowButNotAt1M(t *testing.T) {
	sum := func(context.Context, []llm.Message) (string, error) { return "SUMMARY", nil }
	// 需要足够的「可摘要头部」：AutoCompact 会保留最近 KeepRecent(默认 8) 条作为尾部。
	var msgs []llm.Message
	for i := 0; i < 24; i++ {
		msgs = append(msgs, llm.UserText("历史消息用于摘要"))
	}
	const lastIn = 180_000 // 一次真实响应的输入规模

	at200 := compaction.New(*compactionConfig(Config{ContextWindowK: 200}.CompactionWindow()), sum)
	if out := at200.Pre(context.Background(), msgs, lastIn); !hasBoundary(out) {
		t.Fatal("200K 窗口 + 180K 输入应触发 auto 压缩")
	}
	at1000 := compaction.New(*compactionConfig(Config{ContextWindowK: 1000}.CompactionWindow()), sum)
	if out := at1000.Pre(context.Background(), msgs, lastIn); hasBoundary(out) {
		t.Fatal("1000K 窗口 + 180K 输入不应触发压缩 —— 这正是线上事故配置")
	}
}

func hasBoundary(msgs []llm.Message) bool {
	for _, m := range msgs {
		if llm.IsBoundaryMarker(m) {
			return true
		}
	}
	return false
}
