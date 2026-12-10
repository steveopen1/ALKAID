package server

// 复测的「批量发起」与「复测态势」两个接口。
//
// 批量发起复用单条发起的全部前置校验（finding 存在、retester agent 启用、
// 工具已绑定、chat 运行时可用），避免批量入口成为绕过这些护栏的后门。
// 单条失败不影响其它：逐条返回 created / skipped / failed，前端据此提示。

import (
	"database/sql"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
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
		retest, conv, isNew, err := pg.CreateFindingRetest(r.Context(), id, req.Notes)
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
		busyKey := s.convBusyKey(conv.ID)
		s.chatMu.Lock()
		s.chatBusy[busyKey] = true
		s.chatMu.Unlock()
		s.runConversation(conv, retest.InitialMessage(), busyKey)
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
