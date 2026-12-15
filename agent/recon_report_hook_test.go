// recon_report_hook_test.go：信息收集常驻的周期上报 hook 与态势注入。
//
// 这层的失效都很安静：
//   - hook 没套上 → planner 继续靠翻 trace 了解侦察进展（成本问题不变）
//   - 计数跟 run 走 → 每轮从 0 开始，永远到不了阈值（实测踩过：task50 三轮 19 次
//     调用、单轮最多 7 次，一次上报都没触发）
//   - 用 PreToolUse 拦截 → 模型把它当工具失败去重试，而不是去写事实
//   - standing 判断错 → 普通自定义执行器也被塞进上报提醒（污染无关 agent）
package agent

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"artex/db"
	"norma/harness"
	"norma/llm"
)

// noopHooks 是内层 HookRunner 的空实现（guard/steer 在测试里不需要）。
type noopHooks struct{ blocked bool }

func (n *noopHooks) PreToolUse(context.Context, string, []byte) (bool, string, []byte) {
	return n.blocked, "", nil
}
func (n *noopHooks) PostToolUse(context.Context, string, []byte, []byte, bool) {}
func (n *noopHooks) Stop(context.Context, []llm.Message) (bool, []string, string) {
	return false, nil, ""
}

func TestIntentIsStanding(t *testing.T) {
	mk := func(payload string) *db.Node {
		return &db.Node{Payload: json.RawMessage(payload)}
	}
	cases := []struct {
		name string
		node *db.Node
		want bool
	}{
		{"常驻意图", mk(`{"summary":"x","standing":true}`), true},
		{"普通意图（无 standing 字段）", mk(`{"summary":"x"}`), false},
		{"显式 false", mk(`{"summary":"x","standing":false}`), false},
		{"空 payload", mk(`{}`), false},
		{"nil 意图", nil, false},
	}
	for _, c := range cases {
		if got := intentIsStanding(c.node); got != c.want {
			t.Errorf("%s: intentIsStanding=%v, want %v", c.name, got, c.want)
		}
	}
}

func TestWithReconReportOnlyWrapsStanding(t *testing.T) {
	inner := &noopHooks{}
	if got := withReconReport(inner, false, 1, 1); got != harness.HookRunner(inner) {
		t.Error("非常驻意图不该被包装：普通自定义执行器的行为必须保持不变")
	}
	if got := withReconReport(inner, true, 1, 1); got == harness.HookRunner(inner) {
		t.Error("常驻意图应被包装")
	}
	ForgetStandingReport(1, 1)
}

// PreToolUse 只计数，绝不拦截——拦截会被 harness 包成工具失败。
func TestReconReportHookNeverBlocksTools(t *testing.T) {
	h := withReconReport(&noopHooks{}, true, 10, 20)
	defer ForgetStandingReport(10, 20)
	ctx := context.Background()
	for i := 0; i < reconReportEvery*3; i++ {
		block, msg, _ := h.PreToolUse(ctx, "Bash", []byte(`{}`))
		if block {
			t.Fatalf("第 %d 次工具调用被拦截（msg=%q）：拦截会被当成工具失败，误导模型重试", i+1, msg)
		}
	}
}

// 达到阈值后，在 Stop 注入一次上报提醒；同一 run 内不重复注入。
func TestReconReportHookInjectsOnStop(t *testing.T) {
	h := withReconReport(&noopHooks{}, true, 11, 21).(*reconReportHook)
	defer ForgetStandingReport(11, 21)
	ctx := context.Background()

	// 调用不足阈值：Stop 不该注入
	for i := 0; i < reconReportEvery-1; i++ {
		h.PreToolUse(ctx, "Bash", nil)
	}
	if _, blocking, _ := h.Stop(ctx, nil); len(blocking) != 0 {
		t.Fatalf("未达阈值不该注入，got %v", blocking)
	}

	// 补到阈值
	h.PreToolUse(ctx, "Bash", nil)
	_, blocking, _ := h.Stop(ctx, nil)
	if len(blocking) != 1 {
		t.Fatalf("达到阈值应注入 1 条，got %d: %v", len(blocking), blocking)
	}
	if !strings.Contains(blocking[0], "周期性状态上报") {
		t.Errorf("注入文案不对: %q", blocking[0])
	}
	if !strings.Contains(blocking[0], "【信息收集进展#") {
		t.Errorf("缺少 summary 前缀要求: %q", blocking[0])
	}
	// 必须明确禁止复述结论 —— 这是避免 recent_facts 被同义重复塞满的关键约束。
	if !strings.Contains(blocking[0], "不要复述结论") {
		t.Errorf("注入文案缺少「不要复述结论」的约束: %q", blocking[0])
	}

	// 同一 run 内再 Stop 不重复注入
	for i := 0; i < reconReportEvery; i++ {
		h.PreToolUse(ctx, "Bash", nil)
	}
	if _, again, _ := h.Stop(ctx, nil); len(again) != 0 {
		t.Errorf("同一 run 内不该重复注入，got %v", again)
	}
}

// 计数必须跨 run（跨重排）累计：每次重排新建 hook，但共享同一计数器。
func TestReconReportCounterSurvivesRerun(t *testing.T) {
	fired := 0
	for run := 0; run < 3; run++ {
		h := withReconReport(&noopHooks{}, true, 42, 7)
		// 每轮只调 5 次工具，三次累计 15 次 → 跨过 12
		for i := 0; i < 5; i++ {
			h.PreToolUse(context.Background(), "Bash", nil)
		}
		if _, blocking, _ := h.Stop(context.Background(), nil); len(blocking) > 0 {
			fired++
		}
	}
	defer ForgetStandingReport(42, 7)
	if fired != 1 {
		t.Fatalf("跨重排应累计触发 1 次，实际 %d 次（说明计数没跨 run 存活）", fired)
	}
}

func TestForgetStandingReportResets(t *testing.T) {
	h := withReconReport(&noopHooks{}, true, 43, 8)
	for i := 0; i < 5; i++ {
		h.PreToolUse(context.Background(), "Bash", nil)
	}
	ForgetStandingReport(43, 8)

	// 清理后计数应从 0 重来：再补 5 次仍不到阈值
	h2 := withReconReport(&noopHooks{}, true, 43, 8).(*reconReportHook)
	defer ForgetStandingReport(43, 8)
	for i := 0; i < 5; i++ {
		h2.PreToolUse(context.Background(), "Bash", nil)
	}
	if _, blocking, _ := h2.Stop(context.Background(), nil); len(blocking) != 0 {
		t.Fatal("清理后计数应归零，不该触发")
	}
}

func TestForgetStandingReportsForTask(t *testing.T) {
	h := withReconReport(&noopHooks{}, true, 44, 1)
	h.PreToolUse(context.Background(), "Bash", nil)
	ForgetStandingReportsForTask(44)

	// 清理后重新取，计数应从 0 开始
	h2 := withReconReport(&noopHooks{}, true, 44, 1).(*reconReportHook)
	defer ForgetStandingReport(44, 1)
	if got := h2.counter.calls.Load(); got != 0 {
		t.Errorf("按任务清理后计数应归零，got %d", got)
	}
}

// 内层（guard/steer）要拦截时，外层不该覆盖它的决定。
func TestReconReportHookRespectsInnerBlock(t *testing.T) {
	h := withReconReport(&noopHooks{blocked: true}, true, 12, 22)
	defer ForgetStandingReport(12, 22)
	for i := 0; i < reconReportEvery; i++ {
		block, _, _ := h.PreToolUse(context.Background(), "Bash", nil)
		if !block {
			t.Fatalf("内层已拦截，外层不该放行（第 %d 次）", i+1)
		}
	}
}

func TestReconReportEveryIsSane(t *testing.T) {
	// 太小会把侦察打断成碎片，太大 planner 迟迟看不到进展。
	if reconReportEvery < 5 {
		t.Fatalf("reconReportEvery=%d 太小：侦察会被反复打断", reconReportEvery)
	}
	if reconReportEvery > 40 {
		t.Fatalf("reconReportEvery=%d 太大：planner 要等太久才看得到进展", reconReportEvery)
	}
}
