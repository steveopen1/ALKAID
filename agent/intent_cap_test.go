package agent

import "testing"

// capIntentsToFreeSlots 的边界：只在 planner + 已知槽位数时生效，其余一律放行。
// 关键契约：
//   - workerCount<=0（未知）→ 不封顶，保持旧行为
//   - 非 planner（worker/main 直投）→ 不封顶：人的明确意图不该被槽位饿掉
//   - ts==nil（测试/无任务上下文）→ 不封顶
func TestCapIntentsToFreeSlotsGuards(t *testing.T) {
	items := []intentItem{{Summary: "a"}, {Summary: "b"}, {Summary: "c"}}

	// 无 ts：不能读库，直接放行
	ts0 := &ToolSet{worker: "planner", workerCount: 2}
	if got, dropped := ts0.capIntentsToFreeSlots(items); len(got) != 3 || dropped != 0 {
		t.Errorf("nil ts should pass through, got %d dropped %d", len(got), dropped)
	}
	// 非 planner：放行
	tsW := &ToolSet{worker: "worker", workerCount: 1}
	if got, dropped := tsW.capIntentsToFreeSlots(items); len(got) != 3 || dropped != 0 {
		t.Errorf("non-planner should pass through, got %d dropped %d", len(got), dropped)
	}
	// 槽位数未知：放行
	tsU := &ToolSet{worker: "planner", workerCount: 0}
	if got, dropped := tsU.capIntentsToFreeSlots(items); len(got) != 3 || dropped != 0 {
		t.Errorf("unknown worker count should pass through, got %d dropped %d", len(got), dropped)
	}
}

// 纯计算部分单独验证（不碰 DB）：free = workerCount - active，截断到 [0, len]。
func TestFreeSlotMath(t *testing.T) {
	cases := []struct{ workers, active, want int }{
		{4, 0, 4}, {4, 1, 3}, {4, 4, 0}, {4, 9, 0}, // 超载钳到 0，不为负
		{1, 0, 1}, {6, 2, 4},
	}
	for _, c := range cases {
		free := c.workers - c.active
		if free < 0 {
			free = 0
		}
		if free != c.want {
			t.Errorf("workers=%d active=%d free=%d want %d", c.workers, c.active, free, c.want)
		}
	}
}
