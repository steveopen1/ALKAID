package db

// ═══ 播报板时间轴分桶 ═══
//
// 硬约束：空窗必须补出来。否则「中间两小时没人干活」会被画成连续柱子，
// 用户读到的形态是错的。

import (
	"testing"
	"time"
)

func pt(min int) TimelinePoint {
	return TimelinePoint{
		ID:      int64(min),
		Kind:    "intent",
		Created: time.Date(2026, 12, 2, 12, min, 0, 0, time.UTC),
	}
}

func TestBucketTimelineFillsEmptyWindows(t *testing.T) {
	// 12:00、12:05、12:40 各一条，窗口 5 分钟 → 应有 9 个桶，中间 7 个是空的。
	points := []TimelinePoint{pt(0), pt(5), pt(40)}
	buckets := BucketTimeline(points, 5*time.Minute)

	if len(buckets) != 9 {
		t.Fatalf("应补出 9 个窗口（0..40 每 5 分钟），实际 %d", len(buckets))
	}
	if buckets[0].Total != 1 || buckets[1].Total != 1 || buckets[8].Total != 1 {
		t.Fatalf("首/次/末桶各应有 1 条，实际 %d/%d/%d",
			buckets[0].Total, buckets[1].Total, buckets[8].Total)
	}
	for i := 2; i < 8; i++ {
		if buckets[i].Total != 0 {
			t.Fatalf("第 %d 个窗口应为空，实际 %d 条", i, buckets[i].Total)
		}
	}
}

func TestBucketTimelineCountsPerKind(t *testing.T) {
	points := []TimelinePoint{
		{ID: 1, Kind: "intent", Created: time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)},
		{ID: 2, Kind: "fact", Created: time.Date(2026, 12, 2, 12, 1, 0, 0, time.UTC)},
		{ID: 3, Kind: "intent", Created: time.Date(2026, 12, 2, 12, 2, 0, 0, time.UTC)},
	}
	buckets := BucketTimeline(points, 5*time.Minute)
	if len(buckets) != 1 {
		t.Fatalf("同一窗口内的事件应合并成 1 个桶，实际 %d", len(buckets))
	}
	if buckets[0].Total != 3 {
		t.Fatalf("桶内总数应为 3，实际 %d", buckets[0].Total)
	}
	if buckets[0].Kinds["intent"] != 2 || buckets[0].Kinds["fact"] != 1 {
		t.Fatalf("按类型计数错误: %v", buckets[0].Kinds)
	}
}

func TestBucketTimelineEmptyInput(t *testing.T) {
	if b := BucketTimeline(nil, time.Minute); b != nil {
		t.Fatalf("空输入应返回 nil，实际 %v", b)
	}
	if b := BucketTimeline([]TimelinePoint{pt(0)}, 0); b != nil {
		t.Fatal("窗口宽度为 0 时应返回 nil，不能除零")
	}
}

func TestBucketTimelineAscending(t *testing.T) {
	// 点按最新在前传入（DB 顺序），桶必须是时间升序，否则密度条会左右颠倒。
	points := []TimelinePoint{pt(40), pt(5), pt(0)}
	buckets := BucketTimeline(points, 5*time.Minute)
	for i := 1; i < len(buckets); i++ {
		if !buckets[i].Start.After(buckets[i-1].Start) {
			t.Fatalf("桶必须严格升序，第 %d 个不满足: %v vs %v",
				i, buckets[i].Start, buckets[i-1].Start)
		}
	}
}

func TestEllipsizeRunesKeepsCJKWhole(t *testing.T) {
	// 中文按字符截断，不能切出半个字。
	got := ellipsizeRunes("一二三四五", 3)
	if got != "一二三…" {
		t.Fatalf("应截成「一二三…」，实际 %q", got)
	}
	if short := ellipsizeRunes("短", 10); short != "短" {
		t.Fatalf("未超长不应加省略号，实际 %q", short)
	}
}
