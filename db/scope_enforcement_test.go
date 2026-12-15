// scope_enforcement_test.go：任务级「授权范围校验」开关的落库与语义。
//
// 默认必须为 true（老任务、未配置任务都保持历史行为：范围校验生效）；
// 显式 false 才跳过。读不到时也必须按 true 处理（宁可不放松）。
package db

import "testing"

func TestTaskScopeEnforcementFlag(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) — skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	// 默认值：新任务应为 true
	task, err := d.CreateTaskWithOptions("scope-flag", "verify scope_enforcement default", TaskCreateOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Exec(`DELETE FROM tasks WHERE id=$1`, task.ID) })
	if !task.ScopeEnforcement {
		t.Error("新建任务 scope_enforcement 默认应为 true")
	}
	if !d.Assets().ScopeEnforcementEnabled(task.ID) {
		t.Error("ScopeEnforcementEnabled 对默认任务应返回 true")
	}

	// PATCH 关闭 → 读回 false
	off := false
	updated, err := d.UpdateTask(task.ID, TaskPatch{ScopeEnforcement: &off})
	if err != nil || updated == nil {
		t.Fatalf("UpdateTask: %v", err)
	}
	if updated.ScopeEnforcement {
		t.Error("PATCH false 后 Task.ScopeEnforcement 应为 false")
	}
	if d.Assets().ScopeEnforcementEnabled(task.ID) {
		t.Error("PATCH false 后 ScopeEnforcementEnabled 应为 false")
	}

	// 显式创建 false
	off2 := false
	disabled, err := d.CreateTaskWithOptions("scope-off", "create with scope disabled", TaskCreateOptions{ScopeEnforcement: &off2})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Exec(`DELETE FROM tasks WHERE id=$1`, disabled.ID) })
	if disabled.ScopeEnforcement {
		t.Error("CreateTaskWithOptions(ScopeEnforcement=false) 应落 false")
	}
	if d.Assets().ScopeEnforcementEnabled(disabled.ID) {
		t.Error("显式关闭的任务 ScopeEnforcementEnabled 应为 false")
	}

	// 不存在的任务 / 非法 id → 按 true（不放松）
	if !d.Assets().ScopeEnforcementEnabled(0) {
		t.Error("taskID<=0 应返回 true")
	}
	if !d.Assets().ScopeEnforcementEnabled(9_999_999) {
		t.Error("不存在的任务应返回 true（读不到不放松）")
	}
}
