// finding_forensics.go：漏洞攻击现场还原的 HTTP 接口、agent 工具与种子数据。
//
// 与复测同构：
//   - GET  /api/exploration/findings/{id}/forensics          最近一次还原（含报告）
//   - POST /api/exploration/findings/{id}/forensics          发起还原（有进行中则复用）
//   - GET  /api/exploration/findings/forensics/active        进行中的还原
//
// agent 工具通过会话反查，参数无法指定别的漏洞。
package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"artex/agent"
	"artex/db"
	"artex/intercept"
	actool "norma/tool"
)

func (s *Server) getFindingForensics(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
		return
	}
	item, err := pg.LatestFindingForensics(id)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if item == nil {
		writeJSON(w, 200, map[string]any{"forensics": nil})
		return
	}
	writeJSON(w, 200, map[string]any{"forensics": item})
}

// findingForensicsActivities 返回还原会话的执行活动（增量），供前端实时处理流。
func (s *Server) findingForensicsActivities(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
		return
	}
	item, err := pg.LatestFindingForensics(id)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if item == nil || item.ConversationID == nil {
		writeJSON(w, 200, map[string]any{"items": []any{}, "cursor": 0, "status": ""})
		return
	}
	since := int64(atoiDefault(r.URL.Query().Get("since"), 0))
	limit := atoiDefault(r.URL.Query().Get("limit"), 300)
	items, cursor, err := pg.FindingForensicsActivities(*item.ConversationID, since, limit)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{
		"items":  activityDTOs(items),
		"cursor": cursor,
		"status": item.Status,
	})
}

// findingChainDetail 返回「细化攻击链路」：链路节点 + 每个节点上的命令与输出。
// 与 /lineage 的区别：那边只给拓扑，这边给"每一步是怎么打出来的"。
func (s *Server) findingChainDetail(w http.ResponseWriter, r *http.Request) {
	id := int64(atoiDefault(r.PathValue("id"), 0))
	if id <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
		return
	}
	f, err := s.m.pg.GetFinding(id)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if f == nil {
		writeErr(w, 404, "漏洞不存在")
		return
	}
	if f.NodeID == nil || f.TaskID == nil {
		writeJSON(w, 200, map[string]any{"steps": []any{}})
		return
	}
	t := s.m.ResolveTask(i64s(*f.TaskID))
	if t == nil {
		writeJSON(w, 200, map[string]any{"steps": []any{}})
		return
	}
	steps, err := t.Store.FindingChainDetail(*f.NodeID)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"steps": steps})
}

func (s *Server) listActiveFindingForensics(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	items, err := pg.ListActiveFindingForensics(r.Context())
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"forensics": items})
}

func (s *Server) startFindingForensics(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
		return
	}
	var req struct {
		Notes string `json:"notes"`
	}
	if !decodeConversationRequest(w, r, &req) {
		return
	}
	req.Notes = strings.TrimSpace(req.Notes)
	if utf8.RuneCountInString(req.Notes) > 4000 {
		writeErr(w, 400, "补充说明最多 4000 个字符")
		return
	}
	f, err := pg.GetFinding(id)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if f == nil {
		writeErr(w, 404, "漏洞不存在")
		return
	}
	a, err := pg.GetAgentByKey(db.FindingForensicsAgentKey)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if a == nil || !a.Enabled {
		writeErr(w, 409, "攻击现场还原 Agent 不存在或未启用，请在 Agent 管理中配置 forensics")
		return
	}
	for _, key := range []string{"get_finding_forensics_context", "record_finding_forensics_report"} {
		t, err := pg.GetTool(key)
		if err != nil {
			writeErrRedacted(w, 500, err.Error())
			return
		}
		if t == nil || !t.Enabled || !slices.Contains(t.Agents, a.Key) {
			writeErr(w, 409, "请为还原 Agent 启用并绑定工具："+key)
			return
		}
	}
	if s.resolveChatAgent(&db.Conversation{AgentKey: a.Key}) == nil {
		writeErr(w, 503, s.chatUnavailableReason())
		return
	}
	if s.ctx.Err() != nil {
		writeErr(w, 503, "服务正在停止")
		return
	}
	item, conv, created, err := pg.CreateFindingForensics(r.Context(), id, req.Notes)
	if errors.Is(err, sql.ErrNoRows) {
		writeErr(w, 404, "漏洞不存在")
		return
	}
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if created {
		busyKey := s.convBusyKey(conv.ID)
		s.chatMu.Lock()
		s.chatBusy[busyKey] = true
		s.chatMu.Unlock()
		_ = pg.StartFindingForensics(conv.ID)
		s.runConversation(conv, forensicsInitialMessage(item.FindingID, req.Notes), busyKey)
	}
	code := http.StatusOK
	if created {
		code = http.StatusAccepted
	}
	writeJSON(w, code, map[string]any{"forensics": item, "created": created})
}

func forensicsInitialMessage(findingID int64, notes string) string {
	msg := "请还原漏洞 #" + i64s(findingID) + " 的完整攻击现场。先调用 get_finding_forensics_context 读取快照，再调用 record_finding_forensics_report 保存复盘报告。"
	if strings.TrimSpace(notes) != "" {
		msg += "\n\n用户补充说明：\n" + strings.TrimSpace(notes)
	}
	return msg
}

func (s *Server) findingForensicsTools() []actool.CoreTool {
	return []actool.CoreTool{
		roTool("get_finding_forensics_context", "读取当前还原会话关联的漏洞、资产、祖先链路、执行活动与任务约束。无参数，只能读取本会话。",
			objSchema(map[string]any{}), func(ctx context.Context, _ json.RawMessage) (actool.Result, error) {
				item, err := s.m.pg.FindingForensicsForConversation(intercept.ConvIDFromContext(ctx))
				if err != nil {
					return actool.Errorf(err.Error()), nil
				}
				if item == nil {
					return actool.Errorf("当前会话未关联还原记录，请从漏洞详情发起还原"), nil
				}
				// 工具输出有 30k 字符上限；直接把原始 JSON 塞进去会被截断，
				// 模型只能再去工作目录翻文件（实测白跑 20 多轮）。
				// 这里在服务端把快照压成一份紧凑的 Markdown 证据摘要。
				return actool.Text(forensicsDigest(item.Snapshot)), nil
			}),
		wrTool("record_finding_forensics_report", "为当前还原会话保存唯一一份复盘报告；summary 为一句话结论，report 为完整 Markdown。",
			objSchema(map[string]any{
				"summary": strParam("一句话结论，不超过 200 字"),
				"report":  strParam("完整 Markdown 复盘报告，按提示词中的六节结构"),
			}, "summary", "report"), func(ctx context.Context, in json.RawMessage) (actool.Result, error) {
				var a struct {
					Summary string `json:"summary"`
					Report  string `json:"report"`
				}
				if err := json.Unmarshal(in, &a); err != nil {
					return actool.Errorf(err.Error()), nil
				}
				if err := s.m.pg.RecordFindingForensicsReport(ctx, intercept.ConvIDFromContext(ctx), a.Summary, a.Report); err != nil {
					return actool.Errorf(err.Error()), nil
				}
				return jsonResult(map[string]any{"saved": true})
			}),
	}
}

// seedFindingForensics 种子可编辑的还原 Agent 与工具绑定（幂等）。
func (s *Server) seedFindingForensics() error {
	for _, t := range s.findingForensicsTools() {
		schema, _ := json.Marshal(t.InputSchema())
		bindings, _ := json.Marshal([]string{db.FindingForensicsAgentKey})
		if err := s.m.pg.SeedTool(t.Name(), t.Description(), schema, bindings); err != nil {
			return err
		}
	}
	const flag = "finding_forensics_seed_v1"
	tx, err := s.m.pg.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`SELECT pg_advisory_xact_lock(7337741011)`); err != nil {
		return err
	}
	var done string
	err = tx.QueryRow(`SELECT value FROM settings WHERE key=$1`, flag).Scan(&done)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if done == "true" {
		return nil
	}
	var id int64
	err = tx.QueryRow(`INSERT INTO agents(key,name,description,role,builtin,enabled)
VALUES ($1,$2,$3,'assistant',false,true)
ON CONFLICT (key) DO NOTHING RETURNING id`,
		db.FindingForensicsAgentKey, agent.ForensicsAgentName, agent.ForensicsAgentDescription).Scan(&id)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if id > 0 {
		var pid int64
		if err = tx.QueryRow(`INSERT INTO agent_prompts(agent_id,version,template_text,note,updated_by)
VALUES ($1,1,$2,'内置默认','system') RETURNING id`, id, agent.ForensicsDefaultPrompt).Scan(&pid); err != nil {
			return err
		}
		if _, err = tx.Exec(`UPDATE agents SET current_prompt_id=$1 WHERE id=$2`, pid, id); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(`INSERT INTO settings(key,value) VALUES ($1,'true')
ON CONFLICT (key) DO UPDATE SET value='true'`, flag); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	log.Printf("[forensics] 已种子攻击现场还原 agent 与工具")
	return nil
}

// forensicsDigest 把快照 JSON 压成一份紧凑 Markdown 证据摘要。
// 目标：控制在 10–15KB，让模型一次读完就能写报告，不必再去读文件。
func forensicsDigest(raw json.RawMessage) string {
	var snap struct {
		Finding struct {
			ID       int64  `json:"id"`
			Name     string `json:"name"`
			Severity string `json:"severity"`
			Status   string `json:"status"`
			Summary  string `json:"summary"`
			Evidence string `json:"evidence"`
			Report   string `json:"report"`
			NodeID   *int64 `json:"node_id"`
			TaskID   *int64 `json:"task_id"`
			Worker   string `json:"worker"`
		} `json:"finding"`
		Assets []struct {
			Type      string `json:"type"`
			Domain    string `json:"domain"`
			IP        string `json:"ip"`
			Port      *int   `json:"port"`
			URL       string `json:"url"`
			AppName   string `json:"app_name"`
			PageTitle string `json:"page_title"`
		} `json:"assets"`
		Nodes []struct {
			ID      int64  `json:"id"`
			Type    string `json:"type"`
			State   string `json:"state"`
			Origin  string `json:"origin"`
			TS      string `json:"ts"`
			Summary string `json:"summary"`
		} `json:"lineage_nodes"`
		Acts []struct {
			ID      int64  `json:"id"`
			NodeID  *int64 `json:"node_id"`
			Worker  string `json:"worker"`
			Kind    string `json:"kind"`
			Tool    string `json:"tool"`
			IsError bool   `json:"is_error"`
			Summary string `json:"summary"`
			TS      string `json:"created_at"`
		} `json:"lineage_activities"`
		Constraints []struct {
			Kind string `json:"kind"`
			Text string `json:"text"`
		} `json:"constraints"`
	}
	if err := json.Unmarshal(raw, &snap); err != nil {
		return "（快照解析失败）"
	}
	var b strings.Builder
	f := snap.Finding
	fmt.Fprintf(&b, "# 漏洞 #%d %s\n", f.ID, f.Name)
	fmt.Fprintf(&b, "- 严重度：%s ｜ 状态：%s ｜ 发现者：%s\n", f.Severity, f.Status, orDash(f.Worker))
	if f.NodeID != nil {
		fmt.Fprintf(&b, "- 漏洞节点：#%d\n", *f.NodeID)
	}
	if f.TaskID != nil {
		fmt.Fprintf(&b, "- 所属任务：#%d\n", *f.TaskID)
	}
	if strings.TrimSpace(f.Summary) != "" {
		fmt.Fprintf(&b, "\n## 漏洞摘要\n%s\n", clip(f.Summary, 1200))
	}
	if strings.TrimSpace(f.Evidence) != "" {
		fmt.Fprintf(&b, "\n## 证据 / PoC\n```\n%s\n```\n", clip(f.Evidence, 1500))
	}
	if strings.TrimSpace(f.Report) != "" {
		fmt.Fprintf(&b, "\n## 原报告摘录\n%s\n", clip(f.Report, 2000))
	}
	if len(snap.Assets) > 0 {
		b.WriteString("\n## 关联资产\n")
		for i, a := range snap.Assets {
			if i >= 8 {
				break
			}
			label := firstNonEmpty(a.URL, a.Domain, a.IP, a.AppName, a.PageTitle, a.Type)
			fmt.Fprintf(&b, "- [%s] %s\n", a.Type, clip(label, 160))
		}
	}
	if len(snap.Nodes) > 0 {
		b.WriteString("\n## 祖先链路（起点 → 目标 → 意图 → 事实 → 漏洞）\n")
		for i, n := range snap.Nodes {
			if i >= 40 {
				break
			}
			fmt.Fprintf(&b, "- #%d [%s/%s] %s ｜ %s ｜ %s\n", n.ID, n.Type, n.State, orDash(n.Origin), clip(n.Summary, 150), shortTime(n.TS))
		}
	}
	if len(snap.Acts) > 0 {
		b.WriteString("\n## 关键执行活动（最近 40 条，倒序）\n")
		for i, a := range snap.Acts {
			if i >= 40 {
				break
			}
			errTag := ""
			if a.IsError {
				errTag = " ✕"
			}
			fmt.Fprintf(&b, "- #%d node=%s %s/%s%s %s ｜ %s\n", a.ID, idOrDash(a.NodeID), orDash(a.Worker), orDash(a.Kind), errTag, shortTime(a.TS), clip(a.Summary, 130))
		}
	}
	if len(snap.Constraints) > 0 {
		b.WriteString("\n## 任务约束\n")
		for i, c := range snap.Constraints {
			if i >= 12 {
				break
			}
			fmt.Fprintf(&b, "- %s：%s\n", c.Kind, clip(c.Text, 140))
		}
	}
	b.WriteString("\n（以上即全部可用证据；请直接撰写复盘报告，不要再去工作目录查找文件。）\n")
	return b.String()
}

func clip(s string, max int) string {
	s = strings.TrimSpace(strings.ReplaceAll(s, "\r", ""))
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "…"
}

func orDash(s string) string {
	if strings.TrimSpace(s) == "" {
		return "-"
	}
	return s
}

func idOrDash(id *int64) string {
	if id == nil {
		return "-"
	}
	return strconv.FormatInt(*id, 10)
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func shortTime(iso string) string {
	if len(iso) >= 16 {
		return iso[:16]
	}
	return iso
}
