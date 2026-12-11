package db

import (
	"context"
	"testing"
)

// TestRecordFindingCreatesSingleReportJob 锁住**真实上报路径**的作业契约。
//
// 真实上报走的是 RecordFinding/RecordFindingTx（不是 AddFinding）。如果这里不建作业，
// 新漏洞就永远不会有报告；如果在绑定流量前建作业，则会出现 v0 被抢跑、绑定后又被
// supersede 重建 v1 —— 同一漏洞白跑一次报告（重复生成）。
func TestRecordFindingCreatesSingleReportJob(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) — skipping", err)
	}
	t.Cleanup(func() { d.Close() })
	ctx := context.Background()

	tk, err := d.CreateTask("报告作业-真实路径测试", "目标", nil, 0, 0)
	if err != nil {
		t.Fatalf("CreateTask: %v", err)
	}
	es := d.Exploration(tk.ExplorationID)
	t.Cleanup(func() {
		_, _ = d.Exec(`DELETE FROM finding_report_jobs WHERE task_id=$1`, tk.ID)
		_ = d.DeleteTask(tk.ID)
	})

	in := RecordFindingInput{TaskID: tk.ID, VulnClass: "info_leak", Name: "上报路径作业测试",
		Severity: "low", Summary: "s", Evidence: "curl http://job-test.local/api/config -> 200", Worker: "w"}
	out, err := es.RecordFinding(ctx, in)
	if err != nil {
		t.Fatalf("RecordFinding: %v", err)
	}
	if out.DuplicateOf != 0 {
		t.Fatalf("首条上报不应命中重复: %+v", out)
	}

	jobs, err := d.ListFindingReportJobs(ctx, tk.ID, 20)
	if err != nil {
		t.Fatalf("ListFindingReportJobs: %v", err)
	}
	n := 0
	for _, j := range jobs {
		if j.FindingID == out.FindingID {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("真实上报后应恰好有 1 份作业（避免重复生成），实际 %d", n)
	}
	if jobs[0].Status != ReportJobQueued {
		t.Fatalf("新作业应为 queued，实际 %s", jobs[0].Status)
	}

	// 重复上报命中去重（status=duplicate）：不应再建作业。
	dup, err := es.RecordFinding(ctx, in)
	if err != nil {
		t.Fatalf("RecordFinding(dup): %v", err)
	}
	if dup.DuplicateOf == 0 {
		t.Fatalf("同内容二次上报应命中去重: %+v", dup)
	}
	jobs2, err := d.ListFindingReportJobs(ctx, tk.ID, 20)
	if err != nil {
		t.Fatalf("ListFindingReportJobs: %v", err)
	}
	if len(jobs2) != 1 {
		t.Fatalf("重复上报不应新增作业，实际 %d 份", len(jobs2))
	}
}
