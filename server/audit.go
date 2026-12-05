package server

import (
	"log"
	"net/http"
	"strconv"
	"strings"

	"artex/db"
)

// 审计日志 API（/api/audit/logs）。
//
// 与上游 AntiFox 同源：登录/平台操作写 audit_logs 表，这里分页读回。
// 本仓库没有 RBAC 多用户，故 actor 统一为 "ALKAID"。

// GET /api/audit/logs?category=&actor=&action=&result=&q=&limit=&offset=
func (s *Server) auditLogs(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	q := r.URL.Query()
	// normFilter 把前端的「全部」哨兵值 "all" 当空串处理。
	// 曾经这里只做 TrimSpace：前端某次把 "all" 原样发过来，后端当成真实筛选值
	// 去匹配 category='all'，结果页面永远 0 行。客户端已修，这里再兜一层 ——
	// 筛选参数属于外部输入，不该假设客户端一定发送空串。
	category := normFilter(strings.TrimSpace(q.Get("category")))
	actor := strings.TrimSpace(q.Get("actor"))
	action := normFilter(strings.TrimSpace(q.Get("action")))
	result := normFilter(strings.TrimSpace(q.Get("result")))
	search := strings.TrimSpace(q.Get("q"))
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	logs, total, err := pg.ListAuditLogsSearch(category, actor, action, result, search, limit, offset)
	if err != nil {
		writeErr(w, 500, "获取审计日志失败")
		return
	}
	if logs == nil {
		logs = []db.AuditLog{}
	}
	// 可视化聚合：按动作 / 按天。与列表同筛选口径。
	byAction, err := pg.AuditCountsByAction(category, actor, action, result, search, 12)
	if err != nil {
		log.Printf("[audit] by action: %v", err)
		byAction = []db.AuditActionStat{}
	}
	// 取 28 天再拆成「本期 14 天 + 上期 14 天」：趋势图要能对比上期，
	// 单给 14 天在界面上看不出「这周比上周多还是少」。
	daily28, err := pg.AuditDailyCounts(category, actor, action, result, search, 28)
	if err != nil {
		log.Printf("[audit] daily: %v", err)
		daily28 = []db.AuditDailyStat{}
	}
	daily := daily28
	prev := []db.AuditDailyStat{}
	if len(daily28) > 14 {
		cut := len(daily28) - 14
		prev = daily28[:cut]
		daily = daily28[cut:]
	}
	writeJSON(w, 200, map[string]any{
		"logs": logs, "total": total,
		"by_action": byAction, "daily": daily, "prev_daily": prev,
	})
}
