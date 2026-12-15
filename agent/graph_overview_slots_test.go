// graph_overview_slots_test.go：planner 态势里的 worker 槽位水位。
//
// 这层断了的后果是「空槽静默闲置」：planner 只知道有几个 running 意图，不知道总共
// 几个槽、还空几个，于是 running=1 / worker=4 时按硬底线判定「无需强派」，
// 剩余 3 个槽位空转到任务结束（实测 task55 三轮规划 0 意图，work#1/2/3 工具调用为 0）。
package agent

import "testing"

func TestWorkSlotsViewFreeAndClamp(t *testing.T) {
	cases := []struct {
		name                  string
		total, active         int
		wantTotal, wantActive int
		wantFree              int
	}{
		{"空槽 3（task55 场景）", 4, 1, 4, 1, 3},
		{"全满", 4, 4, 4, 4, 0},
		{"全空", 4, 0, 4, 0, 4},
		{"active 超过 total → free 钳 0，不为负", 2, 5, 2, 5, 0},
		{"active 为负（脏数据）→ 归零", 4, -1, 4, 0, 4},
	}
	for _, c := range cases {
		got := workSlotsView(c.total, c.active)
		if got["total"] != c.wantTotal || got["active"] != c.wantActive || got["free"] != c.wantFree {
			t.Errorf("%s: got %v, want total=%d active=%d free=%d",
				c.name, got, c.wantTotal, c.wantActive, c.wantFree)
		}
	}
}

// 未配置 worker 数（0 = 未知/不封顶）时不输出该块，避免给旧调用方多一个噪声字段。
func TestGraphOverviewOmitsSlotsWhenWorkerCountUnknown(t *testing.T) {
	ts := NewToolSet(nil, "planner")
	if _, ok := ts.graphOverviewData()["work_slots"]; ok {
		t.Fatal("work_slots present without a worker count")
	}
}
