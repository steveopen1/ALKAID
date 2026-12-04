package db

// ═══ 审批记录保留期清理 ═══
//
// 硬约束：只删已决策行，pending 永不删。pending 是待用户处置的待办，
// 清掉等于静默丢弃请求 —— 那属于数据丢失，不是清理。

import (
	"testing"
	"time"
)

func TestDeleteDecidedInterceptsOlderThanKeepsPendingForever(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })

	const scope = "retention-test"
	t.Cleanup(func() { _, _ = d.Exec(`DELETE FROM intercept_pending WHERE task_id=$1`, scope) })

	// 造三条：一条 pending、一条已允许、一条已拒绝，全部都是「很旧」的。
	old := time.Now().Add(-365 * 24 * time.Hour).UTC()
	insert := func(status string) int64 {
		t.Helper()
		id, err := d.CreateInterceptPending(0, 0, scope, "test", "Bash", []byte(`{"command":"ls"}`), "why", nil)
		if err != nil {
			t.Fatalf("create %s: %v", status, err)
		}
		// 回填状态与老旧时间：CreateInterceptPending 一定是 pending + now()。
		if _, err := d.Exec(`UPDATE intercept_pending SET status=$2, created_at=$3 WHERE id=$1`, id, status, old); err != nil {
			t.Fatalf("update %s: %v", status, err)
		}
		return id
	}
	pendingID := insert("pending")
	allowedID := insert("allowed")
	deniedID := insert("denied")

	n, err := d.DeleteDecidedInterceptsOlderThan(time.Now().Add(-30 * 24 * time.Hour))
	if err != nil {
		t.Fatalf("delete: %v", err)
	}
	if n < 2 {
		t.Fatalf("应至少删除 2 条已决策记录，实际 %d", n)
	}

	var exists int
	if err := d.QueryRow(`SELECT count(*) FROM intercept_pending WHERE id=$1`, pendingID).Scan(&exists); err != nil {
		t.Fatal(err)
	}
	if exists != 1 {
		t.Fatal("pending 记录被误删：清理会静默丢弃待办")
	}
	for _, id := range []int64{allowedID, deniedID} {
		if err := d.QueryRow(`SELECT count(*) FROM intercept_pending WHERE id=$1`, id).Scan(&exists); err != nil {
			t.Fatal(err)
		}
		if exists != 0 {
			t.Fatalf("已决策记录 %d 应被删除", id)
		}
	}
}

func TestDeleteDecidedInterceptsOlderThanZeroCutoffNoop(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })

	n, err := d.DeleteDecidedInterceptsOlderThan(time.Time{})
	if err != nil {
		t.Fatalf("zero cutoff 不应报错: %v", err)
	}
	if n != 0 {
		t.Fatalf("零值 cutoff 表示不限时间，不应删除任何行（实际删了 %d）", n)
	}
}
