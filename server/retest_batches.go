package server

// 复测批次：HTTP 接口 + 后台调度。
//
// 语义（与 db/retest_batches.go 的取舍一致）：
//   - 批次是「容器 + 并发闸门 + 汇总」，成员仍逐条跑独立复测会话；
//   - 批次只装同一任务的漏洞（跨任务会被拒绝），这样「修复率」是单一口径；
//   - 批次**不回写漏洞**：结论只落在 finding_retests，界面派生展示。

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"artex/db"
)

const (
	retestBatchTick    = 5 * time.Second
	retestBatchPerTick = 20 // 每 tick 最多启动多少个复测会话（跨批次合计）
)

// listRetestBatches GET /api/exploration/findings/retests/batches?task_id=
func (s *Server) listRetestBatches(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	var taskID int64
	if v := strings.TrimSpace(r.URL.Query().Get("task_id")); v != "" {
		taskID, _ = strconv.ParseInt(v, 10, 64)
	}
	items, err := pg.ListRetestBatches(taskID, 50)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"batches": items})
}

// createRetestBatch POST /api/exploration/findings/retests/batches
// body: {name, task_id, notes, finding_ids[], max_concurrency}
func (s *Server) createRetestBatch(w http.ResponseWriter, r *http.Request) {
	pg, _, ok := s.retestGate(w)
	if !ok {
		return
	}
	var req struct {
		Name           string  `json:"name"`
		TaskID         int64   `json:"task_id"`
		Notes          string  `json:"notes"`
		FindingIDs     []int64 `json:"finding_ids"`
		MaxConcurrency int     `json:"max_concurrency"`
	}
	if !decodeConversationRequest(w, r, &req) {
		return
	}
	if req.TaskID <= 0 {
		writeErr(w, 400, "请指定批次归属的任务")
		return
	}
	if utf8.RuneCountInString(req.Notes) > 4000 {
		writeErr(w, 400, "批次说明最多 4000 个字符")
		return
	}
	seen := map[int64]bool{}
	ids := make([]int64, 0, len(req.FindingIDs))
	for _, id := range req.FindingIDs {
		if id <= 0 || seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		writeErr(w, 400, "请至少勾选一个漏洞")
		return
	}
	if len(ids) > 500 {
		writeErr(w, 400, "单批次最多 500 个漏洞")
		return
	}
	b, err := pg.CreateRetestBatch(r.Context(), req.Name, req.TaskID, req.Notes, ids, req.MaxConcurrency)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"batch": b})
}

// getRetestBatch GET /api/exploration/findings/retests/batches/{id}
func (s *Server) getRetestBatch(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "批次 id 无效")
		return
	}
	b, err := pg.GetRetestBatch(id)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if b == nil {
		writeErr(w, 404, "批次不存在")
		return
	}
	members, err := pg.ListRetestBatchMembers(id)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"batch": b, "members": members})
}

// setRetestBatchStatus POST /api/exploration/findings/retests/batches/{id}/status  body:{status}
func (s *Server) setRetestBatchStatus(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "批次 id 无效")
		return
	}
	var req struct {
		Status string `json:"status"`
	}
	if !decodeConversationRequest(w, r, &req) {
		return
	}
	b, err := pg.SetRetestBatchStatus(r.Context(), id, strings.TrimSpace(req.Status))
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if b == nil {
		writeErr(w, 404, "批次不存在")
		return
	}
	writeJSON(w, 200, map[string]any{"batch": b})
}

// requeueRetestBatchMember POST /api/exploration/findings/retests/batches/{id}/requeue  body:{finding_id}
func (s *Server) requeueRetestBatchMember(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "批次 id 无效")
		return
	}
	var req struct {
		FindingID int64 `json:"finding_id"`
	}
	if !decodeConversationRequest(w, r, &req) {
		return
	}
	if req.FindingID <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
		return
	}
	if err := pg.RequeueRetestBatchMember(r.Context(), id, req.FindingID); err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	// 重跑失败项时把批次拉回运行态，否则调度器会跳过它（批次已完成）。
	if b, err := pg.GetRetestBatch(id); err == nil && b != nil && b.Status == "done" {
		_, _ = pg.SetRetestBatchStatus(r.Context(), id, "running")
	}
	writeJSON(w, 200, map[string]any{"ok": true})
}

// runRetestBatchScheduler 是批次的后台调度循环：对齐进度 → 按并发补位启动复测。
//
// 为什么不直接在创建批次时批量起会话：那样 500 个成员会同时起 500 个 agent 回合，
// 网关和数据库都扛不住。这里每 5 秒补到 max_concurrency（默认 3）。
func (s *Server) runRetestBatchScheduler(ctx context.Context) {
	t := time.NewTicker(retestBatchTick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.tickRetestBatches(ctx)
		}
	}
}

func (s *Server) tickRetestBatches(ctx context.Context) {
	pg := s.m.pg
	if pg == nil || s.ctx.Err() != nil {
		return
	}
	// 1) 先把成员状态与真实复测状态对齐，并收尾已跑完的批次。
	if err := pg.SyncRetestBatchProgress(ctx); err != nil {
		return
	}
	// 2) 挑可启动的成员（受批次 max_concurrency 与本 tick 总量双重约束）。
	slots, err := pg.ClaimRetestBatchSlots(ctx, retestBatchPerTick)
	if err != nil {
		return
	}
	if len(slots) == 0 {
		return
	}
	a, err := pg.GetAgentByKey(db.FindingRetestAgentKey)
	if err != nil || a == nil || !a.Enabled {
		return // agent 未就绪：成员留在 queued，下一 tick 再试
	}
	if s.resolveChatAgent(&db.Conversation{AgentKey: a.Key}) == nil {
		return
	}
	for _, slot := range slots {
		// 先占位成 running，避免下一 tick 重复启动同一条成员。
		if err := pg.MarkRetestBatchMember(ctx, slot.MemberID, "running", nil, ""); err != nil {
			continue
		}
		retest, conv, created, err := pg.CreateFindingRetest(ctx, slot.FindingID, "")
		if err != nil || retest == nil {
			msg := "创建复测会话失败"
			if err != nil {
				msg = err.Error()
			}
			_ = pg.MarkRetestBatchMember(ctx, slot.MemberID, "failed", nil, msg)
			continue
		}
		rid := retest.ID
		if !created {
			// 已有进行中的复测（可能是单条发起）：复用它的会话，不重复跑。
			_ = pg.MarkRetestBatchMember(ctx, slot.MemberID, "running", &rid, "")
			continue
		}
		if err := pg.MarkRetestBatchMember(ctx, slot.MemberID, "running", &rid, ""); err != nil {
			continue
		}
		busyKey := s.convBusyKey(conv.ID)
		s.chatMu.Lock()
		s.chatBusy[busyKey] = true
		s.chatMu.Unlock()
		s.runConversation(conv, retest.InitialMessage(), busyKey)
	}
}

var errRetestBatchNotFound = errors.New("批次不存在")
