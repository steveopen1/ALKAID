package db

import "time"

// 复测态势（交付中心「复测概览」页）。
//
// 口径说明（这三条不写下来一定会被后人算错）：
//  1. 修复率的分母是「有明确结论的最新一次复测」= fixed + reproduced，
//     inconclusive（无法确认）与 failed（复测失败）不算分母 —— 它们既不能证明
//     修好了、也不能证明没修，混进分母会让修复率永远偏低。
//  2. 「是否已复测」按 finding 去重（一个漏洞复测 3 次仍算 1 条已复测），
//     否则反复复测同一漏洞会把覆盖率刷高。
//  3. 每个漏洞只看**最新一次**复测的结论（DISTINCT ON + finished_at DESC），
//     因为复测是「验证当前状态」，历史结论会被后续复测推翻。
//
// 数据全部来自已有表（findings / finding_retests），不新增写入。

type RetestVerdictCounts struct {
	Fixed        int `json:"fixed"`
	Reproduced   int `json:"reproduced"`
	Inconclusive int `json:"inconclusive"`
	Failed       int `json:"failed"`
	Pending      int `json:"pending"`
	Running      int `json:"running"`
}

type RetestSeverityRow struct {
	Severity  string  `json:"severity"`
	Total     int     `json:"total"`
	Retested  int     `json:"retested"`
	Fixed     int     `json:"fixed"`
	FixRate   float64 `json:"fix_rate"`   // fixed / (fixed + reproduced)
	CoverRate float64 `json:"cover_rate"` // retested / total
}

type RetestTaskRow struct {
	TaskID    int64   `json:"task_id"`
	TaskName  string  `json:"task_name"`
	Total     int     `json:"total"`
	Retested  int     `json:"retested"`
	Fixed     int     `json:"fixed"`
	FixRate   float64 `json:"fix_rate"`
	CoverRate float64 `json:"cover_rate"`
}

type RetestTrendPoint struct {
	Day        string `json:"day"`
	Runs       int    `json:"runs"`
	Fixed      int    `json:"fixed"`
	Reproduced int    `json:"reproduced"`
}

type FindingRetestOverview struct {
	Total      int     `json:"total"`      // 筛选范围内的漏洞总数
	Retested   int     `json:"retested"`   // 至少复测过一次的漏洞数
	Never      int     `json:"never"`      // 从未复测
	Runs       int     `json:"runs"`       // 复测次数（含重复）
	Active     int     `json:"active"`     // 进行中（pending + running）
	Conclusive int     `json:"conclusive"` // 有明确结论的漏洞数（修复率分母）
	Fixed      int     `json:"fixed"`      // 最新结论 = 已修复
	FixRate    float64 `json:"fix_rate"`   // fixed / conclusive
	CoverRate  float64 `json:"cover_rate"` // retested / total

	Verdicts   RetestVerdictCounts `json:"verdicts"`
	BySeverity []RetestSeverityRow `json:"by_severity"`
	ByTask     []RetestTaskRow     `json:"by_task"`
	Trend      []RetestTrendPoint  `json:"trend"`
}

func rate(num, den int) float64 {
	if den <= 0 {
		return 0
	}
	return float64(num) / float64(den)
}

// FindingRetestOverview 按筛选条件统计复测态势。filter 与发现/复测列表共用，
// 因此页面上切任务/公司时概览与列表的口径始终一致。
func (d *DB) FindingRetestOverview(f FindingFilter) (*FindingRetestOverview, error) {
	f, err := d.applyAssetScope(f)
	if err != nil {
		return nil, err
	}
	where, args := f.where()

	// matched：筛选范围内的漏洞（带 severity / task_id，供分组）
	// latest：每个漏洞最新一次复测的结论
	cte := `WITH matched AS (
    SELECT f.id, f.severity, f.task_id, COALESCE(t.description, '') AS task_name
    FROM findings f LEFT JOIN tasks t ON f.task_id = t.id` + where + `
), allr AS (
    SELECT r.* FROM finding_retests r JOIN matched m ON m.id = r.finding_id
), latest AS (
    SELECT DISTINCT ON (finding_id) finding_id, status, verdict
    FROM finding_retests WHERE finding_id IN (SELECT id FROM matched)
    ORDER BY finding_id, finished_at DESC NULLS LAST, id DESC
)`

	out := &FindingRetestOverview{BySeverity: []RetestSeverityRow{}, ByTask: []RetestTaskRow{}, Trend: []RetestTrendPoint{}}

	var conclusive int
	if err := d.QueryRow(cte+`
SELECT (SELECT count(*) FROM matched),
       (SELECT count(DISTINCT finding_id) FROM allr),
       (SELECT count(*) FROM allr),
       (SELECT count(*) FROM allr WHERE status IN ('pending','running')),
       (SELECT count(*) FROM latest WHERE verdict IN ('fixed','reproduced')),
       (SELECT count(*) FROM latest WHERE verdict = 'fixed')
`, args...).Scan(&out.Total, &out.Retested, &out.Runs, &out.Active, &conclusive, &out.Fixed); err != nil {
		return nil, err
	}
	out.Never = out.Total - out.Retested
	if out.Never < 0 {
		out.Never = 0
	}
	out.Conclusive = conclusive
	out.FixRate = rate(out.Fixed, conclusive)
	out.CoverRate = rate(out.Retested, out.Total)

	if err := d.QueryRow(cte+`
SELECT count(*) FILTER (WHERE status = 'pending'),
       count(*) FILTER (WHERE status = 'running'),
       count(*) FILTER (WHERE status = 'failed'),
       count(*) FILTER (WHERE status = 'completed' AND verdict = 'fixed'),
       count(*) FILTER (WHERE status = 'completed' AND verdict = 'reproduced'),
       count(*) FILTER (WHERE status = 'completed' AND verdict = 'inconclusive')
FROM allr`, args...).Scan(&out.Verdicts.Pending, &out.Verdicts.Running, &out.Verdicts.Failed,
		&out.Verdicts.Fixed, &out.Verdicts.Reproduced, &out.Verdicts.Inconclusive); err != nil {
		return nil, err
	}

	// 按风险等级
	rows, err := d.Query(cte+`
SELECT m.severity,
       count(*)::bigint,
       count(l.finding_id)::bigint,
       count(*) FILTER (WHERE l.verdict = 'fixed')::bigint,
       count(*) FILTER (WHERE l.verdict IN ('fixed','reproduced'))::bigint
FROM matched m LEFT JOIN latest l ON l.finding_id = m.id
GROUP BY m.severity
ORDER BY CASE m.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END DESC`,
		args...)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r RetestSeverityRow
		var conclusiveN int
		if err := rows.Scan(&r.Severity, &r.Total, &r.Retested, &r.Fixed, &conclusiveN); err != nil {
			rows.Close()
			return nil, err
		}
		r.FixRate = rate(r.Fixed, conclusiveN)
		r.CoverRate = rate(r.Retested, r.Total)
		out.BySeverity = append(out.BySeverity, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// 按任务（只列有漏洞的前 8 个，避免长尾把面板撑爆）
	rows, err = d.Query(cte+`
SELECT COALESCE(m.task_id, 0), COALESCE(MAX(m.task_name), ''),
       count(*)::bigint,
       count(l.finding_id)::bigint,
       count(*) FILTER (WHERE l.verdict = 'fixed')::bigint,
       count(*) FILTER (WHERE l.verdict IN ('fixed','reproduced'))::bigint
FROM matched m LEFT JOIN latest l ON l.finding_id = m.id
GROUP BY m.task_id
ORDER BY count(*) DESC
LIMIT 8`, args...)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r RetestTaskRow
		var conclusiveN int
		if err := rows.Scan(&r.TaskID, &r.TaskName, &r.Total, &r.Retested, &r.Fixed, &conclusiveN); err != nil {
			rows.Close()
			return nil, err
		}
		r.FixRate = rate(r.Fixed, conclusiveN)
		r.CoverRate = rate(r.Retested, r.Total)
		out.ByTask = append(out.ByTask, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// 近 14 天复测趋势（按复测发起日）
	rows, err = d.Query(cte+`
SELECT to_char(r.created_at AT TIME ZONE 'Asia/Shanghai','MM/DD') AS day,
       count(*)::int,
       count(*) FILTER (WHERE r.verdict = 'fixed')::int,
       count(*) FILTER (WHERE r.verdict = 'reproduced')::int
FROM allr r
WHERE r.created_at >= (now() AT TIME ZONE 'Asia/Shanghai')::date - interval '13 days'
GROUP BY 1, (r.created_at AT TIME ZONE 'Asia/Shanghai')::date
ORDER BY (r.created_at AT TIME ZONE 'Asia/Shanghai')::date`, args...)
	if err != nil {
		return nil, err
	}
	got := map[string]RetestTrendPoint{}
	for rows.Next() {
		var p RetestTrendPoint
		if err := rows.Scan(&p.Day, &p.Runs, &p.Fixed, &p.Reproduced); err != nil {
			rows.Close()
			return nil, err
		}
		got[p.Day] = p
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// 补齐空缺日：没有复测的那天必须在图上占位 0，否则趋势会被画成连续线。
	loc, _ := time.LoadLocation("Asia/Shanghai")
	now := time.Now().In(loc)
	for i := 13; i >= 0; i-- {
		day := now.AddDate(0, 0, -i).Format("01/02")
		if p, ok := got[day]; ok {
			out.Trend = append(out.Trend, p)
		} else {
			out.Trend = append(out.Trend, RetestTrendPoint{Day: day})
		}
	}
	return out, nil
}
