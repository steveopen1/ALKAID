// finding_repro_agent.go：漏洞复现 Agent（reproducer）——自定义 agent、工具集、种子与统一触发入口。
//
// 设计对齐「报告撰写」(reporter) 与「漏洞复测」(retester)：
//   - Agent 身份：agents 表里一条自定义 agent（key=reproducer），提示词正文在 prompts/reproducer.md；
//   - 会话即一次复现：CreateFindingReproConversation 建会话+作业行，runConversation 驱动；
//   - 工具（绑定到 reproducer）：
//     get_finding_repro_context     读取本会话关联漏洞、推导目标、复现上下文与请求参数
//     start_finding_repro_run       组事件→POST 网关→回填 run_id（一会话只允许一次）
//     get_finding_repro_run_status  等待/读取 run 终态
//     record_finding_repro_result   保存 Agent 结论（verdict/summary/notes）
//   - 触发：StartFindingRepro(findingID, trigger, opts) 是唯一入口。当前手动触发是
//     POST /api/findings/{id}/repro（trigger=manual）；未来接入自动触发器（finding 入库/确认、
//     定时、外部 webhook 等）只需在同一入口传不同的 trigger 字符串与 opts，不必改执行面。
package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"artex/agent"
	"artex/db"
	"artex/intercept"
	actool "norma/tool"
)

// reproStartError 携带 HTTP 状态码的触发错误（HTTP handler 与调用方据此映射响应）。
type reproStartError struct {
	code int
	msg  string
}

func (e *reproStartError) Error() string { return e.msg }

func reproErr(code int, msg string) error { return &reproStartError{code: code, msg: msg} }

// findingReproToolNames 是 reproducer 必须启用的工具清单（种子与触发前校验共用）。
func findingReproToolNames() []string {
	return []string{
		"get_finding_repro_context",
		"start_finding_repro_run",
		"get_finding_repro_run_status",
		"record_finding_repro_result",
	}
}

// StartFindingRepro 是「漏洞复现 Agent」的唯一触发入口。
//   - trigger：触发来源（"manual" = 漏洞详情面板/接口；未来自动触发器可用 "auto:finding_recorded" 等）；
//   - opts：本次请求参数（mode/target_url/goal/authorized/template/session_setup…），原样交给 Agent。
//
// 同一漏洞已有活跃作业（queued/running）时幂等返回既有作业（created=false，不会起新会话）。
func (s *Server) StartFindingRepro(findingID int64, trigger string, opts map[string]any) (*db.FindingReproJob, bool, error) {
	pg := s.m.pg
	if pg == nil {
		return nil, false, reproErr(http.StatusServiceUnavailable, "数据源未就绪")
	}
	if !s.reproEnabled() {
		return nil, false, reproErr(http.StatusConflict, "桌面复现未配置（缺少 repro.api_key）")
	}
	f, err := pg.GetFinding(findingID)
	if err != nil {
		return nil, false, err
	}
	if f == nil {
		return nil, false, reproErr(http.StatusNotFound, "漏洞不存在")
	}
	a, err := pg.GetAgentByKey(db.FindingReproAgentKey)
	if err != nil {
		return nil, false, err
	}
	if a == nil || !a.Enabled {
		return nil, false, reproErr(http.StatusConflict, "漏洞复现 Agent 不存在或未启用，请在 Agent 管理中配置 reproducer")
	}
	for _, key := range findingReproToolNames() {
		t, err := pg.GetTool(key)
		if err != nil {
			return nil, false, err
		}
		if t == nil || !t.Enabled || !toolBoundToAgent(t, a.Key) {
			return nil, false, reproErr(http.StatusConflict, "请为复现 Agent 启用并绑定工具："+key)
		}
	}
	if s.resolveChatAgent(&db.Conversation{AgentKey: a.Key}) == nil {
		return nil, false, reproErr(http.StatusServiceUnavailable, s.chatUnavailableReason())
	}
	if s.ctx.Err() != nil {
		return nil, false, reproErr(http.StatusServiceUnavailable, "服务正在停止")
	}
	var optsRaw json.RawMessage
	if len(opts) > 0 {
		if b, err := json.Marshal(opts); err == nil && len(b) <= 16<<10 {
			optsRaw = b
		}
	}
	job, conv, created, err := pg.CreateFindingReproConversation(s.ctx, findingID, trigger, optsRaw)
	if err != nil {
		return nil, false, err
	}
	if created && conv != nil {
		busyKey := s.convBusyKey(conv.ID)
		s.chatMu.Lock()
		s.chatBusy[busyKey] = true
		s.chatMu.Unlock()
		msg := db.FindingReproInitialMessage(findingID, trigger, optsRaw)
		s.runConversation(conv, msg, busyKey)
		log.Printf("[repro-agent] 触发：finding #%d job #%d conv #%d trigger=%s opts=%s", findingID, job.ID, conv.ID, trigger, trunc(string(optsRaw), 300))
	}
	return job, created, nil
}

// toolBoundToAgent 判断工具是否已绑定到该 agent（tools.agents 列表）。
func toolBoundToAgent(t *db.Tool, agentKey string) bool {
	for _, k := range t.Agents {
		if k == agentKey {
			return true
		}
	}
	return false
}

// seedFindingReproducer 幂等播种 reproducer agent、它的提示词与工具绑定（对齐 seedFindingRetester）。
// 播种后用户对 agent 的编辑/停用保留；已有同名 key 时不覆盖。
func (s *Server) seedFindingReproducer() error {
	for _, t := range s.findingReproTools() {
		schema, _ := json.Marshal(t.InputSchema())
		bindings, _ := json.Marshal([]string{db.FindingReproAgentKey})
		if err := s.m.pg.SeedTool(t.Name(), t.Description(), schema, bindings); err != nil {
			return err
		}
	}
	const flag = "finding_reproducer_seed_v1"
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
		VALUES ($1,'漏洞复现','从漏洞详情手动触发或由触发器发起，在隔离桌面里复现漏洞并记录结论。','assistant',false,true)
		ON CONFLICT (key) DO NOTHING RETURNING id`, db.FindingReproAgentKey).Scan(&id)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if id > 0 {
		var pid int64
		if err = tx.QueryRow(`INSERT INTO agent_prompts(agent_id,version,template_text,note,updated_by)
			VALUES ($1,1,$2,'内置默认','system') RETURNING id`, id, agent.ReproducerDefaultPrompt).Scan(&pid); err != nil {
			return err
		}
		if _, err = tx.Exec(`UPDATE agents SET current_prompt_id=$1 WHERE id=$2`, pid, id); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(`INSERT INTO settings(key,value) VALUES ($1,'true') ON CONFLICT(key) DO UPDATE SET value='true'`, flag); err != nil {
		return err
	}
	return tx.Commit()
}

// findingReproStartDesc 是 start_finding_repro_run 的工具说明（同时用于存量库描述刷新迁移）。
// 只描述 generic（默认）与显式传入 mode=real 的透传，不再提 replica。
const findingReproStartDesc = "为当前复现会话启动一次隔离桌面复现（一个会话只允许一次）。默认用 generic：对漏洞自身目标做通用复现，服务端从漏洞资产与报告推导目标；仅当请求参数显式给出 mode=real、target_url 且 authorized=true 时，把 mode=real 原样传入，不要自行编造 target_url。可把请求参数里的 template、goal、session_setup（沙箱内先于规划器执行的 shell 命令，如登录取 cookie）原样传入。返回 run_id。"

// --------------------------------------------------------------------------- 工具集

func (s *Server) findingReproTools() []actool.CoreTool {
	return []actool.CoreTool{
		roTool("get_finding_repro_context",
			"读取当前复现会话关联的漏洞、推导目标、复现上下文（报告/复现步骤/证据）、本次请求参数与历史复现记录。无参数；只能读取本会话。",
			objSchema(map[string]any{}), func(ctx context.Context, _ json.RawMessage) (actool.Result, error) {
				pg := s.m.pg
				convID := intercept.ConvIDFromContext(ctx)
				job, err := pg.FindingReproJobForConversation(ctx, convID)
				if err != nil {
					return actool.Errorf(err.Error()), nil
				}
				if job == nil {
					return actool.Errorf("当前会话未关联复现记录，请从漏洞详情发起复现"), nil
				}
				f, err := pg.GetFinding(job.FindingID)
				if err != nil {
					return actool.Errorf(err.Error()), nil
				}
				if f == nil {
					return actool.Errorf("漏洞不存在"), nil
				}
				tg := s.deriveFindingTarget(f)
				opts := map[string]any{}
				if len(job.Options) > 0 {
					_ = json.Unmarshal(job.Options, &opts)
				}
				hist := make([]map[string]any, 0, 6)
				if jobs, err := pg.ListFindingReproJobs(ctx, job.FindingID); err == nil {
					for i, j := range jobs {
						if i >= 6 {
							break
						}
						hist = append(hist, map[string]any{
							"job_id": j.ID, "trigger": j.Trigger, "status": j.Status, "verdict": j.Verdict,
							"agent_verdict": j.AgentVerdict, "run_id": j.RunID,
							"summary": trunc(j.Summary, 300), "created_at": j.CreatedAt,
						})
					}
				}
				return jsonResult(map[string]any{
					"job": map[string]any{"id": job.ID, "finding_id": job.FindingID, "trigger": job.Trigger, "status": job.Status, "run_id": job.RunID, "mode": job.Mode},
					"finding": map[string]any{
						"id": f.ID, "name": f.Name, "vulnclass": f.VulnClass, "severity": f.Severity,
						"status": f.Status, "summary": trunc(f.Summary, 2000),
					},
					"target":          map[string]any{"origin": tg.Origin, "urls": tg.URLs, "hosts": tg.Hosts, "can_generic": tg.Origin != ""},
					"request_options": opts,
					"repro_context":   trunc(s.reproReportContext(f), 16000),
					"defaults":        map[string]any{"mode": "generic", "template": "default", "max_steps": 60, "timeout_s": 1200},
					"history":         hist,
				})
			}),

		wrTool("start_finding_repro_run",
			findingReproStartDesc,
			objSchema(map[string]any{
				"mode":          map[string]any{"type": "string", "enum": []string{"generic", "real", "replica"}},
				"target_url":    strParam("real 模式的目标基础 URL（带授权时必填）"),
				"goal":          strParam("可选：自定义复现目标文案"),
				"template":      strParam("可选：沙箱模板名（缺省 default）"),
				"session_setup": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "可选：沙箱内、规划器动手前执行的 shell 命令（如登录取 cookie）"},
			}, "mode"),
			func(ctx context.Context, in json.RawMessage) (actool.Result, error) {
				var a struct {
					Mode         string   `json:"mode"`
					TargetURL    string   `json:"target_url"`
					Goal         string   `json:"goal"`
					Template     string   `json:"template"`
					SessionSetup []string `json:"session_setup"`
				}
				if err := json.Unmarshal(in, &a); err != nil {
					return actool.Errorf(err.Error()), nil
				}
				pg := s.m.pg
				convID := intercept.ConvIDFromContext(ctx)
				job, err := pg.FindingReproJobForConversation(ctx, convID)
				if err != nil {
					return actool.Errorf(err.Error()), nil
				}
				if job == nil {
					return actool.Errorf("当前会话未关联复现记录，请从漏洞详情发起复现"), nil
				}
				if strings.TrimSpace(job.RunID) != "" {
					return actool.Errorf(fmt.Sprintf("本次复现会话已启动过 run（run_id=%s），不能重复启动；请用 get_finding_repro_run_status 查看结果", job.RunID)), nil
				}
				if !s.reproEnabled() {
					return actool.Errorf("桌面复现未配置（缺少 repro.api_key）"), nil
				}
				f, err := pg.GetFinding(job.FindingID)
				if err != nil || f == nil {
					return actool.Errorf("漏洞不存在或读取失败"), nil
				}
				opts := map[string]any{}
				if len(job.Options) > 0 {
					_ = json.Unmarshal(job.Options, &opts)
				}
				pick := func(arg, key string) string {
					if v := strings.TrimSpace(arg); v != "" {
						return v
					}
					if v, ok := opts[key].(string); ok {
						return strings.TrimSpace(v)
					}
					return ""
				}
				mode := strings.ToLower(pick(a.Mode, "mode"))
				if mode == "" {
					mode = "generic"
				}
				rt := realTargetRequest{
					Mode:       mode,
					TargetURL:  pick(a.TargetURL, "target_url"),
					PayloadURL: pick("", "payload_url"),
					Goal:       pick(a.Goal, "goal"),
					Template:   pick(a.Template, "template"),
				}
				if len(a.SessionSetup) > 0 {
					rt.SessionSetup = a.SessionSetup
				} else if ss, ok := opts["session_setup"].([]any); ok {
					for _, it := range ss {
						if sv, ok := it.(string); ok && strings.TrimSpace(sv) != "" {
							rt.SessionSetup = append(rt.SessionSetup, sv)
						}
					}
				}
				auth, _ := opts["authorized"].(bool)
				cfg := s.reproConfig()
				callbackURL := fmt.Sprintf("http://%s/api/repro/callback", "127.0.0.1:9787")
				if cb, ok, _ := pg.GetSetting("repro.callback_url"); ok && strings.TrimSpace(cb) != "" {
					callbackURL = strings.TrimSpace(cb)
				}
				eventID := fmt.Sprintf("alkaid-repro-%d-%d", job.FindingID, time.Now().UnixNano())
				var event map[string]any
				switch mode {
				case "real":
					if rt.TargetURL == "" {
						return actool.Errorf("real 模式需要 target_url；没有明确目标时请用 generic"), nil
					}
					if !auth {
						return actool.Errorf("real 模式需要请求参数中的显式授权（authorized=true）；没有授权请用 generic"), nil
					}
					rt.Authorized = true
					event, err = s.buildRealTargetEvent(f, rt, eventID, callbackURL)
				case "replica":
					event, err = s.buildReproEvent(f, eventID, callbackURL, rt.Template)
				case "generic":
					tg := s.deriveFindingTarget(f)
					if tg.Origin == "" {
						if _, _, _, ok := reproHarness(f); ok {
							mode = "replica"
							event, err = s.buildReproEvent(f, eventID, callbackURL, rt.Template)
						} else {
							return actool.Errorf("未能从该漏洞推导目标 URL（资产与报告均无 URL）；请改用 real 模式并给出 target_url（需请求参数含 authorized=true）"), nil
						}
					} else {
						event, err = s.buildGenericReproEvent(f, tg, rt.Goal, eventID, callbackURL, rt.Template)
					}
				default:
					return actool.Errorf("mode 必须为 generic / real"), nil
				}
				if err != nil {
					return actool.Errorf(err.Error()), nil
				}
				if event != nil && len(rt.SessionSetup) > 0 {
					applySessionSetup(event, rt.SessionSetup)
				}
				// 排障日志：复现上下文规模与证据通道命中情况（沿用 §13.22 口径）。
				if event != nil {
					if hint, _ := event["repro_hint"].(map[string]any); hint != nil {
						if c, _ := hint["context"].(string); c != "" {
							log.Printf("[repro-agent] finding %d job %d mode=%s context=%d chars evidence=%v traffic=%v session_setup=%d",
								job.FindingID, job.ID, mode, len(c),
								strings.Contains(c, "Evidence screenshots attached"),
								strings.Contains(c, "Linked traffic exchanges captured"),
								len(rt.SessionSetup))
						}
					}
				}
				body, _ := json.Marshal(event)
				req, _ := http.NewRequestWithContext(ctx, "POST", cfg.GatewayURL+"/api/v1/vulns", bytes.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("X-API-Key", cfg.APIKey)
				resp, err := (&http.Client{Timeout: 20 * time.Second}).Do(req)
				if err != nil {
					_ = pg.MarkReproJobError(ctx, job.ID, "网关不可达: "+err.Error())
					return actool.Errorf("复现网关不可达: " + err.Error()), nil
				}
				defer resp.Body.Close()
				raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
				if resp.StatusCode != 200 && resp.StatusCode != 202 {
					_ = pg.MarkReproJobError(ctx, job.ID, fmt.Sprintf("网关拒绝 HTTP %d: %s", resp.StatusCode, trunc(string(raw), 200)))
					return actool.Errorf(fmt.Sprintf("复现网关拒绝事件: HTTP %d %s", resp.StatusCode, trunc(string(raw), 200))), nil
				}
				var accepted struct {
					RunID string `json:"run_id"`
				}
				_ = json.Unmarshal(raw, &accepted)
				if accepted.RunID == "" {
					_ = pg.MarkReproJobError(ctx, job.ID, "网关未返回 run_id")
					return actool.Errorf("复现网关未返回 run_id"), nil
				}
				if err := pg.SetFindingReproJobRunByConversation(ctx, convID, accepted.RunID, eventID, mode); err != nil {
					return actool.Errorf(err.Error()), nil
				}
				return jsonResult(map[string]any{
					"run_id": accepted.RunID, "status": "running", "mode": mode,
					"note": "已启动。请调用 get_finding_repro_run_status(wait_s=60) 等待终态（queued/running 之外）。",
				})
			}),

		roTool("get_finding_repro_run_status",
			"读取当前复现会话 run 的状态；wait_s>0 时最多等待这么多秒直到终态（status 不再是 queued/running）。返回 status/verdict/summary/error/confidence/步数/录屏时长等。",
			objSchema(map[string]any{
				"wait_s": map[string]any{"type": "integer", "description": "可选：等待秒数 0-90（默认 0）"},
			}),
			func(ctx context.Context, in json.RawMessage) (actool.Result, error) {
				var a struct {
					WaitS int `json:"wait_s"`
				}
				if len(in) > 0 {
					_ = json.Unmarshal(in, &a)
				}
				wait := a.WaitS
				if wait < 0 {
					wait = 0
				}
				if wait > 90 {
					wait = 90
				}
				convID := intercept.ConvIDFromContext(ctx)
				deadline := time.Now().Add(time.Duration(wait) * time.Second)
				for {
					job, err := s.m.pg.FindingReproJobForConversation(ctx, convID)
					if err != nil {
						return actool.Errorf(err.Error()), nil
					}
					if job == nil {
						return actool.Errorf("当前会话未关联复现记录，请从漏洞详情发起复现"), nil
					}
					if strings.TrimSpace(job.RunID) == "" {
						return jsonResult(map[string]any{
							"job_id": job.ID, "run_id": "", "status": job.Status, "active": false,
							"note": "尚未启动 run：请先调用 start_finding_repro_run",
						})
					}
					active := job.Status == "queued" || job.Status == "running"
					if !active || !time.Now().Before(deadline) || ctx.Err() != nil {
						out := map[string]any{
							"job_id": job.ID, "run_id": job.RunID, "status": job.Status, "verdict": job.Verdict,
							"summary": job.Summary, "error": job.Error, "confidence": job.Confidence,
							"recording_duration_s": job.RecordingDurationS, "finished_at": job.FinishedAt,
							"agent_verdict": job.AgentVerdict, "active": active,
						}
						if len(job.Result) > 0 {
							var res struct {
								Steps []json.RawMessage `json:"steps"`
							}
							if json.Unmarshal(job.Result, &res) == nil {
								out["steps"] = len(res.Steps)
							}
						}
						return jsonResult(out)
					}
					select {
					case <-ctx.Done():
						return actool.Errorf("会话已取消"), nil
					case <-time.After(3 * time.Second):
					}
				}
			}),

		wrTool("record_finding_repro_result",
			"为当前复现会话保存唯一结论。verdict 必须与本次 run 一致（reproduced / not_reproduced / inconclusive / error）；summary 一句话说明最终截图证明了什么；notes 用 Markdown 记录模式/工具/关键请求或载荷/依据/遗留问题。",
			objSchema(map[string]any{
				"verdict": map[string]any{"type": "string", "enum": []string{"reproduced", "not_reproduced", "inconclusive", "error"}},
				"summary": strParam("本次复现结论摘要（简短，一句话）"),
				"notes":   strParam("Markdown：复现方式、关键请求/命令/载荷、结果依据、遗留问题"),
			}, "verdict", "summary", "notes"),
			func(ctx context.Context, in json.RawMessage) (actool.Result, error) {
				var a struct {
					Verdict string `json:"verdict"`
					Summary string `json:"summary"`
					Notes   string `json:"notes"`
				}
				if err := json.Unmarshal(in, &a); err != nil {
					return actool.Errorf(err.Error()), nil
				}
				convID := intercept.ConvIDFromContext(ctx)
				v := strings.ToLower(strings.TrimSpace(a.Verdict))
				if err := s.m.pg.RecordFindingReproAgentResult(ctx, convID, v, a.Summary, a.Notes); err != nil {
					return actool.Errorf(err.Error()), nil
				}
				return jsonResult(map[string]any{"saved": true, "verdict": v})
			}),
	}
}
