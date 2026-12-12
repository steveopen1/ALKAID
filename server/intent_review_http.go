package server

import (
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"artex/db"
)

// 意图审批审计 HTTP 层（增强·意图审批留痕）。
//
// GET /api/intent-reviews?task_id=&decision=&source=&q=&from=&to=&limit=&offset=
// 一次返回「列表 + 聚合」，与审计日志页同构：筛完看到的行与图表里的数是同一口径。
// 任务页的「意图审批记录」子 tab 传 task_id 即可复用同一端点。

func (s *Server) intentReviewList(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	q := r.URL.Query()
	f := db.IntentReviewFilter{
		// 前端「全部」哨兵值是 "all"，与审计页保持一致地兜一层。
		Decision: normFilter(strings.TrimSpace(q.Get("decision"))),
		Source:   normFilter(strings.TrimSpace(q.Get("source"))),
		Search:   strings.TrimSpace(q.Get("q")),
	}
	if v := normFilter(strings.TrimSpace(q.Get("task_id"))); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			f.TaskID = n
		}
	}
	if v := strings.TrimSpace(q.Get("from")); v != "" {
		if t, err := time.Parse(time.RFC3339, v); err == nil {
			f.From = &t
		}
	}
	if v := strings.TrimSpace(q.Get("to")); v != "" {
		if t, err := time.Parse(time.RFC3339, v); err == nil {
			f.To = &t
		}
	}
	f.Limit, _ = strconv.Atoi(q.Get("limit"))
	f.Offset, _ = strconv.Atoi(q.Get("offset"))
	items, total, err := pg.ListIntentReviews(f)
	if err != nil {
		log.Printf("[intent-review] list: %v", err)
		writeErr(w, 500, "获取意图审批记录失败")
		return
	}
	stats, err := pg.IntentReviewStats(f)
	if err != nil {
		// 聚合失败不该让列表一起失败：图表空着也比整页报错好。
		log.Printf("[intent-review] stats: %v", err)
		stats = db.IntentReviewStats{}
	}
	// 按任务筛选的下拉数据源：故意不带筛选条件，否则筛过一次就没法切回别的任务。
	taskOptions, optErr := pg.IntentReviewTaskOptions(200)
	if optErr != nil {
		log.Printf("[intent-review] task options: %v", optErr)
		taskOptions = nil
	}
	writeJSON(w, 200, map[string]any{
		"items": items, "total": total, "stats": stats, "task_options": taskOptions,
	})
}

// recordIntentReview 落一条意图审批审计。
//
// best-effort：审计写失败只记日志，绝不能让一次成功的处置因为「记不上账」而回滚或报错。
// 意图正文/来源/版本一律以「决策那一刻」的节点快照为准——事后节点被修订或删除，
// 审计里仍能看到当时究竟放行/驳回了什么。
func (s *Server) recordIntentReview(t *Task, intentID int64, decision, source, note, risk, executor string) {
	if t == nil || intentID <= 0 || s.m == nil || s.m.pg == nil {
		return
	}
	taskID, err := strconv.ParseInt(t.ID, 10, 64)
	if err != nil || taskID <= 0 {
		return
	}
	reviewer := "auto"
	if source == db.IntentSourceManual {
		reviewer = "ALKAID"
	}
	row := &db.IntentReview{
		TaskID:     taskID,
		IntentID:   intentID,
		TaskName:   t.Name,
		Decision:   decision,
		Source:     source,
		Reviewer:   reviewer,
		Note:       strings.TrimSpace(note),
		Risk:       strings.ToLower(strings.TrimSpace(risk)),
		Executor:   strings.TrimSpace(executor),
		IntentText: "",
	}
	if n, err := t.Store.GetNode(intentID); err == nil && n != nil {
		row.IntentText = nodePayloadText(n.Payload)
		row.Origin = n.Origin
		row.ContentVersion = n.ContentVersion
		row.IntentState = n.State
		if row.Executor == "" {
			row.Executor = nodePayloadString(n.Payload, "executor")
		}
	}
	if err := s.m.pg.RecordIntentReview(row); err != nil {
		log.Printf("[intent-review] 审计落库失败 task=%s intent=%d decision=%s: %v", t.ID, intentID, decision, err)
	}
}

// nodePayloadText 取意图 payload 的正文，截断到 4000 字避免审计表被超长正文撑爆。
func nodePayloadText(payload []byte) string {
	return cutRunes(nodePayloadString(payload, "text"), 4000)
}

// nodePayloadString 取 payload 里的字符串字段（字段不存在/类型不符返回空串）。
func nodePayloadString(payload []byte, key string) string {
	if len(payload) == 0 {
		return ""
	}
	var m map[string]any
	if err := json.Unmarshal(payload, &m); err != nil {
		return ""
	}
	if v, ok := m[key].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

// cutRunes 按字符（而非字节）截断，避免中文被截成半个字。
func cutRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

// pendingIntentReviews GET /api/intent-reviews/pending
// 全局待审批意图（跨任务，仅 review_enabled 的任务）——审批人打开就用，不用先选任务。
func (s *Server) pendingIntentReviews(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	limit := 200
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 500 {
			limit = n
		}
	}
	items, err := pg.PendingIntentReviews(limit)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"items": items, "total": len(items)})
}
