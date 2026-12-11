package db

import (
	"context"
	"testing"
)

// TestAddFindingCreatesReportJob 锁住「发现入库同事务建报告作业」这条契约：
// 如果哪天 AddFinding 忘了建作业，新漏洞就会静默地没有报告、也没有任何排障线索。
func TestAddFindingCreatesReportJob(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) — skipping", err)
	}
	t.Cleanup(func() { d.Close() })
	ctx := context.Background()

	fid, err := d.AddFinding(0, 0, "report-job-test", "作业落地测试", "low", "summary", "evidence", "worker", nil)
	if err != nil {
		t.Fatalf("AddFinding: %v", err)
	}
	t.Cleanup(func() {
		_, _ = d.Exec(`DELETE FROM finding_report_jobs WHERE finding_id=$1`, fid)
		_, _ = d.DeleteFinding(fid)
	})

	job, err := d.ReportJobForFinding(ctx, fid)
	if err != nil {
		t.Fatalf("ReportJobForFinding: %v", err)
	}
	if job == nil {
		t.Fatalf("AddFinding 没有为漏洞 %d 建报告作业", fid)
	}
	if job.Status != ReportJobQueued || job.EvidenceVersion != 0 || job.Attempts != 0 {
		t.Fatalf("新作业初始状态不对: %+v", job)
	}

	// 幂等：同一 (finding, evidence_version) 再建一次不产生新行。
	created, err := d.CreateReportJob(fid, 0)
	if err != nil {
		t.Fatalf("CreateReportJob: %v", err)
	}
	if created {
		t.Fatalf("同一证据版本重复建作业应为幂等（created=false）")
	}
	jobs, err := d.ListFindingReportJobs(ctx, 0, 5)
	if err != nil {
		t.Fatalf("ListFindingReportJobs: %v", err)
	}
	n := 0
	for _, j := range jobs {
		if j.FindingID == fid {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("同一证据版本应只有 1 份作业，实际 %d", n)
	}

	// 取消后不能再被领取。
	if err := d.CancelReportJob(ctx, job.ID); err != nil {
		t.Fatalf("CancelReportJob: %v", err)
	}
	got, err := d.ReportJobForFinding(ctx, fid)
	if err != nil || got == nil || got.Status != ReportJobCancelled {
		t.Fatalf("取消后状态应为 cancelled: %+v err=%v", got, err)
	}
}
