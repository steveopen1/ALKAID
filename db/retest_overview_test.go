package db

import "testing"

func overviewFinding(t *testing.T, d *DB, findingID int64) RetestFindingRow {
	t.Helper()
	ov, err := d.FindingRetestOverview(FindingFilter{})
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	for _, row := range ov.Findings {
		if row.FindingID == findingID {
			return row
		}
	}
	t.Fatalf("finding %d missing from overview findings", findingID)
	return RetestFindingRow{}
}

// The management overview must expose the latest per-finding outcome, not just
// aggregate verdict counts: never-retested -> reproduced/unfixed -> fixed.
func TestRetestOverviewExposesLatestFindingOutcome(t *testing.T) {
	d, fid := retestDB(t)
	ctx := t.Context()

	if row := overviewFinding(t, d, fid); row.Outcome != "never" || row.RetestStatus != "never" || row.RetestCount != 0 {
		t.Fatalf("initial detail row = %+v", row)
	}

	first, firstConv, created, err := d.CreateFindingRetest(ctx, fid, "first")
	if err != nil || !created || firstConv == nil {
		t.Fatalf("create first: %v created=%v", err, created)
	}
	if ok, err := d.StartFindingRetest(ctx, first.ID); err != nil || !ok {
		t.Fatalf("start first: %v ok=%v", err, ok)
	}
	if err := d.RecordFindingRetestResult(ctx, firstConv.ID, "reproduced", "仍可复现摘要", "proof"); err != nil {
		t.Fatal(err)
	}
	if err := d.FinishFindingRetest(first.ID, "completed", ""); err != nil {
		t.Fatal(err)
	}
	row := overviewFinding(t, d, fid)
	if row.Outcome != "reproduced" || row.RetestStatus != "completed" || row.RetestCount != 1 || row.Summary != "仍可复现摘要" || row.LatestAt == "" {
		t.Fatalf("reproduced detail row = %+v", row)
	}

	second, secondConv, created, err := d.CreateFindingRetest(ctx, fid, "second")
	if err != nil || !created || secondConv == nil {
		t.Fatalf("create second: %v created=%v", err, created)
	}
	if ok, err := d.StartFindingRetest(ctx, second.ID); err != nil || !ok {
		t.Fatalf("start second: %v ok=%v", err, ok)
	}
	if err := d.RecordFindingRetestResult(ctx, secondConv.ID, "fixed", "修复验证通过", "proof"); err != nil {
		t.Fatal(err)
	}
	if err := d.FinishFindingRetest(second.ID, "completed", ""); err != nil {
		t.Fatal(err)
	}
	row = overviewFinding(t, d, fid)
	if row.Outcome != "fixed" || row.RetestStatus != "completed" || row.RetestCount != 2 || row.Summary != "修复验证通过" || row.LatestRetestID != second.ID {
		t.Fatalf("fixed detail row = %+v", row)
	}

	ov, err := d.FindingRetestOverview(FindingFilter{})
	if err != nil {
		t.Fatal(err)
	}
	foundProject := false
	for _, p := range ov.ByTask {
		if p.TaskID == 0 {
			foundProject = true
			if p.Total < 1 || p.Retested < 1 || p.Fixed < 1 {
				t.Fatalf("unassigned project aggregate missing fixed finding: %+v", p)
			}
			break
		}
	}
	if !foundProject {
		t.Fatal("project matrix missing unassigned/task 0 row")
	}
}
