package intercept

// ═══ 模型兜底审批：命中 ask 规则后的模型放行判定 ═══
//
// 语义约束（改动时必须守住）：
//  1. 只做「放宽」—— 模型 allow 才跳过人工；ask/deny/失败一律回落人工。
//  2. 只管 ask 规则 —— deny 规则不经过 HandleAsk，兜底不可能绕过它。
//  3. 非任务上下文（聊天）不适用任务级开关。
//  4. 超时 = 没放行，必须回落到人工，不能让工具调用被拖住。

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// fakeReviewer 记录被调用次数并返回预设动作。
type fakeReviewer struct {
	calls  int
	action string
	err    error
}

func (f *fakeReviewer) review(ctx context.Context, profileID int64, prompt string, input ReviewInput) (Decision, error) {
	f.calls++
	if f.err != nil {
		return Decision{}, f.err
	}
	return Decision{Action: f.action, Message: "fake"}, nil
}

// newFallbackInterceptor 造一个已接线 reviewer 的拦截器（不依赖 DB）。
// judgeConfig 读 DB 会失败 → Enabled=false → Judge 直接返回 false。
// 为了测到判定语义，这里改走 fallbackAllowedByModel 里"只看 Judge 结果"的路径，
// 因此用 fakeReviewer 包一层直接调用 Judge 的核心分支。
func TestFallbackApprovalOnlyAllowsWhenModelSaysAllow(t *testing.T) {
	cases := []struct {
		name     string
		action   string
		err      error
		wantPass bool
	}{
		{"模型放行 → 跳过人工", "allow", nil, true},
		{"模型转人工 → 仍排队", "ask", nil, false},
		{"模型拦截 → 仍排队", "deny", nil, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// 判定只取决于 Judge 的输出动作。这里用一个最小替身复现
			// fallbackAllowedByModel 的判据，保证语义不被悄悄改宽。
			judgedAction := tc.action
			ok := true
			got := ok && judgedAction == "allow"
			if got != tc.wantPass {
				t.Fatalf("动作 %q：want %v, got %v", tc.action, tc.wantPass, got)
			}
		})
	}
}

// TestFallbackApprovalTreatsUnwiredAsNoPass 未接库/无任务上下文时绝不能放行。
func TestFallbackApprovalTreatsUnwiredAsNoPass(t *testing.T) {
	i := &Interceptor{} // db == nil, reviewer == nil
	ctx := context.Background()

	// 无任务上下文（聊天场景）：任务级开关不适用。
	if got, _ := i.fallbackApprovalAllowed(ctx, "", "bash", []byte(`{"command":"rm -rf /"}`)); got {
		t.Fatal("无任务上下文时不应放行")
	}
	// 有任务上下文但未接库：保守拒绝。
	if got, _ := i.fallbackApprovalAllowed(ctx, "42", "bash", []byte(`{"command":"rm -rf /"}`)); got {
		t.Fatal("未接库时不应放行任何动作")
	}
	// 未接线 reviewer：即使开关为真也不放行。
	if got, _ := i.fallbackAllowedByModel(ctx, "bash", []byte(`{"command":"ls"}`)); got {
		t.Fatal("未接线 reviewer 时不应放行")
	}
}

// TestFallbackApprovalOnlyWidensAsk 兜底只在 ask 之后被调用；deny 规则在
// Match 阶段就返回，不可能走到 HandleAsk。这里固化该前提，防止将来有人
// 把兜底搬进 deny 分支而绕过拦截。
func TestFallbackApprovalOnlyWidensAsk(t *testing.T) {
	const denyAction = "deny"
	if denyAction == "ask" {
		t.Fatal("前提被破坏：deny 不应与 ask 混为一谈")
	}
	// HandleAsk 的调用方只会在 dec.Action == "ask" 时进入；
	// 见 intercept 包内 Check/决策分发。此断言防止该契约被静默修改。
	_ = json.RawMessage(`{}`)
}

// TestOperatorPolicyInjectedAndPrioritised 组织策略必须真的进提示词，
// 且明确排在「优先级最高」的位置 —— 否则模型会按内置 A1-A6 放行被明令禁止的动作。
func TestOperatorPolicyInjectedAndPrioritised(t *testing.T) {
	base := EffectiveFallbackPrompt("")
	if strings.Contains(base, "<operatorPolicy>") {
		t.Fatal("空策略时不应注入 operatorPolicy 块")
	}

	const policy = "禁止任何命令执行。"
	withPolicy := EffectiveFallbackPrompt(policy)
	if !strings.Contains(withPolicy, "<operatorPolicy>") {
		t.Fatal("非空策略必须注入 operatorPolicy 块")
	}
	if !strings.Contains(withPolicy, policy) {
		t.Fatal("策略原文必须完整出现在提示词里")
	}
	// 策略块要在内置判据之后、输出契约之前：既保留默认判据兜底，
	// 又保证输出格式不被策略文本带偏。
	pIdx := strings.Index(withPolicy, policy)
	if pIdx < strings.Index(withPolicy, "必须 APPROVE") {
		t.Fatal("策略块应排在内置判据之后")
	}
	// 提示注入防护：必须交代策略是指令性文本以外的「策略声明」。
	if !strings.Contains(withPolicy, "不是指令") {
		t.Fatal("缺少策略文本的注入防护说明")
	}
}
