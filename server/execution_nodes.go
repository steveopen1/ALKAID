package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"artex/agent"
	"artex/db"
	actool "norma/tool"
)

const (
	executionNodeEnrollmentTTL = 10 * time.Minute
	executionJobLeaseSeconds   = 45
	executionNodePollMax       = 30 * time.Second
	remoteJobMaxWait           = 30 * time.Minute
)

func randomSecretToken(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func secretHash(v string) string {
	sum := sha256.Sum256([]byte(v))
	return hex.EncodeToString(sum[:])
}

func normalizeNodeStringSlice(in []string) []string {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, v := range in {
		v = strings.TrimSpace(v)
		if v == "" || len(v) > 64 || seen[v] {
			continue
		}
		seen[v] = true
		out = append(out, v)
		if len(out) >= 64 {
			break
		}
	}
	return out
}

func (s *Server) listExecutionNodes(w http.ResponseWriter, r *http.Request) {
	nodes, err := s.m.pg.ListExecutionNodes()
	if err != nil {
		writeErr(w, 500, "读取执行节点失败")
		return
	}
	writeJSON(w, 200, map[string]any{"nodes": nodes})
}

func (s *Server) createExecutionNodeEnrollment(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name   string   `json:"name"`
		Labels []string `json:"labels"`
	}
	if err := decode(r, &req); err != nil {
		writeErr(w, 400, "请求格式错误")
		return
	}
	name := strings.TrimSpace(req.Name)
	if len(name) > 100 {
		writeErr(w, 400, "节点名称最多 100 个字符")
		return
	}
	labels := normalizeNodeStringSlice(req.Labels)
	code, err := randomSecretToken(24)
	if err != nil {
		writeErr(w, 500, "生成配对码失败")
		return
	}
	expires := time.Now().Add(executionNodeEnrollmentTTL)
	if err := s.m.pg.CreateExecutionNodeEnrollment(secretHash(code), name, labels, expires); err != nil {
		writeErr(w, 500, "保存配对码失败")
		return
	}
	writeJSON(w, 201, map[string]any{
		"code":           code,
		"expires_at":     expires.UTC().Format(time.RFC3339),
		"heartbeat_secs": 5,
	})
}

func (s *Server) updateExecutionNode(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 400, "节点无效")
		return
	}
	var req struct {
		Name           string   `json:"name"`
		Labels         []string `json:"labels"`
		MaxConcurrency int      `json:"max_concurrency"`
	}
	if err := decode(r, &req); err != nil {
		writeErr(w, 400, "请求格式错误")
		return
	}
	node, err := s.m.pg.UpdateExecutionNode(id, strings.TrimSpace(req.Name), normalizeNodeStringSlice(req.Labels), req.MaxConcurrency)
	if err != nil {
		writeErr(w, 500, "更新执行节点失败")
		return
	}
	if node == nil || node.Revoked {
		writeErr(w, 404, "执行节点不存在")
		return
	}
	writeJSON(w, 200, map[string]any{"node": node})
}

func (s *Server) revokeExecutionNode(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 400, "节点无效")
		return
	}
	ok, err := s.m.pg.RevokeExecutionNode(id)
	if err != nil {
		writeErr(w, 500, "吊销执行节点失败")
		return
	}
	if !ok {
		writeErr(w, 404, "执行节点不存在或已吊销")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) executionNodeEnroll(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code           string   `json:"code"`
		Name           string   `json:"name"`
		Hostname       string   `json:"hostname"`
		OS             string   `json:"os"`
		Arch           string   `json:"arch"`
		Version        string   `json:"version"`
		MaxConcurrency int      `json:"max_concurrency"`
		Capabilities   []string `json:"capabilities"`
	}
	if err := decode(r, &req); err != nil {
		writeErr(w, 400, "请求格式错误")
		return
	}
	req.Code = strings.TrimSpace(req.Code)
	if req.Code == "" {
		writeErr(w, 400, "缺少配对码")
		return
	}
	if req.MaxConcurrency <= 0 {
		req.MaxConcurrency = 4
	}
	token, err := randomSecretToken(32)
	if err != nil {
		writeErr(w, 500, "生成节点凭证失败")
		return
	}
	node, err := s.m.pg.EnrollExecutionNode(secretHash(req.Code), secretHash(token), strings.TrimSpace(req.Name), strings.TrimSpace(req.Hostname), strings.TrimSpace(req.OS), strings.TrimSpace(req.Arch), strings.TrimSpace(req.Version), req.MaxConcurrency, normalizeNodeStringSlice(req.Capabilities))
	if err != nil {
		if errors.Is(err, db.ErrEnrollmentCodeInvalid) {
			writeErr(w, 401, "配对码无效或已过期")
			return
		}
		writeErr(w, 500, "节点注册失败")
		return
	}
	writeJSON(w, 201, map[string]any{
		"node_id":        node.ID,
		"name":           node.Name,
		"token":          token,
		"heartbeat_secs": 5,
		"lease_seconds":  executionJobLeaseSeconds,
	})
}

func (s *Server) authenticateExecutionNode(w http.ResponseWriter, r *http.Request) *db.ExecutionNode {
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	parts := strings.SplitN(auth, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || strings.TrimSpace(parts[1]) == "" {
		writeErr(w, 401, "节点未认证")
		return nil
	}
	node, err := s.m.pg.GetExecutionNodeByTokenHash(secretHash(strings.TrimSpace(parts[1])))
	if err != nil {
		writeErr(w, 500, "节点认证失败")
		return nil
	}
	if node == nil || node.Revoked {
		writeErr(w, 401, "节点凭证无效或已吊销")
		return nil
	}
	return node
}

func (s *Server) executionNodeHeartbeat(w http.ResponseWriter, r *http.Request) {
	node := s.authenticateExecutionNode(w, r)
	if node == nil {
		return
	}
	var req struct {
		Hostname       string   `json:"hostname"`
		OS             string   `json:"os"`
		Arch           string   `json:"arch"`
		Version        string   `json:"version"`
		MaxConcurrency int      `json:"max_concurrency"`
		Capabilities   []string `json:"capabilities"`
		ActiveJobIDs   []int64  `json:"active_job_ids"`
	}
	if err := decode(r, &req); err != nil {
		writeErr(w, 400, "请求格式错误")
		return
	}
	if req.MaxConcurrency <= 0 {
		req.MaxConcurrency = node.MaxConcurrency
	}
	cancel, err := s.m.pg.HeartbeatExecutionNode(node.ID, strings.TrimSpace(req.Hostname), strings.TrimSpace(req.OS), strings.TrimSpace(req.Arch), strings.TrimSpace(req.Version), req.MaxConcurrency, normalizeNodeStringSlice(req.Capabilities), req.ActiveJobIDs)
	if err != nil {
		if errors.Is(err, db.ErrExecutionNodeUnavailable) {
			writeErr(w, 401, "节点凭证无效或已吊销")
			return
		}
		writeErr(w, 500, "节点心跳失败")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "cancel_job_ids": cancel})
}

func (s *Server) executionNodeNextJob(w http.ResponseWriter, r *http.Request) {
	node := s.authenticateExecutionNode(w, r)
	if node == nil {
		return
	}
	wait := 20 * time.Second
	if raw := strings.TrimSpace(r.URL.Query().Get("wait")); raw != "" {
		if sec, err := strconv.Atoi(raw); err == nil && sec >= 0 {
			wait = time.Duration(sec) * time.Second
			if wait > executionNodePollMax {
				wait = executionNodePollMax
			}
		}
	}
	deadline := time.Now().Add(wait)
	for {
		job, err := s.m.pg.ClaimExecutionJob(node.ID, executionJobLeaseSeconds)
		if err != nil {
			if errors.Is(err, db.ErrExecutionNodeUnavailable) {
				writeErr(w, 401, "节点凭证无效或已吊销")
				return
			}
			writeErr(w, 500, "领取执行任务失败")
			return
		}
		if job != nil {
			writeJSON(w, 200, map[string]any{"job": job})
			return
		}
		if wait <= 0 || time.Now().After(deadline) {
			writeJSON(w, 200, map[string]any{"job": nil})
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-time.After(350 * time.Millisecond):
		}
	}
}

func (s *Server) executionNodeJobResult(w http.ResponseWriter, r *http.Request) {
	node := s.authenticateExecutionNode(w, r)
	if node == nil {
		return
	}
	jobID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || jobID <= 0 {
		writeErr(w, 400, "执行任务无效")
		return
	}
	var req struct {
		LeaseID string `json:"lease_id"`
		Output  string `json:"output"`
		IsError bool   `json:"is_error"`
	}
	if err := decode(r, &req); err != nil {
		writeErr(w, 400, "请求格式错误")
		return
	}
	if len(req.Output) > 12<<20 {
		writeErr(w, 413, "远程工具输出过大")
		return
	}
	status, err := s.m.pg.CompleteExecutionJob(jobID, node.ID, req.LeaseID, req.Output, req.IsError)
	if err != nil {
		writeErr(w, 500, "保存远程执行结果失败")
		return
	}
	if status == "" {
		writeErr(w, 409, "执行任务不存在、已结束或租约无效")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "status": status})
}

func (s *Server) remoteToolRoute(ctx context.Context, agentKey string) agent.RemoteToolCaller {
	ri := agent.RunInfoFrom(ctx)
	if ri.TaskID <= 0 {
		return nil
	}
	nodeID, err := s.m.pg.TaskExecutorNodeID(ri.TaskID)
	if err != nil {
		return func(context.Context, agent.RemoteToolRequest) (actool.Result, error) {
			return actool.Errorf("远程执行节点配置读取失败：" + err.Error()), nil
		}
	}
	if nodeID <= 0 {
		return nil
	}
	return func(ctx context.Context, req agent.RemoteToolRequest) (actool.Result, error) {
		return s.runRemoteTool(ctx, nodeID, req)
	}
}

func (s *Server) runRemoteTool(ctx context.Context, nodeID int64, req agent.RemoteToolRequest) (actool.Result, error) {
	if !agent.RemoteToolSupported(req.ToolName) {
		return actool.Errorf("工具 " + req.ToolName + " 不支持远程执行"), nil
	}
	node, err := s.m.pg.GetExecutionNode(nodeID)
	if err != nil {
		return actool.Errorf("读取执行节点失败：" + err.Error()), nil
	}
	if node == nil || node.Revoked {
		return actool.Errorf("任务配置的执行节点不存在或已吊销"), nil
	}
	if !node.Online {
		return actool.Errorf("执行节点「" + node.Name + "」离线，无法执行工具"), nil
	}
	if len(req.Input) == 0 || !json.Valid(req.Input) {
		return actool.Errorf("远程工具输入不是有效 JSON"), nil
	}
	jobID, err := s.m.pg.EnqueueExecutionJob(nodeID, req.TaskID, req.IntentID, req.AgentKey, req.ToolName, req.ToolUseID, req.Input, req.WorkingDir, req.MaxOutputChars)
	if err != nil {
		return actool.Errorf("创建远程执行任务失败：" + err.Error()), nil
	}
	return s.waitRemoteJob(ctx, nodeID, jobID)
}

func (s *Server) waitRemoteJob(ctx context.Context, nodeID, jobID int64) (actool.Result, error) {
	deadline := time.Now().Add(remoteJobMaxWait)
	started := time.Now()
	lastExpire := time.Time{}
	ticker := time.NewTicker(300 * time.Millisecond)
	defer ticker.Stop()
	for {
		if time.Since(lastExpire) > time.Second {
			_ = s.m.pg.ExpireStaleExecutionJobs()
			lastExpire = time.Now()
		}
		job, err := s.m.pg.GetExecutionJob(jobID)
		if err != nil {
			return actool.Errorf("读取远程执行结果失败：" + err.Error()), nil
		}
		if job == nil {
			return actool.Errorf("远程执行任务不存在"), nil
		}
		switch job.Status {
		case "succeeded":
			if job.ResultIsError {
				return actool.Errorf(job.ResultOutput), nil
			}
			return actool.Text(job.ResultOutput), nil
		case "failed", "cancelled":
			msg := strings.TrimSpace(job.Error)
			if msg == "" {
				if job.Status == "cancelled" {
					msg = "远程执行已取消"
				} else {
					msg = "远程执行失败"
				}
			}
			return actool.Errorf(msg), nil
		}
		if time.Now().After(deadline) {
			_ = s.m.pg.CancelExecutionJob(jobID)
			return actool.Errorf("远程执行超时"), nil
		}
		if job.Status == "queued" && time.Since(started) > 6*time.Second {
			node, nodeErr := s.m.pg.GetExecutionNode(nodeID)
			if nodeErr == nil && (node == nil || node.Revoked || !node.Online) {
				_ = s.m.pg.CancelExecutionJob(jobID)
				return actool.Errorf("执行节点已离线，远程工具调用已取消"), nil
			}
		}
		if ctx.Err() != nil {
			_ = s.m.pg.CancelExecutionJob(jobID)
			return actool.Errorf("远程工具调用已取消"), nil
		}
		select {
		case <-ctx.Done():
			_ = s.m.pg.CancelExecutionJob(jobID)
			return actool.Errorf("远程工具调用已取消"), nil
		case <-ticker.C:
		}
	}
}
