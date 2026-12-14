// heartbeat_skip_test.go：planner 心跳「静置守卫」的判定边界。
//
// 这层的失效方式都很安静，所以每条边界单独钉：
//   - 判反了 → 心跳永不触发，真死锁没人兜（任务卡死但显示 running）
//   - 判太松 → worker 长跑期间 planner 仍在空转烧 token（本改动要解决的问题）
//   - 忘了周期复查 → worker 持续有活动但毫无进展，planner 再没机会 kill 它
package server

import (
	"testing"
	"time"
)

func TestShouldSkipHeartbeat(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	interval := 60 * time.Second
	ago := func(d time.Duration) int64 { return now.Add(-d).Unix() }

	cases := []struct {
		name         string
		lastActivity int64
		lastRound    int64
		want         bool
		why          string
	}{
		{
			name: "刚有活动、刚规划过 → 跳过",
			lastActivity: ago(5 * time.Second), lastRound: ago(5 * time.Second),
			want: true, why: "有进展，本轮心跳无意义",
		},
		{
			name: "刚有活动但已 10 个间隔没真正规划 → 不跳过",
			lastActivity: ago(5 * time.Second), lastRound: ago(10 * interval),
			want: false, why: "周期复查兜底：worker 可能空转在一直刷活动",
		},
		{
			name: "活动刚过 1 个间隔、规划也刚过 → 不跳过",
			lastActivity: ago(61 * time.Second), lastRound: ago(61 * time.Second),
			want: false, why: "真的静置了，心跳该兜底",
		},
		{
			name: "从未有 activity（lastActivity=0）→ 不跳过",
			lastActivity: 0, lastRound: ago(10 * time.Second),
			want: false, why: "任务刚起、还没任何活动时心跳要能 kick 首轮",
		},
		{
			name: "从未跑过规划（lastRound=0）→ 不跳过",
			lastActivity: ago(1 * time.Second), lastRound: 0,
			want: false, why: "从未真正规划过，必须放行",
		},
		{
			name: "活动刚好卡在间隔边界（59s）→ 跳过",
			lastActivity: ago(59 * time.Second), lastRound: ago(59 * time.Second),
			want: true, why: "严格小于 interval 视为有进展",
		},
		{
			name: "活动恰好等于间隔（60s）→ 不跳过",
			lastActivity: ago(60 * time.Second), lastRound: ago(60 * time.Second),
			want: false, why: "等于间隔即视为静置（< 才跳过）",
		},
	}
	for _, c := range cases {
		if got := shouldSkipHeartbeat(c.lastActivity, c.lastRound, interval, now); got != c.want {
			t.Errorf("%s: shouldSkipHeartbeat=%v, want %v（%s）", c.name, got, c.want, c.why)
		}
	}
}

// 周期复查的倍数必须显著大于 1：等于 1 会把静置守卫完全架空（每轮都强制放行），
// 太大会让「持续有活动但空转」的 worker 占槽过久。
func TestHeartbeatReviewEveryIsSane(t *testing.T) {
	if heartbeatReviewEvery <= 1 {
		t.Fatalf("heartbeatReviewEvery=%d 会把静置守卫架空", heartbeatReviewEvery)
	}
	if heartbeatReviewEvery > 30 {
		t.Fatalf("heartbeatReviewEvery=%d 太大：空转 worker 会占槽过久", heartbeatReviewEvery)
	}
}
