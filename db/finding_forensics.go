// finding_forensics.go：漏洞「攻击现场还原」的持久化。
//
// 与复测（finding_retests）同构：一个漏洞同时只跑一份还原，结果缓存复用。
// 区别是复测验证"现在是否仍可复现"，还原回答"当初是怎么被发现/利用的"。
package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

const FindingForensicsAgentKey = "forensics"

var ErrForensicsNotRunning = errors.New("本次还原已结束或尚未开始，请从漏洞详情发起新的还原")

// FindingForensics 是一次攻击现场还原记录。Report 是最终 Markdown 复盘，
// 只在详情接口返回（列表只给状态与摘要）。
type FindingForensics struct {
	ID             int64           `json:"id"`
	FindingID      int64           `json:"finding_id"`
	ConversationID *int64          `json:"conversation_id"`
	Status         string          `json:"status"`
	Summary        string          `json:"summary"`
	Report         string          `json:"report,omitempty"`
	Error          string          `json:"error"`
	Snapshot       json.RawMessage `json:"snapshot,omitempty"`
	CreatedAt      time.Time       `json:"created_at"`
	StartedAt      *time.Time      `json:"started_at"`
	FinishedAt     *time.Time      `json:"finished_at"`
}

const forensicsCols = `id, finding_id, conversation_id, status, summary, report, error, created_at, started_at, finished_at`

func scanForensics(row interface{ Scan(...any) error }) (*FindingForensics, error) {
	f := &FindingForensics{}
	err := row.Scan(&f.ID, &f.FindingID, &f.ConversationID, &f.Status, &f.Summary, &f.Report, &f.Error,
		&f.CreatedAt, &f.StartedAt, &f.FinishedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return f, err
}

// LatestFindingForensics 返回该漏洞最近一次还原（含报告正文）。
func (d *DB) LatestFindingForensics(findingID int64) (*FindingForensics, error) {
	return scanForensics(d.QueryRow(`SELECT `+forensicsCols+` FROM finding_forensics WHERE finding_id=$1 ORDER BY id DESC LIMIT 1`, findingID))
}

// FindingForensicsForConversation 供 agent 工具按会话反查（工具参数不可越权指定别的漏洞）。
// 这里必须带上 snapshot：工具要把它交给模型做复盘，否则快照永远是 null。
func (d *DB) FindingForensicsForConversation(convID int64) (*FindingForensics, error) {
	item, err := scanForensics(d.QueryRow(`SELECT `+forensicsCols+` FROM finding_forensics WHERE conversation_id=$1 ORDER BY id DESC LIMIT 1`, convID))
	if err != nil || item == nil {
		return item, err
	}
	if err := d.QueryRow(`SELECT snapshot FROM finding_forensics WHERE id=$1`, item.ID).Scan(&item.Snapshot); err != nil {
		return item, err
	}
	return item, nil
}

// ListActiveFindingForensics 返回进行中的还原，供列表页显示"还原中"。
func (d *DB) ListActiveFindingForensics(ctx context.Context) ([]FindingForensics, error) {
	rows, err := d.QueryContext(ctx, `SELECT `+forensicsCols+` FROM finding_forensics
WHERE status IN ('pending','running') ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []FindingForensics{}
	for rows.Next() {
		f, err := scanForensics(rows)
		if err != nil {
			return nil, err
		}
		if f != nil {
			items = append(items, *f)
		}
	}
	return items, rows.Err()
}

// CreateFindingForensics 创建还原会话并快照现场数据。
//
// 快照里塞的是"还原所需的最小证据集"：
//   - 漏洞本体（含报告与证据）
//   - 关联资产
//   - 该漏洞节点的祖先链路（意图/事实/漏洞）
//   - 祖先链路上每个节点对应 worker 的执行活动（命令、输出摘要）
//
// 这样 agent 不必自己拼图，也不会把整张图拉进上下文。
func (d *DB) CreateFindingForensics(ctx context.Context, findingID int64, notes string) (*FindingForensics, *Conversation, bool, error) {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, false, err
	}
	defer tx.Rollback()

	var title string
	var snapshot []byte
	err = tx.QueryRowContext(ctx, `SELECT COALESCE(NULLIF(f.name,''), NULLIF(f.vulnclass,''), '未分类'),
jsonb_build_object(
  'finding', jsonb_build_object(
     'id', f.id, 'name', COALESCE(NULLIF(f.name,''), f.vulnclass), 'vulnclass', f.vulnclass,
     'severity', f.severity, 'status', f.status, 'summary', f.summary,
     'evidence', left(COALESCE(f.evidence,''), 1500),
     'report', left(COALESCE(f.report,''), 2500),
     'node_id', f.node_id, 'task_id', f.task_id, 'worker', f.worker, 'created_at', f.created_at),
  'assets', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'type', a.type, 'domain', a.domain, 'ip', a.ip, 'port', a.port,
      'url', a.url, 'app_name', a.app_name, 'service_name', a.service_name,
      'page_title', a.page_title, 'technologies', a.technologies))
    FROM assets a WHERE f.asset_ids @> to_jsonb(ARRAY[a.id])), '[]'::jsonb),
  'lineage_nodes', COALESCE((
    WITH RECURSIVE anc(id) AS (
      SELECT f.node_id WHERE f.node_id IS NOT NULL
      UNION
      SELECT e.src_id FROM exploration_edges e JOIN anc ON e.dst_id = anc.id
      WHERE e.exploration_id = (SELECT exploration_id FROM tasks WHERE id=f.task_id)
    )
    SELECT jsonb_agg(jsonb_build_object(
        'id', n.id, 'type', n.kind, 'state', n.state, 'priority', n.priority,
        'origin', n.origin, 'ts', n.created_at,
        'summary', left(COALESCE(n.payload->>'summary', n.payload->>'text', n.payload->>'reason', ''), 200))
      ORDER BY n.id)
    FROM (
      SELECT * FROM exploration_nodes
      WHERE exploration_id = (SELECT exploration_id FROM tasks WHERE id=f.task_id)
        AND id IN (SELECT id FROM anc)
      ORDER BY id DESC
      LIMIT 40
    ) n
  ), '[]'::jsonb),
  'lineage_activities', COALESCE((
    WITH RECURSIVE anc(id) AS (
      SELECT f.node_id WHERE f.node_id IS NOT NULL
      UNION
      SELECT e.src_id FROM exploration_edges e JOIN anc ON e.dst_id = anc.id
      WHERE e.exploration_id = (SELECT exploration_id FROM tasks WHERE id=f.task_id)
    )
    SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id)
    FROM (
      SELECT id, node_id, worker, kind, tool, is_error, left(summary, 120) AS summary, created_at
      FROM activity
      WHERE exploration_id = (SELECT exploration_id FROM tasks WHERE id=f.task_id)
        AND node_id IN (SELECT id FROM anc)
        AND kind IN ('tool_use','result')
      ORDER BY id DESC
      LIMIT 40
    ) a
  ), '[]'::jsonb),
  'constraints', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'text', c.text, 'origin', c.origin))
    FROM task_constraints c JOIN tasks t ON t.exploration_id=c.exploration_id WHERE t.id=f.task_id), '[]'::jsonb)
)
FROM findings f WHERE f.id=$1 FOR UPDATE OF f`, findingID).Scan(&title, &snapshot)
	if err != nil {
		return nil, nil, false, err
	}

	existing, err := scanForensics(tx.QueryRowContext(ctx, `SELECT `+forensicsCols+` FROM finding_forensics
WHERE finding_id=$1 AND status IN ('pending','running')`, findingID))
	if err != nil {
		return nil, nil, false, err
	}
	if existing != nil {
		return existing, nil, false, nil
	}

	if runes := []rune(title); len(runes) > 100 {
		title = string(runes[:100])
	}
	c, err := scanConv(tx.QueryRowContext(ctx, `INSERT INTO conversations(agent_key,title) VALUES ($1,$2) RETURNING `+convCols,
		FindingForensicsAgentKey, fmt.Sprintf("攻击现场还原 #%d · %s", findingID, title)))
	if err != nil {
		return nil, nil, false, err
	}
	f, err := scanForensics(tx.QueryRowContext(ctx, `INSERT INTO finding_forensics(finding_id,conversation_id,snapshot)
VALUES ($1,$2,$3) RETURNING `+forensicsCols, findingID, c.ID, snapshot))
	if err != nil {
		return nil, nil, false, err
	}
	msg := forensicsInitialMessage(f.FindingID, notes)
	if _, err = tx.ExecContext(ctx, `INSERT INTO conversation_activities(conversation_id,worker,kind,summary,detail)
VALUES ($1,$2,'user',$3,$4)`, c.ID, FindingForensicsAgentKey, fmt.Sprintf("请还原漏洞 #%d 的发现过程", findingID), msg); err != nil {
		return nil, nil, false, err
	}
	if err = tx.Commit(); err != nil {
		return nil, nil, false, err
	}
	return f, &c, true, nil
}

func forensicsInitialMessage(findingID int64, notes string) string {
	msg := fmt.Sprintf("请还原漏洞 #%d 的完整攻击现场。先调用 get_finding_forensics_context 读取快照（漏洞、资产、祖先链路、执行活动、约束），再调用 record_finding_forensics_report 保存复盘报告。", findingID)
	if strings.TrimSpace(notes) != "" {
		msg += "\n\n用户补充说明：\n" + strings.TrimSpace(notes)
	}
	return msg
}

// RecordFindingForensicsReport 保存最终复盘并结束本次还原。
func (d *DB) RecordFindingForensicsReport(ctx context.Context, convID int64, summary, report string) error {
	summary = strings.TrimSpace(summary)
	report = strings.TrimSpace(report)
	if report == "" {
		return errors.New("复盘报告不能为空")
	}
	res, err := d.ExecContext(ctx, `UPDATE finding_forensics
SET status='done', summary=$2, report=$3, error='', finished_at=now()
WHERE conversation_id=$1 AND status IN ('pending','running')`, convID, summary, report)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrForensicsNotRunning
	}
	return nil
}

// FinishFindingForensics 在会话结束时收尾（成功但未写报告也算失败）。
func (d *DB) FinishFindingForensics(convID int64, status, reason string) error {
	// status 是会话终态（completed/stopped/failed）；只有 completed 且已写报告才算成功。
	if status != "completed" {
		_, err := d.Exec(`UPDATE finding_forensics
SET status='failed', error=$2, finished_at=now()
WHERE conversation_id=$1 AND status IN ('pending','running')`, convID, reason)
		return err
	}
	// completed 但报告没写入（模型没调用保存工具）：标记失败，让 UI 能提示重试。
	res, err := d.Exec(`UPDATE finding_forensics
SET status='failed', error='未生成复盘报告，请重试', finished_at=now()
WHERE conversation_id=$1 AND status IN ('pending','running')`, convID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return nil
	}
	_, err = d.Exec(`UPDATE finding_forensics SET finished_at=COALESCE(finished_at, now()) WHERE conversation_id=$1 AND status='done'`, convID)
	return err
}

// StartFindingForensics 标记运行中。
func (d *DB) StartFindingForensics(convID int64) error {
	_, err := d.Exec(`UPDATE finding_forensics SET status='running', started_at=now()
WHERE conversation_id=$1 AND status='pending'`, convID)
	return err
}

// RecoverFindingForensics 服务重启后把中断的还原标记失败（避免永远"还原中"）。
func (d *DB) RecoverFindingForensics() (int64, error) {
	res, err := d.Exec(`UPDATE finding_forensics SET status='failed', error='服务重启，还原中断', finished_at=now()
WHERE status IN ('pending','running')`)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// FindingForensicsActivities 读取一次还原会话的执行活动（增量）。
// 前端用它做「实时处理流」：思考、工具调用、输出摘要逐步出现，而不是只有一根进度条。
func (d *DB) FindingForensicsActivities(convID, sinceID int64, limit int) ([]Activity, int64, error) {
	if limit <= 0 {
		limit = 300
	}
	const cols = `id, COALESCE(worker,''), COALESCE(kind,''), COALESCE(tool,''), COALESCE(tool_use_id,''), is_error, COALESCE(summary,''), created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens`
	rows, err := d.Query(`SELECT `+cols+`
FROM conversation_activities WHERE conversation_id=$1 AND id>$2 ORDER BY id LIMIT $3`, convID, sinceID, limit)
	if err != nil {
		return nil, sinceID, err
	}
	defer rows.Close()
	out := []Activity{}
	cursor := sinceID
	for rows.Next() {
		var a Activity
		if err := rows.Scan(&a.ID, &a.Worker, &a.Kind, &a.Tool, &a.ToolUseID, &a.IsError, &a.Summary, &a.CreatedAt,
			&a.InputTokens, &a.OutputTokens, &a.CacheReadTokens, &a.CacheWriteTokens); err != nil {
			return nil, sinceID, err
		}
		if a.ID > cursor {
			cursor = a.ID
		}
		out = append(out, a)
	}
	return out, cursor, rows.Err()
}
