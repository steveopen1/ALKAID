package db

// ═══ FindingStats 的可视化字段 ═══
//
// by_vulnclass 与 daily 是发现页两块图的唯一数据源。它们出错的表现很隐蔽
// （图画出来了但数字不对），所以要单独钉住。

import (
	"fmt"
	"testing"
	"time"
)

func TestFindingStatsByVulnClassAndDaily(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("stats viz", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })
	es := d.Exploration(task.ExplorationID)

	before, err := d.FindingStats()
	if err != nil {
		t.Fatal(err)
	}
	baseClass := map[string]int{}
	for _, c := range before.ByVulnClass {
		baseClass[c.VulnClass] = c.Count
	}

	// 造两条：一条 sqli、一条 info_leak。
	for _, vc := range []string{"sqli", "info_leak"} {
		if _, err := es.RecordFinding(t.Context(), RecordFindingInput{
			TaskID: task.ID, Worker: "w", VulnClass: vc,
			Name:     fmt.Sprintf("%s 测试 %d", vc, time.Now().UnixNano()),
			Severity: "high", Summary: "s", Evidence: "GET /x HTTP/1.1\nHost: a.example.com",
		}); err != nil {
			t.Fatal(err)
		}
	}

	after, err := d.FindingStats()
	if err != nil {
		t.Fatal(err)
	}

	// by_vulnclass 必须反映新增。
	got := map[string]int{}
	for _, c := range after.ByVulnClass {
		got[c.VulnClass] = c.Count
	}
	if got["sqli"] != baseClass["sqli"]+1 {
		t.Fatalf("sqli 应 +1（%d -> %d），实际 %d", baseClass["sqli"], baseClass["sqli"]+1, got["sqli"])
	}
	if got["info_leak"] != baseClass["info_leak"]+1 {
		t.Fatalf("info_leak 应 +1，实际 %d", got["info_leak"])
	}

	// daily 必须是**连续 14 天且补齐空缺**：某天为 0 也要占位，
	// 否则趋势图会把「隔了几天没发现」画成连续增长。
	if len(after.Daily) != 14 {
		t.Fatalf("daily 应有 14 天，实际 %d", len(after.Daily))
	}
	for i, day := range after.Daily {
		if day.Day == "" {
			t.Fatalf("第 %d 天的 label 为空", i)
		}
		if day.Count < 0 {
			t.Fatalf("第 %d 天计数为负：%d", i, day.Count)
		}
	}
	// 最后一天应是今天（Asia/Shanghai）。
	loc, _ := time.LoadLocation("Asia/Shanghai")
	wantLast := time.Now().In(loc).Format("01/02")
	if after.Daily[len(after.Daily)-1].Day != wantLast {
		t.Fatalf("最后一天应为今天 %s，实际 %s", wantLast, after.Daily[len(after.Daily)-1].Day)
	}
}
