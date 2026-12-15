// scope_enforcement_test.go：任务级授权范围校验开关在 server 层的行为。
package server

import (
	"context"
	"testing"
	"time"

	"artex/agent"
	"artex/db"
)

func TestScopeEnforcementGatesCommandAndURL(t *testing.T) {
	dsn, _, err := db.DSN()
	if err != nil {
		t.Skip("no database config")
	}
	pg, err := db.Open(dsn)
	if err != nil {
		t.Skipf("postgres unavailable (%v)", err)
	}
	t.Cleanup(func() { pg.Close() })

	// 建一个带范围的任务：只允许 example.com
	task, err := pg.CreateTaskWithOptions("scope-gate", "verify task-level scope switch", db.TaskCreateOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { pg.Exec(`DELETE FROM tasks WHERE id=$1`, task.ID) })
	if _, err := pg.Exec(`INSERT INTO task_scope(task_id, kind, value, source) VALUES ($1,'root_domain','example.com','manual')`, task.ID); err != nil {
		t.Fatal(err)
	}

	s := &Server{m: &Manager{pg: pg, assets: pg.Assets()}}
	ctx := agent.WithRunInfo(context.Background(), agent.RunInfo{TaskID: task.ID})

	// 开启（默认）：越界目标被拦
	blocked, _ := s.checkCommandScope(ctx, task.ID, "Bash", "curl https://evil.test/")
	if !blocked {
		t.Fatal("授权范围校验开启时，越界命令应被拦截")
	}
	if blocked, _ := s.checkURLScope(ctx, "custom-http", "https://evil.test/x"); !blocked {
		t.Fatal("checkURLScope 开启时应拦越界 URL")
	}
	if _, blocked := s.proxyScopeGate(task.ID, "evil.test"); !blocked {
		t.Fatal("proxyScopeGate 开启时应拦越界主机")
	}

	// 关闭：全部放行
	off := false
	if _, err := pg.UpdateTask(task.ID, db.TaskPatch{ScopeEnforcement: &off}); err != nil {
		t.Fatal(err)
	}
	if blocked, _ := s.checkCommandScope(ctx, task.ID, "Bash", "curl https://evil.test/"); blocked {
		t.Fatal("任务关闭范围校验后，越界命令应放行")
	}
	if blocked, _ := s.checkURLScope(ctx, "custom-http", "https://evil.test/x"); blocked {
		t.Fatal("任务关闭范围校验后，越界 URL 应放行")
	}
	if _, blocked := s.proxyScopeGate(task.ID, "evil.test"); blocked {
		t.Fatal("任务关闭范围校验后，越界主机应放行")
	}
	_ = time.Second
}

func TestScopeEnforcementDefaultOn(t *testing.T) {
	dsn, _, err := db.DSN()
	if err != nil {
		t.Skip("no database config")
	}
	pg, err := db.Open(dsn)
	if err != nil {
		t.Skipf("postgres unavailable (%v)", err)
	}
	t.Cleanup(func() { pg.Close() })
	s := &Server{m: &Manager{pg: pg, assets: pg.Assets()}}
	if !s.scopeEnforcementEnabledForTask(0) {
		t.Error("taskID<=0 应默认开启")
	}
	if !s.scopeEnforcementEnabledForTask(9_999_999) {
		t.Error("不存在任务应默认开启（读不到不放松）")
	}
}
