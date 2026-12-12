package db

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// 意图审批审计数据层（增强·意图审批留痕）。
//
// 背景：开启意图审批后，审核 agent 的研判结论与后续处置（通过/驳回/未决）此前只
// 存在于活动流与节点 payload 里——任务删掉、节点被覆盖后就再也追溯不到「谁在什么时候
// 因为什么放行/驳回了一条意图」。这里把每次处置落成一行独立审计记录，与业务表解耦：
// 任务页的「意图审批记录」子 tab 与安全审计页的「意图审批」全局视图共用同一张表。
//
// decision 取值：
//
// approve   —— 通过（意图转 open 进入执行）
// reject    —— 驳回（退回 planner 修订，note 为驳回理由）
// undecided —— 审核 agent 拿不准，保留人工处置
// advice    —— 预审建议（人工全审模式下的 pass/revise，仅建议不处置）
//
// source 取值：auto（审核 agent）/ manual（人工）。
const (
	IntentDecisionApprove   = "approve"
	IntentDecisionReject    = "reject"
	IntentDecisionUndecided = "undecided"
	IntentDecisionAdvice    = "advice"

	IntentSourceAuto   = "auto"
	IntentSourceManual = "manual"
)

// IntentReview 是一条意图审批审计记录。
type IntentReview struct {
	ID             int64     `json:"id"`
	CreatedAt      time.Time `json:"created_at"`
	TaskID         int64     `json:"task_id"`
	IntentID       int64     `json:"intent_id"`
	TaskName       string    `json:"task_name"`
	Decision       string    `json:"decision"`
	Source         string    `json:"source"`
	Reviewer       string    `json:"reviewer"`
	Note           string    `json:"note"`
	Risk           string    `json:"risk"`
	IntentText     string    `json:"intent_text"`
	Executor       string    `json:"executor"`
	Origin         string    `json:"origin"`
	ContentVersion int       `json:"content_version"`
	IntentState    string    `json:"intent_state"`
	// CurrentState 是 LEFT JOIN exploration_nodes 拿到的意图「现在的」状态，
	// 用来回答用户最关心的那句「这条意图后来到底跑完了没有」。
	CurrentState string `json:"current_state"`
}

// RecordIntentReview 写入一条意图审批审计。
// 审计不能反向影响业务：调用方一律「记日志但不因失败中断处置」。
func (d *DB) RecordIntentReview(r *IntentReview) error {
	if r == nil {
		return nil
	}
	decision := strings.TrimSpace(r.Decision)
	if decision == "" {
		decision = IntentDecisionUndecided
	}
	source := strings.TrimSpace(r.Source)
	if source == "" {
		source = IntentSourceAuto
	}
	_, err := d.Exec(`INSERT INTO intent_reviews(
    task_id, intent_id, task_name, decision, source, reviewer, note, risk,
    intent_text, executor, origin, content_version, intent_state)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
		r.TaskID, r.IntentID, r.TaskName, decision, source, r.Reviewer, r.Note, r.Risk,
		r.IntentText, r.Executor, r.Origin, r.ContentVersion, r.IntentState)
	return err
}

// IntentReviewFilter 是列表/统计共用的筛选条件。
type IntentReviewFilter struct {
	TaskID   int64
	Decision string
	Source   string
	Search   string
	From     *time.Time
	To       *time.Time
	Limit    int
	Offset   int
}

// intentReviewConditions 生成 WHERE 片段；列表与统计共用同一份条件，
// 保证「筛出来的行」与「图表里的数」口径一致。
func intentReviewConditions(f IntentReviewFilter) ([]string, []any) {
	var conds []string
	var args []any
	if f.TaskID > 0 {
		args = append(args, f.TaskID)
		conds = append(conds, "task_id=$"+strconv.Itoa(len(args)))
	}
	if v := strings.TrimSpace(f.Decision); v != "" {
		args = append(args, v)
		conds = append(conds, "decision=$"+strconv.Itoa(len(args)))
	}
	if v := strings.TrimSpace(f.Source); v != "" {
		args = append(args, v)
		conds = append(conds, "source=$"+strconv.Itoa(len(args)))
	}
	if f.From != nil {
		args = append(args, *f.From)
		conds = append(conds, "created_at >= $"+strconv.Itoa(len(args)))
	}
	if f.To != nil {
		args = append(args, *f.To)
		conds = append(conds, "created_at < $"+strconv.Itoa(len(args)))
	}
	if q := strings.TrimSpace(f.Search); q != "" {
		args = append(args, "%"+q+"%")
		mark := "$" + strconv.Itoa(len(args))
		conds = append(conds, "(note ILIKE "+mark+" OR intent_text ILIKE "+mark+
			" OR task_name ILIKE "+mark+" OR reviewer ILIKE "+mark+")")
	}
	return conds, args
}

// ListIntentReviews 分页列出意图审批记录（最新在前），并带出意图当前状态。
func (d *DB) ListIntentReviews(f IntentReviewFilter) ([]IntentReview, int, error) {
	limit := f.Limit
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	offset := f.Offset
	if offset < 0 {
		offset = 0
	}
	conds, args := intentReviewConditions(f)
	where := ""
	if len(conds) > 0 {
		where = " WHERE " + strings.Join(conds, " AND ")
	}
	var total int
	if err := d.QueryRow(`SELECT COUNT(*) FROM intent_reviews`+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	args = append(args, limit, offset)
	rows, err := d.Query(`SELECT r.id, r.created_at, r.task_id, r.intent_id, r.task_name,
       r.decision, r.source, r.reviewer, r.note, r.risk, r.intent_text, r.executor,
       r.origin, r.content_version, r.intent_state, COALESCE(n.state,'')
FROM intent_reviews r
LEFT JOIN exploration_nodes n ON n.id = r.intent_id`+where+`
ORDER BY r.id DESC LIMIT $`+strconv.Itoa(len(args)-1)+` OFFSET $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []IntentReview{}
	for rows.Next() {
		var r IntentReview
		if err := rows.Scan(&r.ID, &r.CreatedAt, &r.TaskID, &r.IntentID, &r.TaskName,
			&r.Decision, &r.Source, &r.Reviewer, &r.Note, &r.Risk, &r.IntentText,
			&r.Executor, &r.Origin, &r.ContentVersion, &r.IntentState, &r.CurrentState); err != nil {
			return nil, 0, err
		}
		out = append(out, r)
	}
	return out, total, rows.Err()
}

// ── 可视化聚合 ──

type IntentReviewKeyStat struct {
	Key   string `json:"key"`
	Count int    `json:"count"`
}

type IntentReviewTaskStat struct {
	TaskID   int64  `json:"task_id"`
	TaskName string `json:"task_name"`
	Count    int    `json:"count"`
	Approved int    `json:"approved"`
	Rejected int    `json:"rejected"`
}

type IntentReviewDailyStat struct {
	Day       string `json:"day"`
	Count     int    `json:"count"`
	Approved  int    `json:"approved"`
	Rejected  int    `json:"rejected"`
	Undecided int    `json:"undecided"`
}

type IntentReviewSummary struct {
	Total        int     `json:"total"`
	Approved     int     `json:"approved"`
	Rejected     int     `json:"rejected"`
	Undecided    int     `json:"undecided"`
	Advice       int     `json:"advice"`
	Manual       int     `json:"manual"`
	Auto         int     `json:"auto"`
	ApprovalRate float64 `json:"approval_rate"`
}

type IntentReviewStats struct {
	Summary    IntentReviewSummary     `json:"summary"`
	ByDecision []IntentReviewKeyStat   `json:"by_decision"`
	BySource   []IntentReviewKeyStat   `json:"by_source"`
	ByTask     []IntentReviewTaskStat  `json:"by_task"`
	Daily      []IntentReviewDailyStat `json:"daily"`
	PrevDaily  []IntentReviewDailyStat `json:"prev_daily"`
}

// IntentReviewTaskOption 是「按任务筛选」下拉里的一项。
type IntentReviewTaskOption struct {
	TaskID   int64  `json:"task_id"`
	TaskName string `json:"task_name"`
	Count    int    `json:"count"`
}

// IntentReviewTaskOptions 返回有审批记录的任务清单（不受当前筛选影响）。
//
// 单独查一次而不是从 ByTask 里取：ByTask 既有筛选（选了一个任务就只剩它自己）
// 又限了 Top 10，拿来当下拉数据源会导致「筛过一次就再也选不回别的任务」。
func (d *DB) IntentReviewTaskOptions(limit int) ([]IntentReviewTaskOption, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := d.Query(`SELECT task_id,
       COALESCE(NULLIF(MAX(task_name),''), '#'||task_id::text) AS tname,
       COUNT(*) AS n
FROM intent_reviews
GROUP BY 1
ORDER BY 3 DESC, 1 DESC
LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]IntentReviewTaskOption, 0, 16)
	for rows.Next() {
		var item IntentReviewTaskOption
		if err := rows.Scan(&item.TaskID, &item.TaskName, &item.Count); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// IntentReviewStats 计算图表要用的聚合：结论分布 / 来源分布 / 任务 Top / 28 天趋势。
func (d *DB) IntentReviewStats(f IntentReviewFilter) (IntentReviewStats, error) {
	var out IntentReviewStats
	conds, args := intentReviewConditions(f)
	where := ""
	if len(conds) > 0 {
		where = " WHERE " + strings.Join(conds, " AND ")
	}
	// 结论分布 + 汇总
	rows, err := d.Query(`SELECT decision, COUNT(*) FROM intent_reviews`+where+` GROUP BY 1 ORDER BY 2 DESC`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var k string
		var n int
		if err := rows.Scan(&k, &n); err != nil {
			rows.Close()
			return out, err
		}
		out.ByDecision = append(out.ByDecision, IntentReviewKeyStat{Key: k, Count: n})
		switch k {
		case IntentDecisionApprove:
			out.Summary.Approved = n
		case IntentDecisionReject:
			out.Summary.Rejected = n
		case IntentDecisionUndecided:
			out.Summary.Undecided = n
		case IntentDecisionAdvice:
			out.Summary.Advice = n
		}
		out.Summary.Total += n
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// 通过率只在「有明确处置」的分母上算（未决与建议不算通过也也不算不通过）。
	if decided := out.Summary.Approved + out.Summary.Rejected; decided > 0 {
		out.Summary.ApprovalRate = float64(out.Summary.Approved) / float64(decided) * 100
	}
	// 来源分布
	rows, err = d.Query(`SELECT source, COUNT(*) FROM intent_reviews`+where+` GROUP BY 1 ORDER BY 2 DESC`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var k string
		var n int
		if err := rows.Scan(&k, &n); err != nil {
			rows.Close()
			return out, err
		}
		out.BySource = append(out.BySource, IntentReviewKeyStat{Key: k, Count: n})
		switch k {
		case IntentSourceManual:
			out.Summary.Manual = n
		case IntentSourceAuto:
			out.Summary.Auto = n
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// 任务 Top 10（按记录数）
	rows, err = d.Query(`SELECT task_id,
       COALESCE(NULLIF(MAX(task_name),''), '#'||task_id::text) AS tname,
       COUNT(*),
       COUNT(*) FILTER (WHERE decision='approve'),
       COUNT(*) FILTER (WHERE decision='reject')
FROM intent_reviews`+where+`
GROUP BY 1 ORDER BY 3 DESC LIMIT 10`, args...)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var s IntentReviewTaskStat
		if err := rows.Scan(&s.TaskID, &s.TaskName, &s.Count, &s.Approved, &s.Rejected); err != nil {
			rows.Close()
			return out, err
		}
		out.ByTask = append(out.ByTask, s)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// 28 天趋势（本期 14 天 + 上期 14 天），补齐空缺日，
	// 口径与筛选条件一致：时间范围条件由调用方通过 From/To 控制，这里只负责分桶。
	daily, err := d.intentReviewDaily(f, 28)
	if err != nil {
		return out, err
	}
	if len(daily) > 14 {
		cut := len(daily) - 14
		out.PrevDaily = daily[:cut]
		out.Daily = daily[cut:]
	} else {
		out.Daily = daily
	}
	return out, nil
}

// intentReviewDaily 返回近 N 天每日计数，补齐空缺日。
// 注意：这里不再叠加 From/To——趋势图固定看「最近 N 天」，否则用户选了一个
// 时间窗后图会变成两三个点，失去趋势意义；其余筛选（任务/结论/来源/搜索）照旧生效。
func (d *DB) intentReviewDaily(f IntentReviewFilter, days int) ([]IntentReviewDailyStat, error) {
	if days <= 0 {
		days = 14
	}
	g := f
	g.From, g.To = nil, nil
	conds, args := intentReviewConditions(g)
	conds = append(conds, fmt.Sprintf(
		"created_at >= (now() AT TIME ZONE 'Asia/Shanghai')::date - interval '%d days'", days-1))
	rows, err := d.Query(`SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai','MM/DD') AS day,
       COUNT(*),
       COUNT(*) FILTER (WHERE decision='approve'),
       COUNT(*) FILTER (WHERE decision='reject'),
       COUNT(*) FILTER (WHERE decision='undecided')
FROM intent_reviews WHERE `+strings.Join(conds, " AND ")+`
GROUP BY 1 ORDER BY 1`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type bucket struct{ n, ap, rj, un int }
	byDay := map[string]bucket{}
	for rows.Next() {
		var day string
		var b bucket
		if err := rows.Scan(&day, &b.n, &b.ap, &b.rj, &b.un); err != nil {
			return nil, err
		}
		byDay[day] = b
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	loc, _ := time.LoadLocation("Asia/Shanghai")
	now := time.Now().In(loc)
	out := make([]IntentReviewDailyStat, 0, days)
	for i := days - 1; i >= 0; i-- {
		day := now.AddDate(0, 0, -i).Format("01/02")
		b := byDay[day]
		out = append(out, IntentReviewDailyStat{Day: day, Count: b.n, Approved: b.ap,
			Rejected: b.rj, Undecided: b.un})
	}
	return out, nil
}

// PendingIntentReview 是「全局待审批意图」的一行（跨任务）。
type PendingIntentReview struct {
	IntentID    int64  `json:"intent_id"`
	TaskID      int64  `json:"task_id"`
	TaskName    string `json:"task_name"`
	Summary     string `json:"summary"`
	Priority    int    `json:"priority"`
	PendingExec string `json:"pending_executor"`
	ReviewNote  string `json:"review_note"`
	// Replaces 是「这条意图替代的旧意图 id」（planner 修订/去重时写入），
	// 任务页用「替代 #N」徽标提示；全局列表也要一致，否则用户以为少了信息。
	Replaces       int64     `json:"replaces"`
	ContentVersion int       `json:"content_version"`
	CreatedAt      time.Time `json:"created_at"`
}

// PendingIntentReviews 列出所有「已开启意图审核」任务里的待审意图。
//
// 为什么单独做一个跨任务查询：审批是运营动作，人关心的是「现在有什么等我批」，
// 而不是「先选任务再进去看」。任务维度的列表（/tasks/{id}/review/proposed）保留给任务页。
// 过滤条件与审核域共用 ProposedPendingFilter（state/executor/review_status 三条件），
// 避免两处口径分叉。
func (d *DB) PendingIntentReviews(limit int) ([]PendingIntentReview, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := d.Query(`SELECT n.id, t.id, COALESCE(t.description, ''),
       COALESCE(n.payload->>'summary', ''), n.priority,
       COALESCE(n.payload->>'pending_executor', ''), COALESCE(n.payload->>'review_note', ''),
       -- replaces 可能是旧数据里的非数字（如 "#123"），先做正则保护再转 bigint，
       CASE WHEN (n.payload->>'replaces') ~ '^[0-9]+$' THEN (n.payload->>'replaces')::bigint ELSE 0 END,
       n.content_version, n.created_at
FROM exploration_nodes n
JOIN tasks t ON t.exploration_id = n.exploration_id
WHERE `+proposedPendingCols("n")+`
  AND t.review_enabled
  AND t.deleted_at IS NULL
ORDER BY n.priority DESC, n.id ASC
LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PendingIntentReview{}
	for rows.Next() {
		var r PendingIntentReview
		if err := rows.Scan(&r.IntentID, &r.TaskID, &r.TaskName, &r.Summary, &r.Priority,
			&r.PendingExec, &r.ReviewNote, &r.Replaces, &r.ContentVersion, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
