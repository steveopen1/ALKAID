// finding_repro_generic.go：通用复现（任意漏洞类别）。
// 不再按 vulnclass 手写等价靶场：从漏洞自身的关联资产 URL 与报告/证据文本推导目标，
// 把「报告上下文」（复现步骤、请求、预期结果）作为 repro_hint.context 交给 Kali 桌面里的
// LLM 规划器，由它在桌面上自主选择端点/请求/payload 完成非破坏性复现。
package server

import (
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"artex/db"
)

var reproURLRe = regexp.MustCompile(`https?://[^\s"'<>()\[\]{}，。；、]+`)

// findingTarget 是从漏洞自身推导出的复现目标。
type findingTarget struct {
	Origin string   // 主目标（得分最高的 URL 的 scheme://host[:port]）
	URLs   []string // 候选 URL（按相关性排序，最多 12 个）
	Hosts  []string // allow_egress 主机名（最多 6 个）
}

func reproHostBlocked(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "" {
		return true
	}
	switch h {
	case "localhost", "127.0.0.1", "0.0.0.0", "::1", "example.com", "www.example.com",
		"w3.org", "www.w3.org", "schemas.xmlsoap.org", "jq.qq.com":
		return true
	}
	if strings.HasSuffix(h, ".example.com") || strings.HasSuffix(h, ".example") {
		return true
	}
	return false
}

func cleanReproURL(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.TrimRight(s, ".,;:)]}>'\"")
	return s
}

// deriveFindingTarget 汇总资产 URL（endpoint/service/app 加权）与报告/证据文本中的 URL，
// 按得分排序选出主目标与 allow_egress 主机列表。
func (s *Server) deriveFindingTarget(f *db.DBFinding) findingTarget {
	var out findingTarget
	if f == nil {
		return out
	}
	score := map[string]int{}
	var order []string
	add := func(raw string, weight int) {
		u := cleanReproURL(raw)
		if u == "" {
			return
		}
		pu, err := url.Parse(u)
		if err != nil || pu.Hostname() == "" || (pu.Scheme != "http" && pu.Scheme != "https") {
			return
		}
		if reproHostBlocked(pu.Hostname()) {
			return
		}
		if _, ok := score[u]; !ok {
			order = append(order, u)
		}
		score[u] += weight
	}
	// 1) 资产表 URL：endpoint > service > app
	if s.m != nil && s.m.pg != nil && len(f.AssetIDs) > 0 {
		if assets, err := s.m.pg.Assets().GetByIDs(f.AssetIDs); err == nil {
			prio := func(t string) int {
				switch strings.ToLower(t) {
				case "endpoint":
					return 5
				case "service":
					return 4
				case "app":
					return 3
				default:
					return 2
				}
			}
			for _, a := range assets {
				if a == nil || strings.TrimSpace(a.URL) == "" {
					continue
				}
				add(a.URL, prio(a.Type))
			}
		}
	}
	// 2) 报告 / 证据 / 摘要文本中的 URL（每次出现 +1）
	for _, text := range []string{f.Report, f.Evidence, f.Summary, string(f.Reproduction)} {
		if text == "" {
			continue
		}
		for _, m := range reproURLRe.FindAllString(text, -1) {
			add(m, 1)
		}
	}
	sort.SliceStable(order, func(i, j int) bool { return score[order[i]] > score[order[j]] })
	for i, u := range order {
		if i >= 12 {
			break
		}
		out.URLs = append(out.URLs, u)
	}
	if len(out.URLs) > 0 {
		if pu, err := url.Parse(out.URLs[0]); err == nil && pu.Host != "" {
			out.Origin = pu.Scheme + "://" + pu.Host
		}
	}
	seenHost := map[string]bool{}
	for _, u := range out.URLs {
		if pu, err := url.Parse(u); err == nil {
			h := pu.Hostname()
			if h != "" && !seenHost[h] {
				seenHost[h] = true
				out.Hosts = append(out.Hosts, h)
				if len(out.Hosts) >= 6 {
					break
				}
			}
		}
	}
	return out
}

// trimReproReport 去掉报告里与复现无关的长节（影响/根因/修复建议），保留概述、范围、复现步骤、证据、PoC。
func trimReproReport(rep string) string {
	lines := strings.Split(rep, "\n")
	var out []string
	skip := false
	for _, ln := range lines {
		t := strings.TrimSpace(ln)
		if strings.HasPrefix(t, "## ") || strings.HasPrefix(t, "# ") {
			h := strings.ToLower(strings.TrimLeft(t, "# "))
			skip = strings.Contains(h, "影响") || strings.Contains(h, "危害") ||
				strings.Contains(h, "根因") || strings.Contains(h, "修复") || strings.Contains(h, "建议") ||
				strings.Contains(h, "impact") || strings.Contains(h, "root cause") ||
				strings.Contains(h, "remediation") || strings.Contains(h, "recommendation")
		}
		if !skip {
			out = append(out, ln)
		}
	}
	joined := strings.TrimSpace(strings.Join(out, "\n"))
	if joined == "" {
		return rep
	}
	return joined
}

// 复现上下文预算（2026-12-19 放宽：证据通道 + 更长步骤/报告）。
const (
	reproCtxStepsLimit   = 12
	reproCtxStepReqCap   = 1500
	reproCtxStepExpCap   = 500
	reproCtxPrereqCap    = 1000
	reproCtxSummaryCap   = 1000
	reproCtxReportCap    = 12000
	reproCtxEvidenceCap  = 2500 // step_index 绑定的证据图注总预算
	reproCtxTrafficCap   = 4500 // 关联流量报文摘录总预算
	reproCtxTrafficItems = 3    // 最多带几条关联流量
)

// reproReportContext 把漏洞自身的复现要点汇总成一段文本，作为 LLM 规划器的复现上下文：
// 结构化复现步骤（entry_point / prerequisites / 每步 request+expected）+ 报告摘要摘录
// + 「复现与证据」Tab 的证据（step_index 绑定的截图图注 + 关联原始流量报文摘录）。
func (s *Server) reproReportContext(f *db.DBFinding) string {
	if f == nil {
		return ""
	}
	var b strings.Builder
	b.WriteString("Vulnerability class: " + f.VulnClass + "\n")
	if f.Name != "" {
		b.WriteString("Title: " + f.Name + "\n")
	}
	if f.Summary != "" {
		b.WriteString("Summary: " + trunc(f.Summary, reproCtxSummaryCap) + "\n")
	}
	raw := f.Reproduction
	if len(raw) == 0 && f.NodeID != nil && s.m != nil && s.m.pg != nil {
		if r, err := s.m.pg.GetFindingReproduction(*f.NodeID); err == nil {
			raw = r
		}
	}
	if len(raw) > 0 {
		var rp struct {
			EntryPoint    string   `json:"entry_point"`
			Prerequisites []string `json:"prerequisites"`
			Steps         []struct {
				Proves   string `json:"proves"`
				Request  string `json:"request"`
				Expected string `json:"expected"`
			} `json:"steps"`
		}
		if json.Unmarshal(raw, &rp) == nil {
			if rp.EntryPoint != "" {
				b.WriteString("Entry point: " + rp.EntryPoint + "\n")
			}
			if len(rp.Prerequisites) > 0 {
				b.WriteString("Prerequisites: " + trunc(strings.Join(rp.Prerequisites, "; "), reproCtxPrereqCap) + "\n")
			}
			for i, st := range rp.Steps {
				if i >= reproCtxStepsLimit {
					b.WriteString(fmt.Sprintf("(%d more steps omitted)\n", len(rp.Steps)-reproCtxStepsLimit))
					break
				}
				if strings.TrimSpace(st.Proves) != "" {
					b.WriteString(fmt.Sprintf("Step %d: %s\n", i+1, strings.TrimSpace(st.Proves)))
				}
				if strings.TrimSpace(st.Request) != "" {
					b.WriteString("  Request: " + trunc(strings.TrimSpace(st.Request), reproCtxStepReqCap) + "\n")
				}
				if strings.TrimSpace(st.Expected) != "" {
					b.WriteString("  Expected: " + trunc(strings.TrimSpace(st.Expected), reproCtxStepExpCap) + "\n")
				}
			}
		}
	}
	// 证据→上下文通道：finding 自身（node）上绑定的证据与关联流量。
	if f.NodeID != nil && s.m != nil && s.m.pg != nil {
		if evs, err := s.m.pg.ListFindingEvidence(*f.NodeID); err == nil && len(evs) > 0 {
			var eb strings.Builder
			for _, e := range evs {
				cap := strings.TrimSpace(e.Caption)
				if cap == "" {
					continue
				}
				line := fmt.Sprintf("  step %d screenshot evidence: %s\n", e.StepIndex, trunc(cap, 300))
				if eb.Len()+len(line) > reproCtxEvidenceCap {
					break
				}
				eb.WriteString(line)
			}
			b.WriteString(fmt.Sprintf("Evidence screenshots attached to the finding: %d (images are not shown to the planner; captions follow)\n", len(evs)))
			b.WriteString(eb.String())
		}
		if tr := s.m.Traffic(); tr != nil {
			if ids, err := s.m.pg.ListFindingTrafficIDs(*f.NodeID); err == nil && len(ids) > 0 {
				var tb strings.Builder
				shown := 0
				for _, id := range ids {
					if shown >= reproCtxTrafficItems {
						break
					}
					req, resp, gerr := tr.Get(id)
					if gerr != nil || (strings.TrimSpace(req) == "" && strings.TrimSpace(resp) == "") {
						continue
					}
					blk := fmt.Sprintf("--- traffic %s ---\nRequest:\n%s\nResponse:\n%s\n", id,
						trunc(strings.TrimSpace(req), 1500), trunc(strings.TrimSpace(resp), 800))
					if tb.Len()+len(blk) > reproCtxTrafficCap {
						break
					}
					tb.WriteString(blk)
					shown++
				}
				if tb.Len() > 0 {
					b.WriteString("Linked traffic exchanges captured for this finding (exact request/response; prefer the endpoint and payload shown here):\n")
					b.WriteString(tb.String())
				}
			}
		}
	}
	if rep := strings.TrimSpace(f.Report); rep != "" {
		b.WriteString("Report excerpt:\n" + trunc(trimReproReport(rep), reproCtxReportCap) + "\n")
	}
	return b.String()
}

// applySessionSetup 把「会话初始化脚本」并入事件 bootstrap.commands：
// 规划器动手前先在沙箱里执行（如登录取 cookie、建测试账号），用于需要登录态的复现。
func applySessionSetup(event map[string]any, cmds []string) {
	clean := make([]string, 0, len(cmds))
	for _, c := range cmds {
		if c = strings.TrimSpace(c); c != "" {
			clean = append(clean, c)
		}
	}
	if len(clean) == 0 {
		return
	}
	bs, _ := event["bootstrap"].(map[string]any)
	if bs == nil {
		bs = map[string]any{}
	}
	old, _ := bs["commands"].([]string)
	bs["commands"] = append(old, clean...)
	if _, ok := bs["command_timeout_s"]; !ok {
		bs["command_timeout_s"] = 30
	}
	event["bootstrap"] = bs
}

func reproClassCWE(class string) string {
	c := strings.ToLower(class)
	switch {
	case strings.Contains(c, "xss"):
		return "CWE-79"
	case strings.Contains(c, "ssrf"):
		return "CWE-918"
	case strings.Contains(c, "sql"):
		return "CWE-89"
	case strings.Contains(c, "rce") || strings.Contains(c, "command"):
		return "CWE-78"
	case strings.Contains(c, "file_upload") || strings.Contains(c, "file_write"):
		return "CWE-434"
	case strings.Contains(c, "path_traversal") || strings.Contains(c, "lfi"):
		return "CWE-22"
	case strings.Contains(c, "info_leak"):
		return "CWE-200"
	case strings.Contains(c, "logic"):
		return "CWE-840"
	case strings.Contains(c, "csrf"):
		return "CWE-352"
	case strings.Contains(c, "auth"):
		return "CWE-287"
	default:
		return "CWE-Other"
	}
}

// reproGoalStyle 读取 settings.repro.goal_style：
//   - "legacy"：旧的按漏洞类别模板（每类固定提示 Chromium/终端动作）；
//   - 其它或缺省："general" 通用数据包复现提示词（Burp / 终端脚本 / 浏览器按步骤所需自选，需可视化漏洞危害）。
func (s *Server) reproGoalStyle() string {
	if s != nil && s.m != nil && s.m.pg != nil {
		if v, ok, _ := s.m.pg.GetSetting("repro.goal_style"); ok && strings.EqualFold(strings.TrimSpace(v), "legacy") {
			return "legacy"
		}
	}
	return "general"
}

// genericReproGoal 生成通用复现指引（非破坏性）：要求按报告上下文在沙箱桌面自主复现。
// style=general（默认）：「对 xxx 进行漏洞复现，可通过 Burp/终端（编写脚本后在终端运行）/浏览器等其他工具，
// 具体看漏洞步骤所需；需可视化显示出漏洞危害」；style=legacy：旧的按类别模板。
func genericReproGoal(f *db.DBFinding, target, customGoal, style string) (goal string, criteria []string, cwe string) {
	class := strings.ToLower(f.VulnClass)
	cwe = reproClassCWE(class)
	if customGoal != "" {
		return customGoal, []string{"the final screenshot captures the proof described in the goal"}, cwe
	}
	var hint string
	switch {
	case strings.Contains(class, "xss"):
		hint = "Open the vulnerable URL with the payload from the report in Chromium so the injected script runs visibly (e.g. an alert(document.domain) dialog), and keep the proof on screen in the final screenshot."
		criteria = []string{"the final screenshot shows the JavaScript alert / injected script executing in the browser"}
	case strings.Contains(class, "info_leak") || strings.Contains(class, "ssrf"):
		hint = "Request the unauthenticated endpoint/URL from the report (in Chromium, Burp Repeater or via curl in a terminal) and show the leaked internal data in the final screenshot."
		criteria = []string{"the final screenshot shows the sensitive/internal data returned by the unauthenticated request"}
	case strings.Contains(class, "file_upload") || strings.Contains(class, "file_write") || strings.Contains(class, "path_traversal"):
		hint = "Demonstrate the unauthorized write/traversal with the smallest benign proof: write only a harmless plain-text marker file (a unique random name), read it back to confirm, and clean it up if possible. Never write webshells, executables or overwrite existing site files."
		criteria = []string{"the final screenshot shows the benign marker file written via the vulnerable endpoint and read back"}
	case strings.Contains(class, "logic"):
		hint = "Reproduce the logic flaw with the minimum number of non-destructive requests that shows the difference described in the report; never trigger account lockouts or mass attempts."
		criteria = []string{"the final screenshot shows the observable difference proving the logic flaw"}
	default:
		hint = "Follow the report's reproduction steps and visibly demonstrate the reported issue."
		criteria = []string{"the final screenshot visibly demonstrates the reported vulnerability"}
	}
	if style != "legacy" {
		// 通用提示词：数据包类复现为主，工具按漏洞步骤自选，必须把危害可视化留在最终截图上。
		goal = "对「" + f.Name + "」进行漏洞复现，目标 " + target + "。复现过程以数据包类操作为主：按下方复现上下文（漏洞报告中的端点、请求数据包、payload 与预期证据）操作，可通过 Burp Suite、终端（编写脚本后在终端运行）、浏览器或其他工具，具体看漏洞步骤所需，选最短路径。\n" +
			"需可视化显示出漏洞危害：把能证明危害的响应/数据（例如泄露的敏感数据、命令回显、越权读到的记录、脚本执行效果等）清楚留在最终截图里。\n" +
			"非破坏性：只读观察优先；不得修改或删除数据，不得写入 webshell 或可执行文件，不得撞库、批量尝试账号或大规模探测。\n" +
			"仅在最终截图清楚展示了漏洞危害时才报告 verdict=reproduced；否则报告 not_reproduced 或 inconclusive 并说明原因。"
		return goal, criteria, cwe
	}
	goal = "Reproduce the reported vulnerability (" + f.Name + ") against " + target + " inside the Kali Linux desktop, using the reproduction context below (the finding report: vulnerable endpoint, exact request/payload, expected evidence). " +
		"Pick the shortest sequence that visibly demonstrates the issue and prefer visible desktop actions so a human watching the live stream can follow: launch Chromium / Burp Suite / a terminal on the desktop. " + hint + " " +
		"Non-destructive only: read-only observation is preferred; never modify or delete data, never lock or mass-probe accounts, never write webshells or executable files. " +
		"Report verdict=reproduced only when the final screenshot clearly shows the proof; otherwise report not_reproduced or inconclusive with the reason."
	return goal, criteria, cwe
}

// buildGenericReproEvent 为任意漏洞构造通用复现事件。
func (s *Server) buildGenericReproEvent(f *db.DBFinding, tg findingTarget, customGoal, eventID, callbackURL, template string) (map[string]any, error) {
	u, err := url.Parse(tg.Origin)
	if err != nil || u.Host == "" {
		return nil, fmt.Errorf("无法从该漏洞推导有效目标 URL，请用「真实目标复现」手动填写目标")
	}
	goal, criteria, cwe := genericReproGoal(f, tg.Origin, customGoal, s.reproGoalStyle())
	severity := strings.ToLower(f.Severity)
	switch severity {
	case "info", "low", "medium", "high", "critical":
	default:
		severity = "medium"
	}
	port := u.Port()
	if port == "" {
		if u.Scheme == "https" {
			port = "443"
		} else {
			port = "80"
		}
	}
	egress := tg.Hosts
	if len(egress) == 0 {
		egress = []string{u.Hostname()}
	}
	return map[string]any{
		"schema":      "artex.vuln.found/v1",
		"event_id":    eventID,
		"occurred_at": time.Now().UTC().Format("2006-01-02T15:04:05Z"),
		"trace_id":    fmt.Sprintf("alkaid-finding-%d-generic", f.ID),
		"target": map[string]any{
			"asset_id": fmt.Sprintf("alkaid-finding-%d", f.ID),
			"url":      tg.Origin, "ip": u.Hostname(), "port": port,
			"protocol": u.Scheme, "scope_id": "authorized-task-scope",
		},
		"vulnerability": map[string]any{
			"title": f.Name, "cwe": cwe, "severity": severity,
			"summary": f.Summary + "\n\n[repro-platform] 通用复现：在 Kali 桌面内对漏洞自身目标做非破坏性复现；端点、请求与 payload 见 repro_hint.context（报告上下文）。",
		},
		"evidence": []map[string]any{{
			"kind": "platform_finding", "ref": fmt.Sprintf("alkaid:findings/%d", f.ID), "note": f.Name,
		}},
		"repro_hint": map[string]any{
			"goal":             goal,
			"preconditions":    []string{"目标属于已授权的任务范围：" + tg.Origin},
			"success_criteria": criteria,
			"context":          s.reproReportContext(f),
		},
		"callback": map[string]any{
			"url":     callbackURL,
			"headers": map[string]string{"X-Platform-Finding": fmt.Sprintf("%d", f.ID)},
		},
		"policy": map[string]any{
			// ComputerAgent 的每个 step 通常是一个动作（旧 planner 一步可含多个动作），
			// 因此步数预算给到 60（约 2×），超时 1200s。
			"max_steps": 60, "timeout_s": 1200, "require_approval": false,
			"allow_egress": egress, "keep_sandbox_s": 0, "viewers": []string{"user:demo"},
			"template": reproTemplateName(template), "record": true, "record_fps": 8,
		},
	}, nil
}
