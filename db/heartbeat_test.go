// heartbeat_test.go：planner 心跳间隔的归一逻辑（纯函数，不依赖 DB）。
package db

import "testing"

// 心跳是「兜底」通道，默认必须是分钟级的短间隔：worker 都在睡而没人补位的
// 代价（实测 exp30 平均只有 0.58 个 open 意图）远大于多花几轮 planner。
func TestNormalizeHeartbeatDefaults(t *testing.T) {
	cases := []struct {
		name string
		in   int
		want int
	}{
		{"未配置 0 → 默认 60s", 0, DefaultPlanHeartbeatSeconds},
		{"负值 → 默认 60s", -1, DefaultPlanHeartbeatSeconds},
		{"默认值本身 60s 保持", 60, 60},
		{"低于下限 5s → 抬到 15s", 5, MinPlanHeartbeatSeconds},
		{"下限 15s 保持", 15, 15},
		{"用户显式 30s 保持", 30, 30},
		{"用户显式 90s 保持", 90, 90},
		{"用户显式 1h 保持", 3600, 3600},
		{"超过上限 → 钳到 1h", 7200, MaxPlanHeartbeatSeconds},
	}
	for _, c := range cases {
		if got := NormalizeHeartbeat(c.in); got != c.want {
			t.Errorf("%s: NormalizeHeartbeat(%d)=%d, want %d", c.name, c.in, got, c.want)
		}
	}
}

// 旧版本把默认和下限都钉在 600s(10min)；迁移把这类历史行改写成 60s 后，
// 归一函数仍要把「用户后来手填的 600」当成合法配置保留（只有恰好等于旧默认值的
// 存量行会被迁移，手填的 600 与存量无法区分，因此迁移只在库层做一次）。
func TestNormalizeHeartbeatKeepsExplicitValues(t *testing.T) {
	if got := NormalizeHeartbeat(600); got != 600 {
		t.Errorf("显式 600s 应保留，got %d", got)
	}
}
