package agent

// ═══ exploration_balance：资源倾斜的量化信号 ═══
//
// 这个值直接喂给 planner 做调度决策，算错了会把任务带偏，
// 所以把边界（空输入、刚好达标、连续空转）都钉死。

import (
	"encoding/json"
	"testing"

	"artex/db"
)

func mkIntent(id int64, assetIDs ...int64) *db.Node {
	payload := map[string]any{}
	if len(assetIDs) > 0 {
		list := make([]any, 0, len(assetIDs))
		for _, a := range assetIDs {
			list = append(list, a)
		}
		payload["asset_ids"] = list
	}
	raw, _ := json.Marshal(payload)
	return &db.Node{ID: id, Kind: db.KindIntent, Payload: raw}
}

func TestExplorationBalanceEmptyIsEmpty(t *testing.T) {
	ts := &ToolSet{}
	got := ts.explorationBalance(nil, nil)
	if len(got) != 0 {
		t.Fatalf("空历史应返回空 map，实际 %v", got)
	}
}

func TestExplorationBalanceCountsDryRunStreak(t *testing.T) {
	// recentDone 约定为「最新在前」：intent 4 最新。
	recent := []*db.Node{
		mkIntent(4, 100),
		mkIntent(3, 100),
		mkIntent(2, 100),
	}
	// 前三条都没有 yields → streak 应为 3。
	got := (&ToolSet{}).explorationBalance(recent, map[int64][]int64{})

	if got["dry_run_streak"] != 3 {
		t.Fatalf("应检测到连续 3 条空转，实际 %v", got["dry_run_streak"])
	}
	if got["verdict"] == nil {
		t.Fatal("streak>=3 时必须给出可执行结论")
	}
}

func TestExplorationBalanceStreakStopsAtProductive(t *testing.T) {
	recent := []*db.Node{
		mkIntent(4, 100),
		mkIntent(3, 100),
		mkIntent(2, 100), // 这条有产出，streak 应该在这里停
		mkIntent(1, 100),
	}
	yields := map[int64][]int64{2: {900, 901}}

	got := (&ToolSet{}).explorationBalance(recent, yields)
	if got["dry_run_streak"] != 2 {
		t.Fatalf("遇到有产出的意图就该停，应为 2，实际 %v", got["dry_run_streak"])
	}
	// streak=2 未达阈值，不该给 verdict 去干扰模型。
	if _, ok := got["verdict"]; ok {
		t.Fatal("streak 未达 3 时不应给 verdict")
	}
}

func TestExplorationBalanceDetectsSingleAssetFocus(t *testing.T) {
	// 最近几条全部围绕同一个资产 → 横铺提示。
	var recent []*db.Node
	for i := 10; i > 0; i-- {
		recent = append(recent, mkIntent(int64(i), 777))
	}
	// 每条都有产出，避免走 dry_run 分支。
	yields := map[int64][]int64{}
	for i := 1; i <= 10; i++ {
		yields[int64(i)] = []int64{int64(1000 + i)}
	}

	got := (&ToolSet{}).explorationBalance(recent, yields)
	if got["assets_in_flight"] != 1 {
		t.Fatalf("应识别出只涉及 1 个资产，实际 %v", got["assets_in_flight"])
	}
	if got["verdict"] == nil {
		t.Fatal("全押单一资产时应给出横铺提示")
	}
}

func TestExplorationBalanceMultipleAssetsNoVerdict(t *testing.T) {
	// 每条意图都指向不同资产 → 没有倾斜，不该插话。
	recent := []*db.Node{
		mkIntent(4, 1),
		mkIntent(3, 2),
		mkIntent(2, 3),
		mkIntent(1, 4),
	}
	yields := map[int64][]int64{
		4: {100}, 3: {101}, 2: {102}, 1: {103},
	}

	got := (&ToolSet{}).explorationBalance(recent, yields)
	if got["assets_in_flight"] != 4 {
		t.Fatalf("应识别出 4 个不同资产，实际 %v", got["assets_in_flight"])
	}
	if _, ok := got["verdict"]; ok {
		t.Fatalf("分布健康时不该给 verdict，实际 %v", got["verdict"])
	}
}

// 旧数据兼容：payload 里还没有 asset_ids（曾叫 target_ids / target_id）时不能崩。
func TestExplorationBalanceHandlesLegacyPayload(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{"target_ids": []any{1, 2}})
	recent := []*db.Node{
		{ID: 1, Kind: db.KindIntent, Payload: raw},
		{ID: 2, Kind: db.KindIntent, Payload: json.RawMessage(`not-json`)},
	}
	got := (&ToolSet{}).explorationBalance(recent, map[int64][]int64{})
	// 不该 panic；非法 payload 只是不贡献资产数。
	if got["assets_in_flight"] == nil {
		t.Fatal("应始终给出 assets_in_flight")
	}
}
