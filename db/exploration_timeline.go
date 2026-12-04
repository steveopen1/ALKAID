// exploration_timeline.go：播报板「执行者 × 时间」泳道的一次性投影查询。
// 主要函数/类型：
//   - TimelinePoint / TimelineBucket：泳道图需要的轻量事件与密度桶。
//   - Timeline：按条数上限 + 类型过滤取事件，并按固定窗口聚合密度。
//   - TimelineCounts：类型分布（一次 GROUP BY，不逐类型查）。
//
// 为什么不复用 NodesPage：
//   - 泳道要「整段时间的全部事件」才能画出分布，分页会让时间轴出现空洞；
//   - 但整份 payload 平均 1.2KB，819 个节点就是 1MB，每 8 秒轮询一次不可接受。
//
// 所以这里只投影「画图必需的字段」，payload 只抽 title（finding.name / intent.summary
// 等一两条短文本），正文留给点击详情时按 id 单独取。
package db

import (
	"fmt"
	"strings"
	"time"
)

// TimelinePoint 是泳道上的一个圆点。刻意不含 payload 正文：泳道一次要拿几百个点，
// 正文只在选中时按 id 取。
type TimelinePoint struct {
	ID       int64     `json:"id"`
	Kind     string    `json:"kind"`
	State    string    `json:"state"`
	Origin   string    `json:"origin"`
	Priority int       `json:"priority"`
	Title    string    `json:"title"`
	Severity string    `json:"severity,omitempty"` // 仅 finding 有
	Created  time.Time `json:"created_at"`
}

// TimelineBucket 是一段时间窗口内的事件密度。Start 是窗口起点（UTC）。
type TimelineBucket struct {
	Start time.Time      `json:"start"`
	Total int            `json:"total"`
	Kinds map[string]int `json:"kinds"`
}

// TimelineLimit 是单次返回的事件上限。819 个节点的最坏情况也在这个量级，
// 再大的任务按「最近 N 条」截断——泳道看的是形态，不是逐条清点。
const TimelineLimit = 2000

// Timeline returns this exploration's nodes as lightweight points, newest first.
//
// 时间窗口由调用方按返回点的实际跨度算，这里只负责取点，避免把「看几天」写死在 SQL 里。
// 类型分布用 TimelineCounts 单独取——它必须忽略类型过滤，跟着本条查询走会算错。
func (s *ExplorationStore) Timeline(kinds []string, limit int) ([]TimelinePoint, error) {
	if limit <= 0 || limit > TimelineLimit {
		limit = TimelineLimit
	}

	args := []any{s.expID}
	where := "exploration_id=$1"
	if len(kinds) > 0 {
		marks := make([]string, 0, len(kinds))
		for _, k := range kinds {
			args = append(args, k)
			marks = append(marks, "$"+fmt.Sprint(len(args)))
		}
		where += " AND kind IN (" + strings.Join(marks, ",") + ")"
	}

	args = append(args, limit)
	// 只抽一条短标题：finding 用 name，其余用 summary/text/body 里的第一条非空。
	// 都在 SQL 里判断，避免把整份 payload 拉到应用层再丢弃。
	rows, err := s.db.Query(`
SELECT id, kind, state, COALESCE(origin,''), priority, created_at,
       COALESCE(
         NULLIF(payload->>'name',''),
         NULLIF(payload->>'summary',''),
         NULLIF(payload->>'text',''),
         NULLIF(payload->>'body',''),
         ''
       ),
       COALESCE(payload->>'severity','')
  FROM exploration_nodes
 WHERE `+where+`
 ORDER BY id DESC
 LIMIT $`+fmt.Sprint(len(args)), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	points := make([]TimelinePoint, 0, 256)
	for rows.Next() {
		var p TimelinePoint
		if err := rows.Scan(&p.ID, &p.Kind, &p.State, &p.Origin, &p.Priority, &p.Created,
			&p.Title, &p.Severity); err != nil {
			return nil, err
		}
		// 超长标题在 SQL 外截断：泳道只显示前几十个字，悬停才看全。
		p.Title = ellipsizeRunes(p.Title, 120)
		points = append(points, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return points, nil
}

// TimelineCounts returns node counts per kind for this exploration, ignoring
// any kind filter — the 类型分布 card should always show the whole task.
func (s *ExplorationStore) TimelineCounts() (map[string]int, error) {
	return s.Stats()
}

// BucketTimeline groups points into fixed-width buckets so the density strip can
// be drawn without the frontend re-deriving time math (and drifting from the axis).
//
// width 是窗口宽度；返回的桶按时间升序，且**补齐空窗**——否则密度条会把
// 「中间两小时没人干活」画成连续的柱子。
func BucketTimeline(points []TimelinePoint, width time.Duration) []TimelineBucket {
	if len(points) == 0 || width <= 0 {
		return nil
	}

	minT, maxT := points[0].Created, points[0].Created
	for _, p := range points[1:] {
		if p.Created.Before(minT) {
			minT = p.Created
		}
		if p.Created.After(maxT) {
			maxT = p.Created
		}
	}
	start := minT.UTC().Truncate(width)
	end := maxT.UTC().Truncate(width)

	n := int(end.Sub(start)/width) + 1
	if n > 2000 { // 防御：极长任务（数月）不至于把响应撑爆
		n = 2000
	}
	buckets := make([]TimelineBucket, n)
	for i := range buckets {
		buckets[i] = TimelineBucket{
			Start: start.Add(time.Duration(i) * width),
			Kinds: map[string]int{},
		}
	}
	for _, p := range points {
		idx := int(p.Created.UTC().Truncate(width).Sub(start) / width)
		if idx < 0 || idx >= n {
			continue
		}
		buckets[idx].Total++
		buckets[idx].Kinds[p.Kind]++
	}
	return buckets
}

// ellipsizeRunes 按字符（不是字节）截断，避免把中文切成半个字，并补省略号。
// 与 exploration.go 的 truncateRunes 分开：那个不带省略号，用于审核意见截断。
func ellipsizeRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max]) + "…"
}
