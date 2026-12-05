package db

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// 审计日志数据层（登录/平台操作审计；后续可扩展为完整审计中心）。
//
// 与上游 AntiFox 同源：本仓库没有 RBAC 多用户与 rbac_users 表，故审计主体
// （actor）统一记 "ALKAID"（本仓库唯一的管理员账号），不引入用户表。

type AuditLog struct {
	ID        int64          `json:"id"`
	CreatedAt time.Time      `json:"created_at"`
	Actor     string         `json:"actor"`
	Category  string         `json:"category"`
	Action    string         `json:"action"`
	Result    string         `json:"result"`
	IP        string         `json:"ip"`
	Message   string         `json:"message"`
	Detail    map[string]any `json:"detail"`
}

// RecordAudit writes one audit log row (best-effort; a failure is swallowed so
// it can never break the operation being audited).
func (d *DB) RecordAudit(actor, category, action, result, ip, message string, detail map[string]any) {
	if result == "" {
		result = "success"
	}
	var dj []byte
	if detail != nil {
		dj, _ = json.Marshal(detail)
	} else {
		dj = []byte("{}")
	}
	_, _ = d.Exec(`INSERT INTO audit_logs(actor,category,action,result,ip,message,detail)
		VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`, actor, category, action, result, ip, message, string(dj))
}

// ListAuditLogs pages audit logs newest-first (filterable by category/actor/
// action/result). Returns the rows and the total matching count.
func (d *DB) ListAuditLogs(category, actor, action, result string, limit, offset int) ([]AuditLog, int, error) {
	return d.ListAuditLogsSearch(category, actor, action, result, "", limit, offset)
}

// ListAuditLogsSearch 在 ListAuditLogs 之上支持 message / ip 模糊搜索。前端
// 「搜索消息或 IP」一直发 q 参数，但服务端此前从不读取，搜索框等于摆设。
func (d *DB) ListAuditLogsSearch(category, actor, action, result, search string, limit, offset int) ([]AuditLog, int, error) {
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	where := "WHERE 1=1"
	args := []any{}
	add := func(col, val string) {
		if val == "" {
			return
		}
		args = append(args, val)
		where += " AND " + col + "=$" + strconv.Itoa(len(args))
	}
	add("category", category)
	add("actor", actor)
	add("action", action)
	add("result", result)
	if s := strings.TrimSpace(search); s != "" {
		args = append(args, "%"+s+"%")
		n := strconv.Itoa(len(args))
		where += " AND (message ILIKE $" + n + " OR ip ILIKE $" + n + ")"
	}

	var total int
	if err := d.QueryRow(`SELECT count(*) FROM audit_logs `+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	args = append(args, limit, offset)
	rows, err := d.Query(`SELECT id,created_at,actor,category,action,result,ip,message,detail
		FROM audit_logs `+where+` ORDER BY id DESC LIMIT $`+strconv.Itoa(len(args)-1)+` OFFSET $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []AuditLog{}
	for rows.Next() {
		var l AuditLog
		var detail []byte
		if err := rows.Scan(&l.ID, &l.CreatedAt, &l.Actor, &l.Category, &l.Action, &l.Result, &l.IP, &l.Message, &detail); err != nil {
			return nil, 0, err
		}
		_ = json.Unmarshal(detail, &l.Detail)
		out = append(out, l)
	}
	return out, total, rows.Err()
}

// ── 审计日志的可视化聚合 ──

// AuditActionStat 是按动作类型聚合的计数。
type AuditActionStat struct {
	Action string `json:"action"`
	Count  int    `json:"count"`
	Failed int    `json:"failed"`
}

// AuditDailyStat 是某一天的审计量。
type AuditDailyStat struct {
	Day   string `json:"day"`
	Count int    `json:"count"`
}

// auditConditions 复用列表的筛选条件，保证「筛完看到的条目」与「统计出来的数」
// 口径一致 —— 两处不一致会让用户觉得数字对不上。
func auditConditions(category, actor, action, result, search string) ([]string, []any) {
	var conds []string
	var args []any
	add := func(col, val string) {
		if val == "" {
			return
		}
		args = append(args, val)
		conds = append(conds, col+"=$"+strconv.Itoa(len(args)))
	}
	add("category", category)
	add("actor", actor)
	add("action", action)
	add("result", result)
	if search != "" {
		args = append(args, "%"+search+"%")
		mark := "$" + strconv.Itoa(len(args))
		conds = append(conds, "(message ILIKE "+mark+" OR ip ILIKE "+mark+")")
	}
	return conds, args
}

// AuditCountsByAction 按动作类型分组，并统计失败数。
func (d *DB) AuditCountsByAction(category, actor, action, result, search string, limit int) ([]AuditActionStat, error) {
	if limit <= 0 {
		limit = 12
	}
	conds, args := auditConditions(category, actor, action, result, search)
	where := ""
	if len(conds) > 0 {
		where = " WHERE " + strings.Join(conds, " AND ")
	}
	args = append(args, limit)
	rows, err := d.Query(`SELECT COALESCE(NULLIF(action,''),'(未标注)') AS act,
       COUNT(*),
       COUNT(*) FILTER (WHERE result <> 'success')
FROM audit_logs`+where+`
GROUP BY 1 ORDER BY 2 DESC LIMIT $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditActionStat{}
	for rows.Next() {
		var s AuditActionStat
		if err := rows.Scan(&s.Action, &s.Count, &s.Failed); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// AuditDailyCounts 返回近 N 天每日审计量，补齐空缺日。
func (d *DB) AuditDailyCounts(category, actor, action, result, search string, days int) ([]AuditDailyStat, error) {
	if days <= 0 {
		days = 14
	}
	conds, args := auditConditions(category, actor, action, result, search)
	conds = append(conds, fmt.Sprintf(
		"created_at >= (now() AT TIME ZONE 'Asia/Shanghai')::date - interval '%d days'", days-1))
	rows, err := d.Query(`SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai','MM/DD') AS day, COUNT(*)
FROM audit_logs WHERE `+strings.Join(conds, " AND ")+`
GROUP BY 1 ORDER BY 1`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	byDay := map[string]int{}
	for rows.Next() {
		var day string
		var n int
		if err := rows.Scan(&day, &n); err != nil {
			return nil, err
		}
		byDay[day] = n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	loc, _ := time.LoadLocation("Asia/Shanghai")
	now := time.Now().In(loc)
	out := make([]AuditDailyStat, 0, days)
	for i := days - 1; i >= 0; i-- {
		day := now.AddDate(0, 0, -i).Format("01/02")
		out = append(out, AuditDailyStat{Day: day, Count: byDay[day]})
	}
	return out, nil
}
