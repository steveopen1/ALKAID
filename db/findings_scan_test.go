package db

import "testing"

// TestFindingScannersMatchColumns 是"列清单 / Scan 目标漂移"的回归测试。
//
// 历史 bug：findingSelectCols 增加了一列（task_name），但 GetFinding 与
// "带 report 的列表查询"两处的手写 Scan 没同步，导致详情接口直接 500：
//
// sql: expected 19 destination arguments in Scan, not 18
//
// 这类错误在编译期发现不了（Scan 是可变参数），只能靠"真的查一次"。
// 所以这里对三个扫描点各跑一次真实查询：任何一个列数与目标数不匹配都会失败。
func TestFindingScannersMatchColumns(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) — skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	var id int64
	if err := d.QueryRow(`SELECT id FROM findings ORDER BY id DESC LIMIT 1`).Scan(&id); err != nil {
		// 空库时造一条，保证测试可独立运行。
		id, err = d.AddFinding(0, 0, "scan-test", "扫描列回归", "high", "summary", "evidence", "worker", nil)
		if err != nil {
			t.Fatalf("seed finding: %v", err)
		}
		t.Cleanup(func() { _, _ = d.DeleteFinding(id) })
	}

	// ① 详情：GetFinding（findingSelectCols + report + report_conversation_id）
	f, err := d.GetFinding(id)
	if err != nil {
		t.Fatalf("GetFinding must scan every selected column: %v", err)
	}
	if f == nil {
		t.Fatalf("GetFinding(%d) returned nil", id)
	}

	// ② 列表：scanFindings（findingSelectCols）
	page, _, err := d.ListFindingsPage(FindingFilter{}, 1, 5)
	if err != nil {
		t.Fatalf("ListFindingsPage must scan every selected column: %v", err)
	}
	if len(page) == 0 {
		t.Fatalf("ListFindingsPage returned no rows")
	}

	// ③ 合并组摘要：FindingCaseSummary（对 findingSelectCols 做 evidence 替换后扫描）
	if _, err := d.FindingCaseSummary(id); err != nil {
		t.Fatalf("FindingCaseSummary must scan every selected column: %v", err)
	}
}
