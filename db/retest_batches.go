package db

// 复测批次：把「批量复测」做成一个可命名、可暂停、可汇总的对象。
//
// 为什么不复用 tasks 表：tasks 是探索任务表，engine 会遍历它起 planner/worker
// 并 report_finding。复测批次只是「排队 + 限流 + 汇总」，塞进 tasks 会让 planner
// 把批次当成新目标开始探索，反而产出新漏洞 —— 与复测的语义完全相反。
//
// 关键取舍：一个批次 → 成员仍是**每条一个独立复测会话**（证据链必须独立，
// 一个会话里跑几十个漏洞会互相污染结论）；批次只负责并发闸门与汇总。

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

type RetestBatch struct {
	ID             int64      `json:"id"`
	Name           string     `json:"name"`
	TaskID         *int64     `json:"task_id,omitempty"`
	TaskName       string     `json:"task_name"`
	Notes          string     `json:"notes"`
	Status         string     `json:"status"`
	MaxConcurrency int        `json:"max_concurrency"`
	Total          int        `json:"total"`
	CreatedAt      time.Time  `json:"created_at"`
	FinishedAt     *time.Time `json:"finished_at"`

	// 运行态汇总（列表与详情都带，省一次聚合请求）
	Queued       int `json:"queued"`
	Running      int `json:"running"`
	Done         int `json:"done"`
	Failed       int `json:"failed"`
	Cancelled    int `json:"cancelled"`
	Fixed        int `json:"fixed"`
	Reproduced   int `json:"reproduced"`
	Inconclusive int `json:"inconclusive"`
}

const retestBatchCols = `id, name, task_id, task_name, notes, status, max_concurrency, total, created_at, finished_at`

func scanRetestBatch(sc interface{ Scan(...any) error }) (*RetestBatch, error) {
	var b RetestBatch
	var taskID sql.NullInt64
	var fin sql.NullTime
	if err := sc.Scan(&b.ID, &b.Name, &taskID, &b.TaskName, &b.Notes, &b.Status, &b.MaxConcurrency, &b.Total, &b.CreatedAt, &fin); err != nil {
		return nil, err
	}
	if taskID.Valid {
		v := taskID.Int64
		b.TaskID = &v
	}
	if fin.Valid {
		t := fin.Time
		b.FinishedAt = &t
	}
	return &b, nil
}

// CreateRetestBatch 创建一个批次并写入成员。
// 入参 findingIDs 必须属于同一个任务（由调用方已校验）；这里再兜一层：
// 若发现跨任务，直接报错而不是悄悄拆开 —— 批次的「修复率」必须是单一口径。
func (d *DB) CreateRetestBatch(ctx context.Context, name string, taskID int64, notes string, findingIDs []int64, maxConcurrency int) (*RetestBatch, error) {
	if len(findingIDs) == 0 {
		return nil, fmt.Errorf("批次成员不能为空")
	}
	if maxConcurrency <= 0 || maxConcurrency > 10 {
		maxConcurrency = 3
	}
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// 校验所有漏洞同属一个任务，并取任务名快照（任务后续改名/删除也不影响历史展示）
	var taskName string
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(description,'') FROM tasks WHERE id=$1`, taskID).Scan(&taskName); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("任务不存在")
		}
		return nil, err
	}
	var mismatched int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM findings WHERE id = ANY($1) AND (task_id IS DISTINCT FROM $2)`,
		findingIDs, taskID).Scan(&mismatched); err != nil {
		return nil, err
	}
	if mismatched > 0 {
		return nil, fmt.Errorf("选中的漏洞里有 %d 个不属于该任务，请按任务分批发起", mismatched)
	}

	name = strings.TrimSpace(name)
	if name == "" {
		name = fmt.Sprintf("复测 · %s · %s", taskName, time.Now().Format("01-02 15:04"))
	}
	if rs := []rune(name); len(rs) > 120 {
		name = string(rs[:120])
	}

	var b *RetestBatch
	row := tx.QueryRowContext(ctx, `INSERT INTO retest_batches(name, task_id, task_name, notes, status, max_concurrency, total)
VALUES ($1,$2,$3,$4,'running',$5,$6) RETURNING `+retestBatchCols,
		name, taskID, taskName, strings.TrimSpace(notes), maxConcurrency, len(findingIDs))
	b, err = scanRetestBatch(row)
	if err != nil {
		return nil, err
	}

	if _, err := tx.ExecContext(ctx, `INSERT INTO retest_batch_members(batch_id, finding_id)
SELECT $1, id FROM unnest($2::bigint[]) AS id ON CONFLICT DO NOTHING`, b.ID, findingIDs); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return b, nil
}

// ListRetestBatches 列出批次（带运行态汇总），可按任务过滤。
func (d *DB) ListRetestBatches(taskID int64, limit int) ([]*RetestBatch, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	q := `SELECT ` + retestBatchCols + ` FROM retest_batches`
	var args []any
	if taskID > 0 {
		q += ` WHERE task_id=$1`
		args = append(args, taskID)
	}
	q += fmt.Sprintf(` ORDER BY created_at DESC LIMIT %d`, limit)
	rows, err := d.Query(q, args...)
	if err != nil {
		return nil, err
	}
	out := []*RetestBatch{}
	for rows.Next() {
		b, err := scanRetestBatch(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, b)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, b := range out {
		if err := d.fillRetestBatchCounts(b); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// fillRetestBatchCounts 汇总一个批次的成员状态与结论分布。
func (d *DB) fillRetestBatchCounts(b *RetestBatch) error {
	return d.QueryRow(`SELECT
    count(*) FILTER (WHERE m.state='queued'),
    count(*) FILTER (WHERE m.state='running'),
    count(*) FILTER (WHERE m.state='done'),
    count(*) FILTER (WHERE m.state='failed'),
    count(*) FILTER (WHERE m.state='cancelled'),
    count(*) FILTER (WHERE r.verdict='fixed'),
    count(*) FILTER (WHERE r.verdict='reproduced'),
    count(*) FILTER (WHERE r.verdict='inconclusive')
FROM retest_batch_members m
LEFT JOIN finding_retests r ON r.id = m.retest_id
WHERE m.batch_id=$1`, b.ID).Scan(&b.Queued, &b.Running, &b.Done, &b.Failed, &b.Cancelled,
		&b.Fixed, &b.Reproduced, &b.Inconclusive)
}

// GetRetestBatch 取单个批次（含汇总）。
func (d *DB) GetRetestBatch(id int64) (*RetestBatch, error) {
	b, err := scanRetestBatch(d.QueryRow(`SELECT `+retestBatchCols+` FROM retest_batches WHERE id=$1`, id))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	if err := d.fillRetestBatchCounts(b); err != nil {
		return nil, err
	}
	return b, nil
}

type RetestBatchMember struct {
	FindingID  int64      `json:"finding_id"`
	Name       string     `json:"name"`
	Severity   string     `json:"severity"`
	State      string     `json:"state"`
	Verdict    string     `json:"verdict"`
	Summary    string     `json:"summary"`
	Error      string     `json:"error"`
	RetestID   *int64     `json:"retest_id,omitempty"`
	StartedAt  *time.Time `json:"started_at,omitempty"`
	FinishedAt *time.Time `json:"finished_at,omitempty"`
}

// ListRetestBatchMembers 列出批次成员（带漏洞标题与最新结论）。
func (d *DB) ListRetestBatchMembers(batchID int64) ([]RetestBatchMember, error) {
	rows, err := d.Query(`SELECT m.finding_id,
       COALESCE(NULLIF(f.name,''), NULLIF(f.vulnclass,''), '未分类'),
       f.severity, m.state,
       COALESCE(r.verdict,''), COALESCE(r.summary,''), m.error, m.retest_id, m.started_at, m.finished_at
FROM retest_batch_members m
JOIN findings f ON f.id = m.finding_id
LEFT JOIN finding_retests r ON r.id = m.retest_id
WHERE m.batch_id=$1
ORDER BY CASE m.state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END,
         CASE f.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END DESC,
         m.finding_id`, batchID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RetestBatchMember{}
	for rows.Next() {
		var m RetestBatchMember
		var rid sql.NullInt64
		var st, fin sql.NullTime
		if err := rows.Scan(&m.FindingID, &m.Name, &m.Severity, &m.State, &m.Verdict, &m.Summary, &m.Error, &rid, &st, &fin); err != nil {
			return nil, err
		}
		if rid.Valid {
			v := rid.Int64
			m.RetestID = &v
		}
		if st.Valid {
			t := st.Time
			m.StartedAt = &t
		}
		if fin.Valid {
			t := fin.Time
			m.FinishedAt = &t
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// SetRetestBatchStatus 暂停/恢复/取消。
// 取消时把未跑的成员直接置 cancelled，并标记批次结束（正在跑的会话不强行中断，
// 它们跑完仍会写结论 —— 硬杀 agent 会留下半截证据链）。
func (d *DB) SetRetestBatchStatus(ctx context.Context, id int64, status string) (*RetestBatch, error) {
	switch status {
	case "paused", "running", "cancelled":
	default:
		return nil, fmt.Errorf("不支持的批次状态：%s", status)
	}
	if _, err := d.ExecContext(ctx, `UPDATE retest_batches SET status=$2 WHERE id=$1 AND status IN ('pending','running','paused')`, id, status); err != nil {
		return nil, err
	}
	if status == "cancelled" {
		if _, err := d.ExecContext(ctx, `UPDATE retest_batch_members SET state='cancelled', finished_at=now()
WHERE batch_id=$1 AND state IN ('queued','failed')`, id); err != nil {
			return nil, err
		}
		if _, err := d.ExecContext(ctx, `UPDATE retest_batches SET finished_at=now() WHERE id=$1`, id); err != nil {
			return nil, err
		}
	}
	return d.GetRetestBatch(id)
}

// RetestBatchSlot 是「该跑哪条成员」的调度结果。
type RetestBatchSlot struct {
	MemberID  int64
	BatchID   int64
	FindingID int64
	MaxConc   int
}

// ClaimRetestBatchSlots 为运行中的批次挑选可启动的成员。
//
// 做法：先按批次统计 running 数，再补到 max_concurrency；挑成员时跳过已经在复测中
// 的（另一个批次或单条发起的），避免同一漏洞被两个会话同时验证。
// 用 FOR UPDATE SKIP LOCKED 保证多个 tick（或多实例）不会抢到同一条成员。
func (d *DB) ClaimRetestBatchSlots(ctx context.Context, limitPerTick int) ([]RetestBatchSlot, error) {
	if limitPerTick <= 0 {
		limitPerTick = 20
	}
	rows, err := d.QueryContext(ctx, `
WITH running_batches AS (
    SELECT b.id, b.max_concurrency,
           (SELECT count(*) FROM retest_batch_members m WHERE m.batch_id=b.id AND m.state='running') AS active
    FROM retest_batches b
    WHERE b.status='running'
),
candidates AS (
    SELECT m.id AS member_id, m.batch_id, m.finding_id, rb.max_concurrency, rb.active,
           row_number() OVER (PARTITION BY m.batch_id ORDER BY m.id) AS seq
    FROM retest_batch_members m
    JOIN running_batches rb ON rb.id = m.batch_id
    WHERE m.state='queued'
      AND NOT EXISTS (
          SELECT 1 FROM finding_retests r
          WHERE r.finding_id = m.finding_id AND r.status IN ('pending','running')
      )
)
SELECT member_id, batch_id, finding_id, max_concurrency, active
FROM candidates
WHERE seq <= (max_concurrency - active)
ORDER BY batch_id, seq
LIMIT $1`, limitPerTick)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RetestBatchSlot{}
	for rows.Next() {
		var memberID int64
		var s RetestBatchSlot
		var active int
		if err := rows.Scan(&memberID, &s.BatchID, &s.FindingID, &s.MaxConc, &active); err != nil {
			return nil, err
		}
		s.MemberID = memberID
		out = append(out, s)
	}
	return out, rows.Err()
}

// MarkRetestBatchMember 更新成员状态（调度启动 / 完成 / 失败 / 绑定 retest id）。
func (d *DB) MarkRetestBatchMember(ctx context.Context, memberID int64, state string, retestID *int64, errMsg string) error {
	_, err := d.ExecContext(ctx, `UPDATE retest_batch_members SET
    state=$2,
    retest_id=COALESCE($3, retest_id),
    error=$4,
    started_at=CASE WHEN $2='running' AND started_at IS NULL THEN now() ELSE started_at END,
    finished_at=CASE WHEN $2 IN ('done','failed','cancelled') THEN now() ELSE finished_at END
WHERE id=$1`, memberID, state, retestID, errMsg)
	return err
}

// RequeueRetestBatchMember 把失败成员重新排队（批次详情里的「重跑失败项」）。
func (d *DB) RequeueRetestBatchMember(ctx context.Context, batchID, findingID int64) error {
	_, err := d.ExecContext(ctx, `UPDATE retest_batch_members SET state='queued', error='', retest_id=NULL,
    started_at=NULL, finished_at=NULL
WHERE batch_id=$1 AND finding_id=$2 AND state IN ('failed','cancelled')`, batchID, findingID)
	return err
}

// SyncRetestBatchProgress 把成员状态与 finding_retests 的真实状态对齐，并收尾批次。
//
// 这是批次汇总的唯一真相来源：每 tick 扫一遍「成员还在 running 但 retest 已结束」的行，
// 按 retest 的 status/verdict 决定成员进入 done 还是 failed，全部跑完则批次自动变 done。
func (d *DB) SyncRetestBatchProgress(ctx context.Context) error {
	if _, err := d.ExecContext(ctx, `
UPDATE retest_batch_members m SET
    state = CASE WHEN r.status='completed' THEN 'done' ELSE 'failed' END,
    error = CASE WHEN r.status='completed' THEN '' ELSE COALESCE(NULLIF(r.error,''), '复测未完成') END,
    finished_at = now()
FROM finding_retests r
WHERE m.retest_id = r.id
  AND m.state IN ('queued','running')
  AND r.status IN ('completed','failed','stopped')`); err != nil {
		return err
	}
	// 批次收尾：没有 queued/running 成员且不是已暂停/已取消 → done
	_, err := d.ExecContext(ctx, `
UPDATE retest_batches b SET status='done', finished_at=now()
WHERE b.status IN ('pending','running')
  AND NOT EXISTS (SELECT 1 FROM retest_batch_members m WHERE m.batch_id=b.id AND m.state IN ('queued','running'))`)
	return err
}
