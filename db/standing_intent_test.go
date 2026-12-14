// standing_intent_test.go：「信息收集常驻」的重排/撤销边界。
//
// 这层逻辑的失效方式都很安静：重排多了 → 常驻意图无界空转烧 token；重排少了 →
// 开着的开关形同虚设；撤销没做干净 → 关掉开关后下一个空闲 worker 还会领一条
// 没人要的常驻意图。所以每条边界都单独钉一遍。
package db

import (
	"encoding/json"
	"testing"
)

func newStandingFixture(t *testing.T) (*DB, *ExplorationStore) {
	t.Helper()
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) — skipping", err)
	}
	t.Cleanup(func() { d.Close() })
	expID, err := d.CreateExploration("standing-intel", "verify standing intent lifecycle")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Exec(`DELETE FROM explorations WHERE id=$1`, expID) })
	return d, d.Exploration(expID)
}

func standingRuns(t *testing.T, es *ExplorationStore, id int64) int {
	t.Helper()
	n, err := es.GetNode(id)
	if err != nil || n == nil {
		t.Fatalf("GetNode(%d): %v", id, err)
	}
	var p map[string]any
	if err := json.Unmarshal(n.Payload, &p); err != nil {
		t.Fatalf("意图 #%d payload 解析失败: %v", id, err)
	}
	v, _ := p["standing_runs"].(float64)
	return int(v)
}

func TestRequeueStandingIntentIgnoresNonStanding(t *testing.T) {
	_, es := newStandingFixture(t)
	id, err := es.AddIntent(map[string]any{"summary": "普通的规划意图"}, 5, nil, "planner")
	if err != nil {
		t.Fatal(err)
	}
	if err := es.SetNodeState(id, "done"); err != nil {
		t.Fatal(err)
	}
	ok, err := es.RequeueStandingIntent(id, 6)
	if err != nil || ok {
		t.Fatalf("非常驻意图不该被重排: ok=%v err=%v", ok, err)
	}
	n, _ := es.GetNode(id)
	if n.State != "done" {
		t.Errorf("非常驻意图状态被改动: %s", n.State)
	}
}

func TestRequeueStandingIntentOnlyFromTerminal(t *testing.T) {
	_, es := newStandingFixture(t)
	id, err := es.AddIntent(map[string]any{"summary": "常驻", "standing": true, "standing_runs": 0}, 6, nil, "standing")
	if err != nil {
		t.Fatal(err)
	}
	// open（排队中）不能被重排，否则会双开同一意图
	if ok, err := es.RequeueStandingIntent(id, 6); err != nil || ok {
		t.Fatalf("open 状态不该重排: ok=%v err=%v", ok, err)
	}
	for _, state := range []string{"done", "exhausted", "blocked", "stopped"} {
		if err := es.SetNodeState(id, "open"); err != nil {
			t.Fatal(err)
		}
		if err := es.SetNodeState(id, state); err != nil {
			t.Fatal(err)
		}
		ok, err := es.RequeueStandingIntent(id, 6)
		if err != nil || !ok {
			t.Fatalf("终态 %s 应可重排: ok=%v err=%v", state, ok, err)
		}
		n, _ := es.GetNode(id)
		if n.State != "open" {
			t.Fatalf("重排后应为 open，got %s", n.State)
		}
	}
}

func TestRequeueStandingIntentRespectsMaxRuns(t *testing.T) {
	_, es := newStandingFixture(t)
	id, err := es.AddIntent(map[string]any{"summary": "常驻", "standing": true, "standing_runs": 0}, 6, nil, "standing")
	if err != nil {
		t.Fatal(err)
	}
	const maxRuns = 2
	for i := 1; i <= maxRuns; i++ {
		if err := es.SetNodeState(id, "done"); err != nil {
			t.Fatal(err)
		}
		ok, err := es.RequeueStandingIntent(id, maxRuns)
		if err != nil || !ok {
			t.Fatalf("第 %d 次重排应成功: ok=%v err=%v", i, ok, err)
		}
		if got := standingRuns(t, es, id); got != i {
			t.Fatalf("重排后 standing_runs=%d，want %d", got, i)
		}
	}
	// 到上限：不重排、计数不再增长
	if err := es.SetNodeState(id, "done"); err != nil {
		t.Fatal(err)
	}
	if ok, err := es.RequeueStandingIntent(id, maxRuns); err != nil || ok {
		t.Fatalf("到上限后不该再重排: ok=%v err=%v", ok, err)
	}
	if got := standingRuns(t, es, id); got != maxRuns {
		t.Errorf("超限后 standing_runs 被改动: %d", got)
	}
}

func TestHasActiveStandingIntent(t *testing.T) {
	_, es := newStandingFixture(t)
	if active, err := es.HasActiveStandingIntent(); err != nil || active {
		t.Fatalf("空探索不该有常驻意图: active=%v err=%v", active, err)
	}
	// 普通意图不算
	if _, err := es.AddIntent(map[string]any{"summary": "普通"}, 5, nil, "planner"); err != nil {
		t.Fatal(err)
	}
	if active, _ := es.HasActiveStandingIntent(); active {
		t.Fatal("普通意图被误判为常驻意图")
	}
	id, err := es.AddIntent(map[string]any{"summary": "常驻", "standing": true}, 6, nil, "standing")
	if err != nil {
		t.Fatal(err)
	}
	if active, _ := es.HasActiveStandingIntent(); !active {
		t.Fatal("排队中的常驻意图未被识别")
	}
	if err := es.SetNodeState(id, "done"); err != nil {
		t.Fatal(err)
	}
	if active, _ := es.HasActiveStandingIntent(); active {
		t.Fatal("已结束的常驻意图不该算活跃")
	}
}

func TestStopOpenStandingIntents(t *testing.T) {
	_, es := newStandingFixture(t)
	openStanding, err := es.AddIntent(map[string]any{"summary": "常驻A", "standing": true}, 6, nil, "standing")
	if err != nil {
		t.Fatal(err)
	}
	runningStanding, err := es.AddIntent(map[string]any{"summary": "常驻B", "standing": true}, 6, nil, "standing")
	if err != nil {
		t.Fatal(err)
	}
	plain, err := es.AddIntent(map[string]any{"summary": "普通"}, 8, nil, "planner")
	if err != nil {
		t.Fatal(err)
	}
	if err := es.SetNodeState(runningStanding, "running"); err != nil {
		t.Fatal(err)
	}
	n, err := es.StopOpenStandingIntents()
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Errorf("应只撤掉 1 条排队中的常驻意图，actual=%d", n)
	}
	checks := map[int64]string{openStanding: "stopped", runningStanding: "running", plain: "open"}
	for id, want := range checks {
		node, _ := es.GetNode(id)
		if node.State != want {
			t.Errorf("意图 #%d 状态 %s，want %s", id, node.State, want)
		}
	}
}

func TestTaskStandingIntelRoundTrip(t *testing.T) {
	d, _ := newStandingFixture(t)
	task, err := d.CreateTaskWithOptions("standing flag", "verify column round-trip", TaskCreateOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Exec(`DELETE FROM tasks WHERE id=$1`, task.ID) })
	if d.TaskStandingIntel(task.ID) {
		t.Fatal("新任务默认应为关闭")
	}
	if err := d.SetTaskStandingIntel(task.ID, true); err != nil {
		t.Fatal(err)
	}
	if !d.TaskStandingIntel(task.ID) {
		t.Fatal("开启后读回应为 true")
	}
	// 幂等：重复设置不报错
	if err := d.SetTaskStandingIntel(task.ID, true); err != nil {
		t.Fatal(err)
	}
	// PATCH 路径（UpdateTask）也要能关，并回带 standing_intel 供 DTO 读
	// 执行器覆盖也要能来回改：空=内置，非空=指定 executor_key
	if err := d.UpdateTaskStandingAgent(task.ID, "recon"); err != nil {
		t.Fatalf("设置 standing_agent: %v", err)
	}
	var gotAgent string
	if err := d.QueryRow(`SELECT standing_agent FROM tasks WHERE id=$1`, task.ID).Scan(&gotAgent); err != nil || gotAgent != "recon" {
		t.Fatalf("standing_agent 落库不对: %q err=%v", gotAgent, err)
	}
	empty := ""
	if _, err := d.UpdateTask(task.ID, TaskPatch{StandingAgent: &empty}); err != nil {
		t.Fatalf("清空 standing_agent: %v", err)
	}
	if err := d.QueryRow(`SELECT standing_agent FROM tasks WHERE id=$1`, task.ID).Scan(&gotAgent); err != nil || gotAgent != "" {
		t.Fatalf("standing_agent 未清空: %q err=%v", gotAgent, err)
	}

	updated, err := d.UpdateTask(task.ID, TaskPatch{StandingIntel: boolPtr(false)})
	if err != nil || updated == nil {
		t.Fatalf("UpdateTask: %v", err)
	}
	if updated.StandingIntel {
		t.Error("PATCH 返回的 Task.StandingIntel 应为 false")
	}
	if d.TaskStandingIntel(task.ID) {
		t.Fatal("PATCH 关闭后读回应为 false")
	}
}

func boolPtr(v bool) *bool { return &v }
