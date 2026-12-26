package db

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
)

type ExecutionNode struct {
	ID             int64      `json:"id"`
	Name           string     `json:"name"`
	Hostname       string     `json:"hostname"`
	OS             string     `json:"os"`
	Arch           string     `json:"arch"`
	Version        string     `json:"version"`
	Labels         []string   `json:"labels"`
	Capabilities   []string   `json:"capabilities"`
	MaxConcurrency int        `json:"max_concurrency"`
	Online         bool       `json:"online"`
	Revoked        bool       `json:"revoked"`
	ActiveJobs     int        `json:"active_jobs"`
	LastSeenAt     *time.Time `json:"last_seen_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
}

type ExecutionJob struct {
	ID              int64           `json:"id"`
	NodeID          int64           `json:"node_id"`
	TaskID          int64           `json:"task_id"`
	IntentID        int64           `json:"intent_id"`
	AgentKey        string          `json:"agent_key"`
	ToolName        string          `json:"tool_name"`
	ToolUseID       string          `json:"tool_use_id"`
	Input           json.RawMessage `json:"input"`
	WorkingDir      string          `json:"working_dir"`
	MaxOutputChars  int             `json:"max_output_chars"`
	Status          string          `json:"status"`
	LeaseID         string          `json:"lease_id,omitempty"`
	LeaseExpiresAt  *time.Time      `json:"lease_expires_at,omitempty"`
	CancelRequested bool            `json:"cancel_requested"`
	Attempts        int             `json:"attempts"`
	ResultOutput    string          `json:"result_output,omitempty"`
	ResultIsError   bool            `json:"result_is_error"`
	Error           string          `json:"error,omitempty"`
	CreatedAt       time.Time       `json:"created_at"`
	StartedAt       *time.Time      `json:"started_at,omitempty"`
	FinishedAt      *time.Time      `json:"finished_at,omitempty"`
}

var ErrExecutionNodeUnavailable = errors.New("execution node unavailable")
var ErrEnrollmentCodeInvalid = errors.New("enrollment code is invalid or expired")

const executionNodeColumns = `n.id, n.name, n.hostname, n.os, n.arch, n.version, n.labels, n.capabilities, n.max_concurrency, n.last_seen_at, n.revoked_at, n.created_at,
(n.revoked_at IS NULL AND n.last_seen_at IS NOT NULL AND n.last_seen_at > now() - interval '20 seconds') AS online,
(SELECT count(*)::int FROM execution_jobs j WHERE j.node_id=n.id AND j.status='running' AND j.lease_expires_at > now()) AS active_jobs`

func scanExecutionNode(sc interface{ Scan(...any) error }) (*ExecutionNode, error) {
	var n ExecutionNode
	var labels, caps []byte
	var revokedAt *time.Time
	if err := sc.Scan(&n.ID, &n.Name, &n.Hostname, &n.OS, &n.Arch, &n.Version, &labels, &caps, &n.MaxConcurrency, &n.LastSeenAt, &revokedAt, &n.CreatedAt, &n.Online, &n.ActiveJobs); err != nil {
		return nil, err
	}
	_ = json.Unmarshal(labels, &n.Labels)
	_ = json.Unmarshal(caps, &n.Capabilities)
	if n.Labels == nil {
		n.Labels = []string{}
	}
	if n.Capabilities == nil {
		n.Capabilities = []string{}
	}
	n.Revoked = revokedAt != nil
	return &n, nil
}

func (d *DB) ListExecutionNodes() ([]*ExecutionNode, error) {
	rows, err := d.Query(`SELECT ` + executionNodeColumns + ` FROM execution_nodes n ORDER BY n.id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*ExecutionNode{}
	for rows.Next() {
		n, err := scanExecutionNode(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func (d *DB) GetExecutionNode(id int64) (*ExecutionNode, error) {
	n, err := scanExecutionNode(d.QueryRow(`SELECT `+executionNodeColumns+` FROM execution_nodes n WHERE n.id=$1`, id))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return n, err
}

func (d *DB) GetExecutionNodeByTokenHash(tokenHash string) (*ExecutionNode, error) {
	n, err := scanExecutionNode(d.QueryRow(`SELECT `+executionNodeColumns+` FROM execution_nodes n WHERE n.token_hash=$1`, tokenHash))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return n, err
}

func (d *DB) CreateExecutionNodeEnrollment(codeHash, name string, labels []string, expiresAt time.Time) error {
	if labels == nil {
		labels = []string{}
	}
	raw, _ := json.Marshal(labels)
	_, err := d.Exec(`INSERT INTO execution_node_enrollments(code_hash,name,labels,expires_at) VALUES($1,$2,$3::jsonb,$4)`, codeHash, name, string(raw), expiresAt)
	return err
}

func (d *DB) EnrollExecutionNode(codeHash, tokenHash, requestedName, hostname, osName, arch, version string, maxConcurrency int, capabilities []string) (*ExecutionNode, error) {
	if maxConcurrency < 1 {
		maxConcurrency = 1
	}
	if maxConcurrency > 64 {
		maxConcurrency = 64
	}
	if capabilities == nil {
		capabilities = []string{}
	}
	capsRaw, _ := json.Marshal(capabilities)
	tx, err := d.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var enrollmentID int64
	var enrolledName string
	var labelsRaw []byte
	err = tx.QueryRow(`UPDATE execution_node_enrollments SET used_at=now() WHERE code_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING id,name,labels`, codeHash).Scan(&enrollmentID, &enrolledName, &labelsRaw)
	if err == sql.ErrNoRows {
		return nil, ErrEnrollmentCodeInvalid
	}
	if err != nil {
		return nil, err
	}
	var labels []string
	_ = json.Unmarshal(labelsRaw, &labels)
	name := enrolledName
	if name == "" {
		name = requestedName
	}
	if name == "" {
		name = hostname
	}
	if name == "" {
		name = "execution-node"
	}
	var id int64
	err = tx.QueryRow(`INSERT INTO execution_nodes(name,hostname,os,arch,version,labels,capabilities,max_concurrency,token_hash,last_seen_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,now()) RETURNING id`, name, hostname, osName, arch, version, string(labelsRaw), string(capsRaw), maxConcurrency, tokenHash).Scan(&id)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return d.GetExecutionNode(id)
}

func (d *DB) HeartbeatExecutionNode(nodeID int64, hostname, osName, arch, version string, maxConcurrency int, capabilities []string, activeJobIDs []int64) ([]int64, error) {
	if maxConcurrency < 1 {
		maxConcurrency = 1
	}
	if maxConcurrency > 64 {
		maxConcurrency = 64
	}
	raw, _ := json.Marshal(capabilities)
	res, err := d.Exec(`UPDATE execution_nodes SET hostname=$2,os=$3,arch=$4,version=$5,capabilities=$6::jsonb,max_concurrency=$7,last_seen_at=now() WHERE id=$1 AND revoked_at IS NULL`, nodeID, hostname, osName, arch, version, string(raw), maxConcurrency)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrExecutionNodeUnavailable
	}
	if len(activeJobIDs) > 0 {
		if _, err := d.Exec(`UPDATE execution_jobs SET lease_expires_at=now()+interval '45 seconds' WHERE node_id=$1 AND status='running' AND id = ANY($2::bigint[])`, nodeID, activeJobIDs); err != nil {
			return nil, err
		}
	}
	rows, err := d.Query(`SELECT id FROM execution_jobs WHERE node_id=$1 AND status='running' AND cancel_requested=true ORDER BY id`, nodeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cancels := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		cancels = append(cancels, id)
	}
	return cancels, rows.Err()
}

func (d *DB) RevokeExecutionNode(nodeID int64) (bool, error) {
	tx, err := d.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE execution_nodes SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL`, nodeID)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, nil
	}
	if _, err := tx.Exec(`UPDATE execution_jobs SET status='failed',error='执行节点已被吊销',finished_at=now(),lease_expires_at=NULL WHERE node_id=$1 AND status IN ('queued','running')`, nodeID); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

func (d *DB) UpdateExecutionNode(nodeID int64, name string, labels []string, maxConcurrency int) (*ExecutionNode, error) {
	if maxConcurrency < 1 {
		maxConcurrency = 1
	}
	if maxConcurrency > 64 {
		maxConcurrency = 64
	}
	if labels == nil {
		labels = []string{}
	}
	raw, _ := json.Marshal(labels)
	_, err := d.Exec(`UPDATE execution_nodes SET name=CASE WHEN $2<>'' THEN $2 ELSE name END, labels=$3::jsonb, max_concurrency=$4 WHERE id=$1 AND revoked_at IS NULL`, nodeID, name, string(raw), maxConcurrency)
	if err != nil {
		return nil, err
	}
	return d.GetExecutionNode(nodeID)
}

func (d *DB) EnsureUsableExecutionNode(nodeID int64) error {
	if nodeID <= 0 {
		return nil
	}
	n, err := d.GetExecutionNode(nodeID)
	if err != nil {
		return err
	}
	if n == nil || n.Revoked {
		return ErrExecutionNodeUnavailable
	}
	return nil
}

func (d *DB) TaskExecutorNodeID(taskID int64) (int64, error) {
	var id int64
	err := d.QueryRow(`SELECT COALESCE(executor_node_id,0) FROM tasks WHERE id=$1 AND deleted_at IS NULL`, taskID).Scan(&id)
	if err == sql.ErrNoRows {
		return 0, nil
	}
	return id, err
}

func (d *DB) EnqueueExecutionJob(nodeID, taskID, intentID int64, agentKey, toolName, toolUseID string, input json.RawMessage, workingDir string, maxOutputChars int) (int64, error) {
	if len(input) == 0 {
		input = json.RawMessage(`{}`)
	}
	var id int64
	err := d.QueryRow(`INSERT INTO execution_jobs(node_id,task_id,intent_id,agent_key,tool_name,tool_use_id,input,working_dir,max_output_chars) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING id`, nodeID, taskID, intentID, agentKey, toolName, toolUseID, string(input), workingDir, maxOutputChars).Scan(&id)
	return id, err
}

const executionJobColumns = `j.id,j.node_id,j.task_id,j.intent_id,j.agent_key,j.tool_name,j.tool_use_id,j.input,j.working_dir,j.max_output_chars,j.status,j.lease_id,j.lease_expires_at,j.cancel_requested,j.attempts,j.result_output,j.result_is_error,j.error,j.created_at,j.started_at,j.finished_at`

func scanExecutionJob(sc interface{ Scan(...any) error }) (*ExecutionJob, error) {
	var j ExecutionJob
	if err := sc.Scan(&j.ID, &j.NodeID, &j.TaskID, &j.IntentID, &j.AgentKey, &j.ToolName, &j.ToolUseID, &j.Input, &j.WorkingDir, &j.MaxOutputChars, &j.Status, &j.LeaseID, &j.LeaseExpiresAt, &j.CancelRequested, &j.Attempts, &j.ResultOutput, &j.ResultIsError, &j.Error, &j.CreatedAt, &j.StartedAt, &j.FinishedAt); err != nil {
		return nil, err
	}
	if j.Input == nil {
		j.Input = json.RawMessage(`{}`)
	}
	return &j, nil
}

func (d *DB) GetExecutionJob(id int64) (*ExecutionJob, error) {
	j, err := scanExecutionJob(d.QueryRow(`SELECT `+executionJobColumns+` FROM execution_jobs j WHERE j.id=$1`, id))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return j, err
}

func (d *DB) ExpireStaleExecutionJobs() error {
	_, err := d.Exec(`UPDATE execution_jobs SET status='failed',error='节点租约超时，执行结果未知',finished_at=now(),lease_expires_at=NULL WHERE status='running' AND lease_expires_at IS NOT NULL AND lease_expires_at < now()`)
	return err
}

func (d *DB) ClaimExecutionJob(nodeID int64, leaseSeconds int) (*ExecutionJob, error) {
	if leaseSeconds < 15 {
		leaseSeconds = 15
	}
	tx, err := d.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE execution_jobs SET status='failed',error='节点租约超时，执行结果未知',finished_at=now(),lease_expires_at=NULL WHERE status='running' AND lease_expires_at IS NOT NULL AND lease_expires_at < now()`); err != nil {
		return nil, err
	}
	var maxConcurrency int
	err = tx.QueryRow(`SELECT max_concurrency FROM execution_nodes WHERE id=$1 AND revoked_at IS NULL FOR UPDATE`, nodeID).Scan(&maxConcurrency)
	if err == sql.ErrNoRows {
		return nil, ErrExecutionNodeUnavailable
	}
	if err != nil {
		return nil, err
	}
	var active int
	if err := tx.QueryRow(`SELECT count(*)::int FROM execution_jobs WHERE node_id=$1 AND status='running'`, nodeID).Scan(&active); err != nil {
		return nil, err
	}
	if active >= maxConcurrency {
		return nil, nil
	}
	leaseID := uuid.NewString()
	var jobID int64
	err = tx.QueryRow(`WITH picked AS (
		SELECT id FROM execution_jobs WHERE node_id=$1 AND status='queued' AND cancel_requested=false ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
	)
	UPDATE execution_jobs j SET status='running',lease_id=$2,lease_expires_at=now()+($3::int * interval '1 second'),attempts=attempts+1,started_at=now()
	FROM picked WHERE j.id=picked.id RETURNING j.id`, nodeID, leaseID, leaseSeconds).Scan(&jobID)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	j, err := scanExecutionJob(tx.QueryRow(`SELECT `+executionJobColumns+` FROM execution_jobs j WHERE j.id=$1`, jobID))
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return j, nil
}

func (d *DB) CancelExecutionJob(jobID int64) error {
	_, err := d.Exec(`UPDATE execution_jobs SET cancel_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,finished_at=CASE WHEN status='queued' THEN now() ELSE finished_at END WHERE id=$1 AND status IN ('queued','running')`, jobID)
	return err
}

func (d *DB) CompleteExecutionJob(jobID, nodeID int64, leaseID, output string, isError bool) (string, error) {
	var status string
	err := d.QueryRow(`UPDATE execution_jobs SET status=CASE WHEN cancel_requested THEN 'cancelled' ELSE 'succeeded' END,result_output=$4,result_is_error=$5,finished_at=now(),lease_expires_at=NULL WHERE id=$1 AND node_id=$2 AND lease_id=$3 AND status='running' RETURNING status`, jobID, nodeID, leaseID, output, isError).Scan(&status)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return status, err
}
