package agent

import (
	"strings"
	"testing"
)

// 停滞反思的判定边界必须精确：多触发一次只是多一段提示，
// 但**漏触发**等于机制不存在；而条件放松又会变成每轮都喊"你卡住了"，
// 模型会逐渐无视它。所以这几个边界要逐条钉住。
func TestShouldReflect(t *testing.T) {
	base := StallPolicy{Mode: StallModeBalanced, MinMinutes: 20, MinRounds: 3}

	cases := []struct {
		name string
		in   StallInput
		want bool
	}{
		{
			name: "刚启动，时长和轮次都不足",
			in:   StallInput{Policy: base, ActiveMinutes: 5, Rounds: 1},
			want: false,
		},
		{
			name: "时长够了但轮次不足",
			in:   StallInput{Policy: base, ActiveMinutes: 30, Rounds: 2},
			want: false,
		},
		{
			name: "轮次够了但时长不足",
			in:   StallInput{Policy: base, ActiveMinutes: 10, Rounds: 5},
			want: false,
		},
		{
			name: "时长达标 + 轮次达标 + 无高危成果 → 触发",
			in:   StallInput{Policy: base, ActiveMinutes: 20, Rounds: 3},
			want: true,
		},
		{
			name: "有已验证高危发现 → 不算停滞",
			in:   StallInput{Policy: base, ActiveMinutes: 60, Rounds: 10, HighVerified: 1},
			want: false,
		},
		{
			name: "balanced 档：中危不算成果，仍触发",
			in:   StallInput{Policy: base, ActiveMinutes: 40, Rounds: 6, MidVerified: 3},
			want: true,
		},
		{
			name: "strict 档：中危算成果，不触发",
			in: StallInput{
				Policy:        StallPolicy{Mode: StallModeStrict, MinMinutes: 20, MinRounds: 3},
				ActiveMinutes: 40, Rounds: 6, MidVerified: 3,
			},
			want: false,
		},
		{
			name: "off 档：条件全满足也不触发",
			in: StallInput{
				Policy:        StallPolicy{Mode: StallModeOff, MinMinutes: 20, MinRounds: 3},
				ActiveMinutes: 999, Rounds: 99,
			},
			want: false,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, reason := ShouldReflect(c.in)
			if got != c.want {
				t.Fatalf("ShouldReflect = %v, want %v (reason=%q)", got, c.want, reason)
			}
			// 触发时必须有可读依据：不然前端/日志里只看到"触发了"却不知道为什么。
			if got && reason == "" {
				t.Fatal("触发时必须给出依据，实际为空")
			}
			if !got && reason != "" {
				t.Fatalf("未触发时不该有依据，实际 %q", reason)
			}
		})
	}
}

// 非法配置必须回落到默认，不能因为一个手误的值把机制关掉或开到疯狂。
func TestNormalizeStallPolicy(t *testing.T) {
	cases := []struct {
		name         string
		mode         string
		mins, rounds int
		wantMode     string
		wantMins     int
		wantRounds   int
	}{
		{"全空用默认", "", 0, 0, StallModeBalanced, 20, 3},
		{"关闭档", StallModeOff, 0, 0, StallModeOff, 20, 3},
		{"严格档", StallModeStrict, 0, 0, StallModeStrict, 20, 3},
		{"未知档位回落 balanced", "whatever", 0, 0, StallModeBalanced, 20, 3},
		{"时长过低夹到下限", "", 1, 0, StallModeBalanced, 5, 3},
		{"时长过高夹到上限", "", 9999, 0, StallModeBalanced, 240, 3},
		{"轮次过低夹到下限", "", 0, 0, StallModeBalanced, 20, 3},
		{"轮次过高夹到上限", "", 0, 999, StallModeBalanced, 20, 30},
		{"合法自定义值保留", StallModeStrict, 45, 5, StallModeStrict, 45, 5},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := NormalizeStallPolicy(c.mode, c.mins, c.rounds)
			if got.Mode != c.wantMode || got.MinMinutes != c.wantMins || got.MinRounds != c.wantRounds {
				t.Fatalf("got %+v, want mode=%s mins=%d rounds=%d",
					got, c.wantMode, c.wantMins, c.wantRounds)
			}
		})
	}
}

// 不触发时必须返回空串：调用方会直接把它拼进 planner 输入，
// 返回任何残留文本都会污染上下文。
func TestBuildStallPrompt(t *testing.T) {
	if got := BuildStallPrompt(false, "why"); got != "" {
		t.Fatalf("未触发应返回空串，实际 %q", got)
	}
	got := BuildStallPrompt(true, "已运行 30 分钟")
	if got == "" {
		t.Fatal("触发时应返回提示文本")
	}
	// 依据要能追溯到触发原因，方便排查"为什么这轮模型开始自我质疑"。
	if !strings.Contains(got, "已运行 30 分钟") {
		t.Fatalf("提示文本应包含触发依据，实际 %q", got)
	}
}
