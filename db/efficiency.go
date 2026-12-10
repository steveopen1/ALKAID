package db

import (
	"database/sql"
	"fmt"
)

// 执行效率看板的聚合查询。
//
// 回答三个问题：时间花在哪（LLM / 工具 / 空闲）、谁在拖（分角色延迟）、卡了多久（排队）。
// 数据来源都是已有表，不新增写入：
//   llm_usage         —— 每次 LLM 调用的延迟与 tokens（按 worker 角色分）
//   activity          —— tool_use/tool_result 配对可算工具耗时；node_id 归属意图
//   exploration_nodes —— 意图创建/完成时间，算排队与吞吐
//
// 单意图的 LLM 耗时用 activity 的时序间隙估算：tool_result → 下一次 tool_use 之间的
// 间隔就是这一轮 LLM 的思考/生成时间，比"工具调用数 × 平均延迟"更贴近真实。

type EffThroughput struct {
	Done        int64   `json:"done"`
	Running     int64   `json:"running"`
	Pending     int64   `json:"pending"`
	PerHour     float64 `json:"per_hour"`
	AvgSec      int64   `json:"avg_sec"`
	P50Sec      int64   `json:"p50_sec"`
	P90Sec      int64   `json:"p90_sec"`
	AvgQueueSec int64   `json:"avg_queue_sec"`
}

type EffTimeSplit struct {
	// TotalSec = 观察窗口 × worker 数（可用的总工时）
	TotalSec int64 `json:"total_sec"`
	LLMSec   int64 `json:"llm_sec"`
	ToolSec  int64 `json:"tool_sec"`
	IdleSec  int64 `json:"idle_sec"`
}

type EffRole struct {
	Role     string `json:"role"`
	Calls    int64  `json:"calls"`
	AvgMS    int64  `json:"avg_ms"`
	P50MS    int64  `json:"p50_ms"`
	P90MS    int64  `json:"p90_ms"`
	MaxMS    int64  `json:"max_ms"`
	TotalSec int64  `json:"total_sec"`
	AvgIn    int64  `json:"avg_in"`
	AvgOut   int64  `json:"avg_out"`
}

type EffHourly struct {
	Hour    string `json:"hour"`
	Calls   int64  `json:"calls"`
	P50In   int64  `json:"p50_in"`
	P90In   int64  `json:"p90_in"`
	Done    int64  `json:"done"`
	LLMSec  int64  `json:"llm_sec"`
	ToolSec int64  `json:"tool_sec"`
}

type EffIntent struct {
	TailID    int64  `json:"tail_id"`
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	State     string `json:"state"`
	Sec       int64  `json:"sec"`
	ToolCalls int64  `json:"tool_calls"`
	QueueSec  int64  `json:"queue_sec"`
	LLMSec    int64  `json:"llm_sec"`
	ToolSec   int64  `json:"tool_sec"`
}

type EffTool struct {
	Tool     string  `json:"tool"`
	Calls    int64   `json:"calls"`
	AvgSec   float64 `json:"avg_sec"`
	MaxSec   float64 `json:"max_sec"`
	TotalSec float64 `json:"total_sec"`
}

// EffRunning 是「正在执行」的一条意图现场（实时推送用）：
// elapsed 从本条意图第一次活动算起，idle 是距最后一次活动多久 —— idle 变大说明可能卡住。
type EffRunning struct {
	ID         int64  `json:"id"`
	Title      string `json:"title"`
	ElapsedSec int64  `json:"elapsed_sec"`
	ToolCalls  int64  `json:"tool_calls"`
	IdleSec    int64  `json:"idle_sec"`
	Owner      string `json:"owner"`
}

type TaskEfficiency struct {
	WindowHours int `json:"window_hours"`
	// ActiveSpanSec 是窗口内「任务真正在跑」的跨度（首次到末次 LLM 调用）。
	// 抽屉看板用它当分母：用「24 小时」当分母会把睡觉时间算成空闲，比例失真。
	ActiveSpanSec   int64         `json:"active_span_sec"`
	Throughput      EffThroughput `json:"throughput"`
	TimeSplit       EffTimeSplit  `json:"time_split"`
	ByRole          []EffRole     `json:"by_role"`
	ContextTrend    []EffHourly   `json:"context_trend"`
	ThroughputTrend []EffHourly   `json:"throughput_trend"`
	Live            []EffRunning  `json:"live"`
	SlowIntents     []EffIntent   `json:"slow_intents"`
	TopTools        []EffTool     `json:"top_tools"`
}

func (d *DB) TaskEfficiency(explorationID int64, hours int) (*TaskEfficiency, error) {
	if hours <= 0 || hours > 168 {
		hours = 24
	}
	out := &TaskEfficiency{
		WindowHours:     hours,
		ByRole:          []EffRole{},
		ContextTrend:    []EffHourly{},
		ThroughputTrend: []EffHourly{},
		SlowIntents:     []EffIntent{},
		TopTools:        []EffTool{},
	}
	since := fmt.Sprintf("%d hours", hours)

	// ---- 1) 分角色 LLM 调用 ----
	rows, err := d.Query(`SELECT COALESCE(NULLIF(worker,''),'(main)') AS role,
       COUNT(*)::bigint,
       COALESCE(ROUND(AVG(latency_ms))::bigint,0),
       COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY latency_ms)::bigint,0),
       COALESCE(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY latency_ms)::bigint,0),
       COALESCE(MAX(latency_ms)::bigint,0),
       COALESCE(ROUND(SUM(latency_ms)/1000.0)::bigint,0),
       COALESCE(ROUND(AVG(input_tokens))::bigint,0),
       COALESCE(ROUND(AVG(output_tokens))::bigint,0)
FROM llm_usage
WHERE exploration_id=$1 AND ts > now()-($2)::interval
GROUP BY 1 ORDER BY 7 DESC`, explorationID, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r EffRole
		if err := rows.Scan(&r.Role, &r.Calls, &r.AvgMS, &r.P50MS, &r.P90MS, &r.MaxMS, &r.TotalSec, &r.AvgIn, &r.AvgOut); err != nil {
			rows.Close()
			return nil, err
		}
		out.ByRole = append(out.ByRole, r)
		out.TimeSplit.LLMSec += r.TotalSec
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// ---- 2) 工具耗时（tool_use → tool_result 配对；单条上限 10 分钟，避免长挂任务拉偏均值）----
	rows, err = d.Query(`WITH u AS (
    SELECT tool_use_id, tool, created_at FROM activity
    WHERE exploration_id=$1 AND kind='tool_use' AND COALESCE(tool_use_id,'')<>'' AND created_at > now()-($2)::interval
), r AS (
    SELECT tool_use_id, created_at FROM activity
    WHERE exploration_id=$1 AND kind='tool_result' AND COALESCE(tool_use_id,'')<>'' AND created_at > now()-($2)::interval
), pair AS (
    SELECT u.tool, EXTRACT(epoch FROM (r.created_at-u.created_at)) AS sec
    FROM u JOIN r ON r.tool_use_id=u.tool_use_id AND r.created_at>=u.created_at
)
SELECT tool, COUNT(*)::bigint,
       COALESCE(ROUND(AVG(sec)::numeric,2),0),
       COALESCE(ROUND(MAX(sec)::numeric,2),0),
       COALESCE(ROUND(SUM(LEAST(sec,600))::numeric,0),0)
FROM pair GROUP BY 1 ORDER BY 5 DESC LIMIT 12`, explorationID, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var t EffTool
		if err := rows.Scan(&t.Tool, &t.Calls, &t.AvgSec, &t.MaxSec, &t.TotalSec); err != nil {
			rows.Close()
			return nil, err
		}
		out.TopTools = append(out.TopTools, t)
		out.TimeSplit.ToolSec += int64(t.TotalSec)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// ---- 3) 每意图：活跃时长（相邻事件间隔求和并封顶，排除挂起/重启造成的空档）----
	// 直接用 completed_at-created_at 会把「排队 + 被中断后重排」全算进去，
	// 曾出现 668 分钟这种假数据；这里只累计相邻 activity 的间隔，单段封顶 300s。
	rows, err = d.Query(`WITH ev AS (
    SELECT node_id, kind, created_at FROM activity
    WHERE exploration_id=$1 AND node_id IS NOT NULL AND created_at > now()-($2)::interval
), seq AS (
    SELECT node_id, kind, created_at,
           LAG(kind) OVER (PARTITION BY node_id ORDER BY created_at) AS prev_kind,
           LAG(created_at) OVER (PARTITION BY node_id ORDER BY created_at) AS prev_ts
    FROM ev
), per AS (
    SELECT node_id,
           MIN(created_at) AS started,
           COUNT(*) FILTER (WHERE kind='tool_use')::bigint AS tool_calls,
           COALESCE(SUM(LEAST(EXTRACT(epoch FROM (created_at-prev_ts)),300)) FILTER (WHERE prev_ts IS NOT NULL),0) AS active_sec,
           COALESCE(SUM(LEAST(EXTRACT(epoch FROM (created_at-prev_ts)),300)) FILTER (WHERE kind='tool_use' AND prev_ts IS NOT NULL),0) AS llm_sec,
           COALESCE(SUM(LEAST(EXTRACT(epoch FROM (created_at-prev_ts)),600)) FILTER (WHERE prev_kind='tool_use' AND kind='tool_result'),0) AS tool_sec
    FROM seq GROUP BY node_id
)
SELECT p.node_id,
       COALESCE(n.state,''),
       COALESCE(NULLIF(n.payload->>'title',''), NULLIF(n.payload->>'summary',''), '(意图 #'||p.node_id||')'),
       ROUND(p.active_sec)::bigint,
       p.tool_calls,
       GREATEST(0, LEAST(EXTRACT(epoch FROM (p.started-n.created_at)), 7200))::bigint,
       ROUND(p.llm_sec)::bigint,
       ROUND(p.tool_sec)::bigint
FROM per p JOIN exploration_nodes n ON n.id=p.node_id
ORDER BY 4 DESC LIMIT 10`, explorationID, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var it EffIntent
		var title string
		if err := rows.Scan(&it.ID, &it.State, &title, &it.Sec, &it.ToolCalls, &it.QueueSec, &it.LLMSec, &it.ToolSec); err != nil {
			rows.Close()
			return nil, err
		}
		it.TailID = it.ID
		it.Title = truncateRunes(title, 80)
		out.SlowIntents = append(out.SlowIntents, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// ---- 4) 吞吐与排队（同样用封顶后的活跃时长，避免长尾假数据）----
	var avgQ sql.NullFloat64
	if err := d.QueryRow(`WITH ev AS (
    SELECT n.id, n.state, n.created_at,
           (SELECT MIN(a.created_at) FROM activity a WHERE a.node_id=n.id) AS first_seen
    FROM exploration_nodes n
    WHERE n.exploration_id=$1 AND n.kind='intent' AND n.created_at > now()-($2)::interval
), dur AS (
    SELECT e.id, e.state, e.created_at, e.first_seen,
           COALESCE((
             SELECT SUM(LEAST(d.gap,300))
             FROM (
               SELECT EXTRACT(epoch FROM (a.created_at - LAG(a.created_at) OVER (ORDER BY a.created_at))) AS gap
               FROM activity a WHERE a.node_id=e.id
             ) d
             WHERE d.gap IS NOT NULL
           ),0) AS active_sec
    FROM ev e
)
SELECT
    COUNT(*) FILTER (WHERE state='done')::bigint,
    COUNT(*) FILTER (WHERE state IN ('running','claimed','doing'))::bigint,
    COUNT(*) FILTER (WHERE state IN ('created','pending','queued'))::bigint,
    COALESCE(ROUND(AVG(active_sec) FILTER (WHERE state='done'))::bigint,0),
    COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY active_sec) FILTER (WHERE state='done')::bigint,0),
    COALESCE(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY active_sec) FILTER (WHERE state='done')::bigint,0),
    COALESCE(AVG(GREATEST(0, LEAST(EXTRACT(epoch FROM (first_seen-created_at)), 7200))),0)
FROM dur`,
		explorationID, since).Scan(&out.Throughput.Done, &out.Throughput.Running, &out.Throughput.Pending,
		&out.Throughput.AvgSec, &out.Throughput.P50Sec, &out.Throughput.P90Sec, &avgQ); err != nil {
		return nil, err
	}
	out.Throughput.AvgQueueSec = int64(avgQ.Float64)
	if hours > 0 {
		out.Throughput.PerHour = float64(out.Throughput.Done) / float64(hours)
	}

	// 观察窗口内「真正在跑」的跨度：时间去向的比例应该用它当分母
	if err := d.QueryRow(`SELECT COALESCE(EXTRACT(epoch FROM (MAX(ts)-MIN(ts)))::bigint,0)
FROM llm_usage WHERE exploration_id=$1 AND ts > now()-($2)::interval`, explorationID, since).Scan(&out.ActiveSpanSec); err != nil {
		return nil, err
	}

	// ---- 5) 每小时：上下文规模 / 调用数 / 吞吐 ----
	rows, err = d.Query(`SELECT to_char(date_trunc('hour', ts),'HH24:00') AS hour,
       COUNT(*)::bigint,
       COALESCE(ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY input_tokens))::bigint,0),
       COALESCE(ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY input_tokens))::bigint,0),
       COALESCE(ROUND(SUM(latency_ms)/1000.0)::bigint,0)
FROM llm_usage WHERE exploration_id=$1 AND ts > now()-($2)::interval
GROUP BY 1, date_trunc('hour', ts) ORDER BY date_trunc('hour', ts)`, explorationID, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var h EffHourly
		if err := rows.Scan(&h.Hour, &h.Calls, &h.P50In, &h.P90In, &h.LLMSec); err != nil {
			rows.Close()
			return nil, err
		}
		out.ContextTrend = append(out.ContextTrend, h)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = d.Query(`SELECT to_char(date_trunc('hour', completed_at),'HH24:00') AS hour, COUNT(*)::bigint
FROM exploration_nodes
WHERE exploration_id=$1 AND kind='intent' AND state='done'
  AND completed_at > now()-($2)::interval
GROUP BY 1, date_trunc('hour', completed_at) ORDER BY date_trunc('hour', completed_at)`, explorationID, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var h EffHourly
		if err := rows.Scan(&h.Hour, &h.Done); err != nil {
			rows.Close()
			return nil, err
		}
		out.ThroughputTrend = append(out.ThroughputTrend, h)
	}
	rows.Close()
	return out, rows.Err()
}

// TaskEfficiencyLive 只查「正在执行的意图」的现场数据：3 秒级推送用它，
// 单条意图的聚合走 idx_act_node 索引，代价可忽略。
func (d *DB) TaskEfficiencyLive(explorationID int64) ([]EffRunning, error) {
	rows, err := d.Query(`SELECT n.id,
       COALESCE(NULLIF(n.payload->>'title',''), NULLIF(n.payload->>'summary',''), '#'||n.id),
       GREATEST(0, EXTRACT(epoch FROM (now() - COALESCE(mn.first_seen, n.created_at))))::bigint,
       COALESCE(cnt.calls,0),
       GREATEST(0, EXTRACT(epoch FROM (now() - COALESCE(mx.last_seen, n.created_at))))::bigint,
       COALESCE(n.owner,'')
FROM exploration_nodes n
LEFT JOIN LATERAL (SELECT MIN(a.created_at) AS first_seen FROM activity a WHERE a.node_id=n.id) mn ON TRUE
LEFT JOIN LATERAL (SELECT MAX(a.created_at) AS last_seen FROM activity a WHERE a.node_id=n.id) mx ON TRUE
LEFT JOIN LATERAL (SELECT COUNT(*)::bigint AS calls FROM activity a WHERE a.node_id=n.id AND a.kind='tool_use') cnt ON TRUE
WHERE n.exploration_id=$1 AND n.kind='intent' AND n.state IN ('running','claimed','doing')
ORDER BY n.id DESC LIMIT 8`, explorationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []EffRunning{}
	for rows.Next() {
		var r EffRunning
		var title string
		if err := rows.Scan(&r.ID, &title, &r.ElapsedSec, &r.ToolCalls, &r.IdleSec, &r.Owner); err != nil {
			return nil, err
		}
		r.Title = truncateRunes(title, 90)
		out = append(out, r)
	}
	return out, rows.Err()
}

// TaskEfficiencyFast 是完整聚合的「轻量子集」：分角色延迟 + 吞吐 + 运行跨度 + 实时意图。
// 完整聚合（0.9s）里最贵的是 24h activity 的窗口函数；实时推送只要这几块，几毫秒就能回来。
func (d *DB) TaskEfficiencyFast(explorationID int64, hours int) (*TaskEfficiency, error) {
	if hours <= 0 || hours > 168 {
		hours = 24
	}
	out := &TaskEfficiency{WindowHours: hours, ByRole: []EffRole{}, Live: []EffRunning{}}
	since := fmt.Sprintf("%d hours", hours)

	rows, err := d.Query(`SELECT COALESCE(NULLIF(worker,''),'(main)') AS role,
       COUNT(*)::bigint,
       COALESCE(ROUND(AVG(latency_ms))::bigint,0),
       COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY latency_ms)::bigint,0),
       COALESCE(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY latency_ms)::bigint,0),
       COALESCE(MAX(latency_ms)::bigint,0),
       COALESCE(ROUND(SUM(latency_ms)/1000.0)::bigint,0),
       COALESCE(ROUND(AVG(input_tokens))::bigint,0),
       COALESCE(ROUND(AVG(output_tokens))::bigint,0)
FROM llm_usage WHERE exploration_id=$1 AND ts > now()-($2)::interval
GROUP BY 1 ORDER BY 7 DESC`, explorationID, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r EffRole
		if err := rows.Scan(&r.Role, &r.Calls, &r.AvgMS, &r.P50MS, &r.P90MS, &r.MaxMS, &r.TotalSec, &r.AvgIn, &r.AvgOut); err != nil {
			rows.Close()
			return nil, err
		}
		out.ByRole = append(out.ByRole, r)
		out.TimeSplit.LLMSec += r.TotalSec
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	var avgQ sql.NullFloat64
	if err := d.QueryRow(`WITH ev AS (
    SELECT n.id, n.state, n.created_at,
           (SELECT MIN(a.created_at) FROM activity a WHERE a.node_id=n.id) AS first_seen
    FROM exploration_nodes n
    WHERE n.exploration_id=$1 AND n.kind='intent' AND n.created_at > now()-($2)::interval
), dur AS (
    SELECT e.id, e.state, e.created_at, e.first_seen,
           COALESCE((
             SELECT SUM(LEAST(d.gap,300)) FROM (
               SELECT EXTRACT(epoch FROM (a.created_at - LAG(a.created_at) OVER (ORDER BY a.created_at))) AS gap
               FROM activity a WHERE a.node_id=e.id
             ) d WHERE d.gap IS NOT NULL
           ),0) AS active_sec
    FROM ev e
)
SELECT COUNT(*) FILTER (WHERE state='done')::bigint,
       COUNT(*) FILTER (WHERE state IN ('running','claimed','doing'))::bigint,
       COUNT(*) FILTER (WHERE state IN ('created','pending','queued'))::bigint,
       COALESCE(ROUND(AVG(active_sec) FILTER (WHERE state='done'))::bigint,0),
       COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY active_sec) FILTER (WHERE state='done')::bigint,0),
       COALESCE(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY active_sec) FILTER (WHERE state='done')::bigint,0),
       COALESCE(AVG(GREATEST(0, LEAST(EXTRACT(epoch FROM (first_seen-created_at)), 7200))),0)
FROM dur`, explorationID, since).Scan(&out.Throughput.Done, &out.Throughput.Running, &out.Throughput.Pending,
		&out.Throughput.AvgSec, &out.Throughput.P50Sec, &out.Throughput.P90Sec, &avgQ); err != nil {
		return nil, err
	}
	out.Throughput.AvgQueueSec = int64(avgQ.Float64)
	out.Throughput.PerHour = float64(out.Throughput.Done) / float64(hours)

	if err := d.QueryRow(`SELECT COALESCE(EXTRACT(epoch FROM (MAX(ts)-MIN(ts)))::bigint,0)
FROM llm_usage WHERE exploration_id=$1 AND ts > now()-($2)::interval`, explorationID, since).Scan(&out.ActiveSpanSec); err != nil {
		return nil, err
	}

	live, err := d.TaskEfficiencyLive(explorationID)
	if err != nil {
		return nil, err
	}
	out.Live = live
	return out, nil
}
