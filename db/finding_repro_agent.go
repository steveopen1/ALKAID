// finding_repro_agent.go：漏洞复现 Agent（reproducer）的作业—对话桥、迁移与结论回写。
//
// 复现不再由 HTTP handler 直接组事件发网关，而是与「报告撰写」(reporter)、「漏洞复测」(retester)
// 同款：每条复现需求建一个 reproducer 独立会话（agent_key=reproducer），由 Agent 调工具
// 启动/等待/记录；finding_repro_jobs 行作为作业记录，并带触发来源（trigger_source），
// 供现在的手动触发与未来的自动触发器（finding 入库/确认、定时、外部 webhook 等）共用同一入口。
package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// FindingReproAgentKey is the custom agent that drives one desktop reproduction.
const FindingReproAgentKey = "reproducer"

// migrateFindingReproAgent 给 finding_repro_jobs 补上 Agent 化所需的列（幂等）。
func migrateFindingReproAgent(ctx context.Context, conn *sql.Conn) error {
	for _, q := range []string{
		`ALTER TABLE finding_repro_jobs ADD COLUMN IF NOT EXISTS trigger_source TEXT NOT NULL DEFAULT 'manual'`,
		`ALTER TABLE finding_repro_jobs ADD COLUMN IF NOT EXISTS conversation_id BIGINT`,
		`ALTER TABLE finding_repro_jobs ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE finding_repro_jobs ADD COLUMN IF NOT EXISTS options JSONB`,
		`ALTER TABLE finding_repro_jobs ADD COLUMN IF NOT EXISTS agent_verdict TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE finding_repro_jobs ADD COLUMN IF NOT EXISTS agent_summary TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE finding_repro_jobs ADD COLUMN IF NOT EXISTS agent_notes TEXT NOT NULL DEFAULT ''`,
		`CREATE INDEX IF NOT EXISTS idx_repro_jobs_conv ON finding_repro_jobs(conversation_id) WHERE conversation_id IS NOT NULL`,
	} {
		if _, err := conn.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("migrate finding_repro_jobs: %w", err)
		}
	}
	return nil
}

// FindingReproInitialMessage 拼出复现作业的初始消息（含触发来源与本次请求参数）。
func FindingReproInitialMessage(findingID int64, trigger string, opts json.RawMessage) string {
	msg := fmt.Sprintf("请复现漏洞 #%d。先调用 get_finding_repro_context 读取本会话关联的漏洞、推导目标、复现上下文与本次请求参数；"+
		"再调用 start_finding_repro_run 启动一次隔离桌面复现，用 get_finding_repro_run_status 等待终态，最后调用 record_finding_repro_result 保存结论。", findingID)
	if t := strings.TrimSpace(trigger); t != "" && t != "manual" {
		msg += "\n\n本次触发来源：" + t
	}
	if s := strings.TrimSpace(string(opts)); s != "" && s != "null" && s != "{}" {
		msg += "\n\n本次请求参数（优先照用；未给出的字段按默认处理）：\n" + s
	}
	return msg
}

// CreateFindingReproConversation 原子地为漏洞创建一条复现作业 + reproducer 会话。
// 同一漏洞已有活跃作业（queued/running）时幂等返回既有作业（不新建会话）。
// 返回的 conv 非空（created=true）才需要启动会话。
func (d *DB) CreateFindingReproConversation(ctx context.Context, findingID int64, trigger string, opts json.RawMessage) (*FindingReproJob, *Conversation, bool, error) {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, false, err
	}
	defer tx.Rollback()
	var title string
	if err := tx.QueryRowContext(ctx,
		`SELECT COALESCE(NULLIF(name,''), NULLIF(vulnclass,''), '未分类') FROM findings WHERE id=$1 FOR UPDATE`,
		findingID).Scan(&title); err != nil {
		return nil, nil, false, err
	}
	if j, err := scanReproJob(tx.QueryRowContext(ctx, `SELECT `+reproJobCols+` FROM finding_repro_jobs
		WHERE finding_id=$1 AND status IN ('queued','running') ORDER BY id DESC LIMIT 1`, findingID)); err != nil {
		return nil, nil, false, err
	} else if j != nil {
		if err := tx.Commit(); err != nil {
			return nil, nil, false, err
		}
		return j, nil, false, nil
	}
	if trigger = strings.TrimSpace(trigger); trigger == "" {
		trigger = "manual"
	}
	if runes := []rune(title); len(runes) > 100 {
		title = string(runes[:100])
	}
	c, err := scanConv(tx.QueryRowContext(ctx, `INSERT INTO conversations(agent_key,title) VALUES ($1,$2) RETURNING `+convCols,
		FindingReproAgentKey, fmt.Sprintf("复现 #%d · %s", findingID, title)))
	if err != nil {
		return nil, nil, false, err
	}
	var optsArg any
	if len(opts) > 0 {
		optsArg = string(opts)
	}
	var id int64
	if err := tx.QueryRowContext(ctx, `INSERT INTO finding_repro_jobs(finding_id, status, trigger_source, conversation_id, options)
		VALUES ($1,'queued',$2,$3,$4) RETURNING id`, findingID, trigger, c.ID, optsArg).Scan(&id); err != nil {
		return nil, nil, false, err
	}
	msg := FindingReproInitialMessage(findingID, trigger, opts)
	if _, err := tx.ExecContext(ctx, `INSERT INTO conversation_activities(conversation_id,worker,kind,summary,detail) VALUES ($1,$2,'user',$3,$4)`,
		c.ID, FindingReproAgentKey, fmt.Sprintf("请复现漏洞 #%d", findingID), msg); err != nil {
		return nil, nil, false, err
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, false, err
	}
	j, err := d.GetFindingReproJob(ctx, id)
	return j, &c, true, err
}

// FindingReproJobForConversation 按会话查当前复现作业（工具用：所有权只认会话，不认参数里的 finding_id）。
func (d *DB) FindingReproJobForConversation(ctx context.Context, conversationID int64) (*FindingReproJob, error) {
	return scanReproJob(d.QueryRowContext(ctx, `SELECT `+reproJobCols+` FROM finding_repro_jobs
		WHERE conversation_id=$1 ORDER BY id DESC LIMIT 1`, conversationID))
}

// SetFindingReproJobRunByConversation 回填网关 run_id 并把作业推进到 running。
// 一个会话/作业只允许启动一次 run：重复调用会被 WHERE 条件拒绝。
func (d *DB) SetFindingReproJobRunByConversation(ctx context.Context, conversationID int64, runID, eventID, mode string) error {
	if strings.TrimSpace(runID) == "" {
		return errors.New("run_id 不能为空")
	}
	res, err := d.ExecContext(ctx, `UPDATE finding_repro_jobs
		SET run_id=$2, event_id=$3, mode=$4, status='running', started_at=COALESCE(started_at, now())
		WHERE conversation_id=$1 AND run_id='' AND status='queued'`, conversationID, runID, eventID, mode)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return errors.New("本次复现会话已启动过 run（或作业不在 queued 状态），不能重复启动")
	}
	return nil
}

// RecordFindingReproAgentResult 保存 reproducer 对本次作业的结论。
// 幂等：相同内容重复提交允许；改判/二次结论被拒绝。
func (d *DB) RecordFindingReproAgentResult(ctx context.Context, conversationID int64, verdict, summary, notes string) error {
	switch verdict {
	case "reproduced", "not_reproduced", "inconclusive", "error":
	default:
		return errors.New("verdict 必须为 reproduced / not_reproduced / inconclusive / error")
	}
	summary, notes = strings.TrimSpace(summary), strings.TrimSpace(notes)
	if summary == "" {
		return errors.New("summary 不能为空")
	}
	if len(summary) > 16000 || len(notes) > 128000 {
		return errors.New("结论过长（summary ≤ 16KB，notes ≤ 128KB）")
	}
	res, err := d.ExecContext(ctx, `UPDATE finding_repro_jobs
		SET agent_verdict=$2, agent_summary=$3, agent_notes=$4
		WHERE conversation_id=$1 AND (agent_verdict='' OR (agent_verdict=$2 AND agent_summary=$3 AND agent_notes=$4))`,
		conversationID, verdict, summary, notes)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return errors.New("未找到可记录结论的复现作业（本会话无作业，或结论已保存且内容不同）")
	}
	return nil
}
