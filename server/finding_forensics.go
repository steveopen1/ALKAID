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
	"log"
	"net/http"
	"slices"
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
				// snapshot 直接展开到顶层，模型读起来更直接（无需二次解包）。
				return jsonResult(map[string]any{"forensics": item, "snapshot": item.Snapshot})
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
