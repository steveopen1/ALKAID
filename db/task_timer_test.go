package db

// ═══ 任务级一次性定时开关 ═══
//
// 硬约束：
//  1. 只取到点的、动作合法的定时器 —— 未到点不能提前执行。
//  2. ClearTaskTimer 带 action 条件：用户中途改过定时器时，
//     执行旧定时器不能把新设定一起清掉。

import (
	"strconv"
	"testing"
	"time"
)

func newTimerTestTask(t *testing.T, d *DB, name string) string {
	t.Helper()
	task, err := d.CreateTask(name, "定时器测试", nil, 0, 300)
	if err != nil {
		t.Fatalf("create task: %v", err)
	}
	t.Cleanup(func() {
		// 任务的探索节点有外键，先清子表再删任务；失败不影响断言。
		_, _ = d.Exec(`DELETE FROM exploration_nodes WHERE exploration_id=$1`, task.ExplorationID)
		_, _ = d.Exec(`DELETE FROM tasks WHERE id=$1`, task.ID)
	})
	return strconv.FormatInt(task.ID, 10)
}

func TestDueTaskTimersOnlyReturnsPastDue(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })

	past := newTimerTestTask(t, d, "timer-past")
	future := newTimerTestTask(t, d, "timer-future")

	pastAt := time.Now().Add(-1 * time.Minute).UTC()
	futureAt := time.Now().Add(2 * time.Hour).UTC()
	if err := d.SetTaskTimer(past, &pastAt, "pause"); err != nil {
		t.Fatalf("set past: %v", err)
	}
	if err := d.SetTaskTimer(future, &futureAt, "resume"); err != nil {
		t.Fatalf("set future: %v", err)
	}

	timers, err := d.DueTaskTimers(200)
	if err != nil {
		t.Fatalf("due: %v", err)
	}

	var sawPast, sawFuture bool
	for _, tm := range timers {
		if tm.ID == past {
			sawPast = true
			if tm.Action != "pause" {
				t.Fatalf("past 定时器动作应为 pause，实际 %q", tm.Action)
			}
		}
		if tm.ID == future {
			sawFuture = true
		}
	}
	if !sawPast {
		t.Fatal("已到点的定时器没有被取出来")
	}
	if sawFuture {
		t.Fatal("未到点的定时器被提前取出来了")
	}
}

func TestSetTaskTimerRejectsUnknownAction(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })

	id := newTimerTestTask(t, d, "timer-bad-action")
	at := time.Now().Add(time.Hour).UTC()
	if err := d.SetTaskTimer(id, &at, "restart"); err == nil {
		t.Fatal("非法动作应被拒绝")
	}
}

func TestClearTaskTimerIsScopedByAction(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })

	id := newTimerTestTask(t, d, "timer-scoped-clear")
	at := time.Now().Add(time.Hour).UTC()

	// 用户先设了「定时暂停」，之后改成「定时恢复」。
	if err := d.SetTaskTimer(id, &at, "resume"); err != nil {
		t.Fatalf("set resume: %v", err)
	}

	// 旧的 pause 定时器此时执行完，尝试清理 —— 不该清掉新的 resume 设定。
	if err := d.ClearTaskTimer(id, "pause"); err != nil {
		t.Fatalf("clear pause: %v", err)
	}
	gotAt, gotAction, err := d.TaskTimer(id)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if gotAt == nil || gotAction != "resume" {
		t.Fatalf("新设定被旧定时器的清理误删了：at=%v action=%q", gotAt, gotAction)
	}

	// 用正确动作清理才生效。
	if err := d.ClearTaskTimer(id, "resume"); err != nil {
		t.Fatalf("clear resume: %v", err)
	}
	gotAt, gotAction, err = d.TaskTimer(id)
	if err != nil {
		t.Fatalf("read after clear: %v", err)
	}
	if gotAt != nil || gotAction != "" {
		t.Fatalf("清理后应为空：at=%v action=%q", gotAt, gotAction)
	}
}

func TestSetTaskTimerNilClears(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })

	id := newTimerTestTask(t, d, "timer-nil-clears")
	at := time.Now().Add(time.Hour).UTC()
	if err := d.SetTaskTimer(id, &at, "pause"); err != nil {
		t.Fatalf("set: %v", err)
	}
	if err := d.SetTaskTimer(id, nil, ""); err != nil {
		t.Fatalf("clear via nil: %v", err)
	}
	gotAt, gotAction, err := d.TaskTimer(id)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if gotAt != nil || gotAction != "" {
		t.Fatalf("传 nil 应清空定时器：at=%v action=%q", gotAt, gotAction)
	}
}

// TestTaskStatusReadsRealStatusNotMemory 定时器失败后的终态复查必须读真实状态。
// 场景：用户设了「2 小时后关闭」，但任务 30 分钟就跑完了。此时内存快照可能还是
// running，只有 DB 是 done —— 若据内存判断就会一直重试、永远清不掉定时器。
func TestTaskStatusReadsRealStatusNotMemory(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })

	id := newTimerTestTask(t, d, "timer-status")

	if got, ok := d.TaskStatus(id); !ok || got == "" {
		t.Fatalf("应读到初始状态，实际 ok=%v status=%q", ok, got)
	}

	// 任务在定时触发前就完成了。
	if _, err := d.Exec(`UPDATE tasks SET status='done', completed_at=now() WHERE id::text=$1`, id); err != nil {
		t.Fatalf("update: %v", err)
	}
	got, ok := d.TaskStatus(id)
	if !ok {
		t.Fatal("任务应仍存在")
	}
	if !IsTerminal(got) {
		t.Fatalf("应读到终态 status，实际 %q", got)
	}

	// 不存在的任务必须报 ok=false，否则调用方会误以为"读到了非终态"而无限重试。
	if _, ok := d.TaskStatus("999999999"); ok {
		t.Fatal("不存在的任务应返回 ok=false")
	}
}
