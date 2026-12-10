package server

// 复测的「批量发起」与「复测态势」两个接口。
//
// 批量发起复用单条发起的全部前置校验（finding 存在、retester agent 启用、
// 工具已绑定、chat 运行时可用），避免批量入口成为绕过这些护栏的后门。
// 单条失败不影响其它：逐条返回 created / skipped / failed，前端据此提示。

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"artex/db"
)

// retestGate 做批量发起前的统一校验：pg、agent、工具绑定、chat 运行时。
// 返回 ok=false 时已经写好响应，调用方直接 return。
func (s *Server) retestGate(w http.ResponseWriter) (*db.DB, *db.Agent, bool) {
	pg := s.pg(w)
	if pg == nil {
		return nil, nil, false
	}
	a, err := pg.GetAgentByKey(db.FindingRetestAgentKey)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return nil, nil, false
	}
	if a == nil || !a.Enabled {
		writeErr(w, 409, "漏洞复测 Agent 不存在或未启用，请在 Agent 管理中配置 retester")
		return nil, nil, false
	}
	for _, key := range []string{"get_finding_retest_context", "record_finding_retest_result"} {
		t, err := pg.GetTool(key)
		if err != nil {
			writeErrRedacted(w, 500, err.Error())
			return nil, nil, false
		}
		if t == nil || !t.Enabled || !slices.Contains(t.Agents, a.Key) {
			writeErr(w, 409, "请为复测 Agent 启用并绑定工具："+key)
			return nil, nil, false
		}
	}
	if s.resolveChatAgent(&db.Conversation{AgentKey: a.Key}) == nil {
		writeErr(w, 503, s.chatUnavailableReason())
		return nil, nil, false
	}
	if s.ctx.Err() != nil {
		writeErr(w, 503, "服务正在停止")
		return nil, nil, false
	}
	return pg, a, true
}

// startFindingRetestsBatch 为多个漏洞一次性发起复测。
// 上限 50 条：每条复测都会起一个会话跑 agent，批量太大既烧 token 也压垮并发。
func (s *Server) startFindingRetestsBatch(w http.ResponseWriter, r *http.Request) {
	const maxBatch = 50
	var req struct {
		IDs   []int64 `json:"ids"`
		Notes string  `json:"notes"`
	}
	if !decodeConversationRequest(w, r, &req) {
		return
	}
	req.Notes = strings.TrimSpace(req.Notes)
	if utf8.RuneCountInString(req.Notes) > 4000 {
		writeErr(w, 400, "复测补充说明最多 4000 个字符")
		return
	}
	// 去重 + 过滤非法 id，避免同一个漏洞被并发建两条会话。
	seen := map[int64]bool{}
	ids := make([]int64, 0, len(req.IDs))
	for _, id := range req.IDs {
		if id <= 0 || seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		writeErr(w, 400, "请至少选择一个漏洞")
		return
	}
	if len(ids) > maxBatch {
		writeErr(w, 400, "单次最多批量复测 "+strconv.Itoa(maxBatch)+" 个漏洞，请分批提交")
		return
	}

	pg, _, ok := s.retestGate(w)
	if !ok {
		return
	}

	type failure struct {
		ID    int64  `json:"id"`
		Error string `json:"error"`
	}
	created := make([]int64, 0, len(ids))
	skipped := make([]int64, 0) // 已有进行中的复测：幂等跳过，不报错
	failed := make([]failure, 0)

	for _, id := range ids {
		// 只建复测记录（status=pending）+ 会话，**不在这里起 agent 回合**：
		// 真正启动交给 runRetestDispatchLoop，按 worker 数做并发闸门。
		retest, _, isNew, err := pg.CreateFindingRetest(r.Context(), id, req.Notes)
		if errors.Is(err, sql.ErrNoRows) {
			failed = append(failed, failure{ID: id, Error: "漏洞不存在"})
			continue
		}
		if err != nil {
			failed = append(failed, failure{ID: id, Error: err.Error()})
			continue
		}
		if !isNew {
			skipped = append(skipped, id)
			continue
		}
		_ = retest
		created = append(created, id)
	}

	code := http.StatusOK
	if len(created) > 0 {
		code = http.StatusAccepted
	}
	writeJSON(w, code, map[string]any{
		"created": created,
		"skipped": skipped,
		"failed":  failed,
	})
}

// findingRetestOverview 返回复测态势（修复率 / 覆盖率 / 分级 / 分任务 / 14 天趋势）。
// 与列表共用同一套筛选条件，页面切任务/公司时两边口径一致。
func (s *Server) findingRetestOverview(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	ov, err := pg.FindingRetestOverview(findingFilterFromQuery(r.URL.Query()))
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, ov)
}

// runRetestDispatchLoop 是批量复测的队列调度：并发上限 = worker 数。
//
// 设计取舍（为什么不做成「复测任务」实体）：批量复测不是新业务，只是「把一批漏洞
// 排队验证」；沿用原来的复测下发链路（finding_retests + 独立会话），只在这里补一个
// 队列与并发闸门，管理面不需要多一套任务对象。
func (s *Server) runRetestDispatchLoop(ctx context.Context) {
	t := time.NewTicker(retestDispatchTick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.tickRetestDispatch(ctx)
		}
	}
}

const retestDispatchTick = 5 * time.Second

func (s *Server) tickRetestDispatch(ctx context.Context) {
	pg := s.m.pg
	if pg == nil || s.ctx.Err() != nil {
		return
	}
	// 并发上限跟 worker 数走：复测与探索共用同一个网关配额，不该各自为政。
	limit := s.m.Workers()
	if limit <= 0 {
		limit = 1
	}
	running, err := pg.CountRunningFindingRetests(ctx)
	if err != nil {
		return
	}
	free := limit - running
	if free <= 0 {
		return
	}
	pending, err := pg.ListPendingFindingRetests(ctx, free)
	if err != nil || len(pending) == 0 {
		return
	}
	a, err := pg.GetAgentByKey(db.FindingRetestAgentKey)
	if err != nil || a == nil || !a.Enabled {
		return // agent 未就绪：留在队列里，下一 tick 再试
	}
	if s.resolveChatAgent(&db.Conversation{AgentKey: a.Key}) == nil {
		return
	}
	for _, r := range pending {
		if r.ConversationID == nil {
			continue
		}
		conv, err := pg.GetConversation(*r.ConversationID)
		if err != nil || conv == nil {
			continue
		}
		busyKey := s.convBusyKey(conv.ID)
		// 已经在跑的会话不重复启动（手动发起的单条复测也可能落在这里）。
		s.chatMu.Lock()
		busy := s.chatBusy[busyKey]
		if !busy {
			s.chatBusy[busyKey] = true
		}
		s.chatMu.Unlock()
		if busy {
			continue
		}
		// runConversationTurn 会把 pending → running（StartFindingRetest），
		// 所以这里不需要自己改状态，失败也会由它收尾成 failed/stopped。
		s.runConversation(conv, r.InitialMessage(), busyKey)
	}
}
