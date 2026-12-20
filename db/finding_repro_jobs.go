// finding_repro_jobs.go：漏洞桌面复现作业（外挂 repro-platform）的生命周期管理。
// 与 finding_report_jobs 的区别：复现执行在外部 repro-platform（Cua 桌面沙箱），
// 本表只记录 run_id 与回传结果，靠 HMAC 回调 + 轮询兜底收敛状态。
package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// FindingReproJob 是一次桌面复现作业。Status 镜像 repro-platform 网关 run 状态。
type FindingReproJob struct {
	ID                 int64           `json:"id"`
	FindingID          int64           `json:"finding_id,string"`
	RunID              string          `json:"run_id"`
	EventID            string          `json:"event_id"`
	Status             string          `json:"status"`
	Verdict            string          `json:"verdict"`
	Confidence         *float64        `json:"confidence"`
	Summary            string          `json:"summary"`
	Result             json.RawMessage `json:"result,omitempty"`
	RecordingFile      string          `json:"recording_file"`
	RecordingSHA256    string          `json:"recording_sha256"`
	RecordingBytes     int64           `json:"recording_bytes"`
	RecordingDurationS *float64        `json:"recording_duration_s"`
	Error              string          `json:"error"`
	// 复现 Agent（reproducer）化之后的作业字段（2026-12-19）。
	Trigger        string          `json:"trigger"`                    // 触发来源：manual / auto:<source> …
	ConversationID *int64          `json:"conversation_id,omitempty"`  // reproducer 会话 id
	Mode           string          `json:"mode"`                      // 实际启动的复现模式：generic / real / replica
	Options        json.RawMessage `json:"options,omitempty"`          // 触发方传入的请求参数（mode/target_url/goal/template/session_setup…）
	AgentVerdict   string          `json:"agent_verdict"`              // reproducer 记录的结论
	AgentSummary   string          `json:"agent_summary"`
	AgentNotes     string          `json:"agent_notes"`
	CreatedAt      time.Time       `json:"created_at"`
	StartedAt      *time.Time      `json:"started_at"`
	FinishedAt     *time.Time      `json:"finished_at"`
	CallbackAt     *time.Time      `json:"callback_at"`
}

const reproJobCols = `id, finding_id, run_id, event_id, status, verdict, confidence, summary,
	result, recording_file, recording_sha256, recording_bytes, recording_duration_s, error,
	trigger_source, conversation_id, mode, options, agent_verdict, agent_summary, agent_notes,
	created_at, started_at, finished_at, callback_at`

func scanReproJob(row interface{ Scan(...any) error }) (*FindingReproJob, error) {
	j := &FindingReproJob{}
	var result sql.NullString
	var conf sql.NullFloat64
	var dur sql.NullFloat64
	var started, finished, callback sql.NullTime
	var convID sql.NullInt64
	var opts sql.NullString
	err := row.Scan(&j.ID, &j.FindingID, &j.RunID, &j.EventID, &j.Status, &j.Verdict, &conf, &j.Summary,
		&result, &j.RecordingFile, &j.RecordingSHA256, &j.RecordingBytes, &dur, &j.Error,
		&j.Trigger, &convID, &j.Mode, &opts, &j.AgentVerdict, &j.AgentSummary, &j.AgentNotes,
		&j.CreatedAt, &started, &finished, &callback)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if result.Valid {
		j.Result = json.RawMessage(result.String)
	}
	if conf.Valid {
		j.Confidence = &conf.Float64
	}
	if dur.Valid {
		j.RecordingDurationS = &dur.Float64
	}
	if convID.Valid {
		j.ConversationID = &convID.Int64
	}
	if opts.Valid {
		j.Options = json.RawMessage(opts.String)
	}
	if started.Valid {
		j.StartedAt = &started.Time
	}
	if finished.Valid {
		j.FinishedAt = &finished.Time
	}
	if callback.Valid {
		j.CallbackAt = &callback.Time
	}
	return j, nil
}

// CreateFindingReproJob 为漏洞建一条复现作业；同漏洞已有活跃作业时幂等返回既有行。
func (d *DB) CreateFindingReproJob(ctx context.Context, findingID int64, eventID string) (*FindingReproJob, bool, error) {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback()
	var existingID int64
	err = tx.QueryRowContext(ctx, `SELECT id FROM finding_repro_jobs
		WHERE finding_id=$1 AND status IN ('queued','running') ORDER BY id DESC LIMIT 1`, findingID).Scan(&existingID)
	if err == nil {
		if err := tx.Commit(); err != nil {
			return nil, false, err
		}
		j, err := d.GetFindingReproJob(ctx, existingID)
		return j, false, err
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, false, err
	}
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO finding_repro_jobs(finding_id, event_id, status)
		VALUES($1,$2,'queued') RETURNING id`, findingID, eventID).Scan(&id)
	if err != nil {
		return nil, false, err
	}
	if err := tx.Commit(); err != nil {
		return nil, false, err
	}
	j, err := d.GetFindingReproJob(ctx, id)
	return j, true, err
}

// SetReproJobRun 回填网关 run_id 并把状态推进到 running。
func (d *DB) SetReproJobRun(ctx context.Context, jobID int64, runID string) error {
	_, err := d.ExecContext(ctx, `UPDATE finding_repro_jobs
		SET run_id=$2, status='running', started_at=COALESCE(started_at, now()) WHERE id=$1`, jobID, runID)
	return err
}

// MarkReproJobError 记录发起/执行错误并置终态。
func (d *DB) MarkReproJobError(ctx context.Context, jobID int64, msg string) error {
	_, err := d.ExecContext(ctx, `UPDATE finding_repro_jobs
		SET status='error', error=$2, finished_at=now() WHERE id=$1 AND status IN ('queued','running')`, jobID, msg)
	return err
}

// FinishReproJob 幂等收敛终态：回调与轮询先到先得，终态后重复调用只刷新 callback_at。
func (d *DB) FinishReproJob(ctx context.Context, runID, status, verdict, summary string, confidence *float64,
	result json.RawMessage, recFile, recSHA string, recBytes int64, recDur *float64) (*FindingReproJob, error) {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var id int64
	var curStatus string
	err = tx.QueryRowContext(ctx, `SELECT id, status FROM finding_repro_jobs WHERE run_id=$1 FOR UPDATE`, runID).Scan(&id, &curStatus)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	terminal := curStatus != "queued" && curStatus != "running"
	if terminal {
		if _, err := tx.ExecContext(ctx, `UPDATE finding_repro_jobs SET callback_at=now() WHERE id=$1`, id); err != nil {
			return nil, err
		}
	} else {
		var resultArg any
		if len(result) > 0 {
			resultArg = string(result)
		}
		_, err = tx.ExecContext(ctx, `UPDATE finding_repro_jobs SET
			status=$2, verdict=$3, summary=$4, confidence=$5, result=$6,
			recording_file=$7, recording_sha256=$8, recording_bytes=$9, recording_duration_s=$10,
			finished_at=now(), callback_at=now() WHERE id=$1`,
			id, status, verdict, summary, confidence, resultArg, recFile, recSHA, recBytes, recDur)
		if err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return d.GetFindingReproJob(ctx, id)
}

func (d *DB) GetFindingReproJob(ctx context.Context, jobID int64) (*FindingReproJob, error) {
	return scanReproJob(d.QueryRowContext(ctx, `SELECT `+reproJobCols+` FROM finding_repro_jobs WHERE id=$1`, jobID))
}

func (d *DB) GetReproJobByRunID(ctx context.Context, runID string) (*FindingReproJob, error) {
	return scanReproJob(d.QueryRowContext(ctx, `SELECT `+reproJobCols+` FROM finding_repro_jobs WHERE run_id=$1`, runID))
}

// GetLatestFindingReproJob 返回某漏洞最近一条复现作业（前端面板用）。
func (d *DB) GetLatestFindingReproJob(ctx context.Context, findingID int64) (*FindingReproJob, error) {
	return scanReproJob(d.QueryRowContext(ctx, `SELECT `+reproJobCols+` FROM finding_repro_jobs WHERE finding_id=$1 ORDER BY id DESC LIMIT 1`, findingID))
}

func (d *DB) ListFindingReproJobs(ctx context.Context, findingID int64) ([]*FindingReproJob, error) {
	rows, err := d.QueryContext(ctx, `SELECT `+reproJobCols+` FROM finding_repro_jobs WHERE finding_id=$1 ORDER BY id DESC LIMIT 50`, findingID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*FindingReproJob{}
	for rows.Next() {
		j, err := scanReproJob(rows)
		if err != nil {
			return nil, err
		}
		if j != nil {
			out = append(out, j)
		}
	}
	return out, rows.Err()
}

// ListActiveReproJobs 列出需要轮询兜底的活跃作业。
func (d *DB) ListActiveReproJobs(ctx context.Context) ([]*FindingReproJob, error) {
	rows, err := d.QueryContext(ctx, `SELECT `+reproJobCols+` FROM finding_repro_jobs WHERE status IN ('queued','running') AND run_id<>'' ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*FindingReproJob{}
	for rows.Next() {
		j, err := scanReproJob(rows)
		if err != nil {
			return nil, err
		}
		if j != nil {
			out = append(out, j)
		}
	}
	return out, rows.Err()
}
