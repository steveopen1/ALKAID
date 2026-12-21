// finding_repro.go：漏洞桌面复现的外挂式接入（路线 C/A 混合的最小垂直切片）。
// 执行面在外部 repro-platform（Cua 桌面沙箱 + LLM 规划器 + 录屏），本文件只做：
//
//	发起（组事件 → POST 网关）/ 状态查询 / HMAC 回调收敛 / 轮询兜底 /
//	录屏与实时桌面的同源代理（浏览器经 ALKAID :9787 访问，网关 :18080 不对外）。
//
// 低耦合：跨栈只认 JSON 契约 + HMAC；配置存 settings 表，不改 svc.sh 环境白名单。
package server

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"artex/db"

	"github.com/gorilla/websocket"
)

const (
	reproSettingGatewayURL     = "repro.gateway_url"
	reproSettingAPIKey         = "repro.api_key"
	reproSettingCallbackSecret = "repro.callback_secret"
	// reproSettingWriteEvidence 置 "1"/"true" 时，复现截图回写为漏洞原生证据（默认关闭）。
	reproSettingWriteEvidence = "repro.write_evidence"
	reproDefaultGatewayURL    = "http://127.0.0.1:18080"
	reproPollTick             = 4 * time.Second
)

type reproConfig struct {
	GatewayURL     string
	APIKey         string
	CallbackSecret string
}

func (s *Server) reproConfig() reproConfig {
	cfg := reproConfig{GatewayURL: reproDefaultGatewayURL}
	pg := s.m.pg
	if pg == nil {
		return cfg
	}
	if v, ok, _ := pg.GetSetting(reproSettingGatewayURL); ok && v != "" {
		cfg.GatewayURL = strings.TrimRight(v, "/")
	}
	cfg.APIKey, _, _ = pg.GetSetting(reproSettingAPIKey)
	cfg.CallbackSecret, _, _ = pg.GetSetting(reproSettingCallbackSecret)
	return cfg
}

func (s *Server) reproEnabled() bool {
	c := s.reproConfig()
	return c.APIKey != ""
}

// --------------------------------------------------------------------------- harness / event

// vdphoneXSSReplica 是 finding #473（vdphone 登录接口反射型 XSS）的最小等价靶场。
// 保留报告记录的成因（username 未转义回显进 text/html 的 JSON 体），SM2 解密以明文参数替代。
const vdphoneXSSReplica = `#!/usr/bin/env python3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
PORT = 8899
LOGIN_PAGE = "<!doctype html><html><head><meta charset=utf-8><title>vdphone login (replica)</title></head><body><h3>vdphone login - minimal replica</h3><p>GET/POST /login/login.do?username=&lt;plaintext&gt;&amp;pwd=x</p></body></html>"
class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        data = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html;charset=UTF-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/login/index.jsp":
            return self._send(200, LOGIN_PAGE)
        if parsed.path != "/login/login.do":
            return self._send(404, "not found")
        params = parse_qs(parsed.query, keep_blank_values=True)
        username = (params.get("username") or [""])[0]
        self._send(200, '{"username":"%s","sstatus":"no"}' % username)
    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length).decode("utf-8", "replace")
        self.path = self.path.split("?", 1)[0] + "?" + raw
        return self.do_GET()
    def log_message(self, *args):
        pass
if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
`

const reproPayloadURL = "http://127.0.0.1:8899/login/login.do?username=%3Cimg%20src%3Dx%20onerror%3Dalert(document.domain)%3E&pwd=x&yan="

// reproHarness 返回漏洞对应的等价靶场 bootstrap 与目标文案；无匹配返回 ok=false。
func reproHarness(f *db.DBFinding) (bootstrap map[string]any, goal string, criteria []string, ok bool) {
	text := strings.ToLower(f.VulnClass + " " + f.Name + " " + f.Summary)
	if strings.Contains(text, "xss") && (strings.Contains(text, "vdphone") || strings.Contains(text, "login.do")) {
		bootstrap = map[string]any{
			"files": []map[string]any{{
				"path":        "/tmp/replica_vdphone.py",
				"content_b64": base64.StdEncoding.EncodeToString([]byte(vdphoneXSSReplica)),
			}},
			"commands":          []string{"setsid -f python3 /tmp/replica_vdphone.py > /tmp/replica_vdphone.log 2>&1 < /dev/null"},
			"command_timeout_s": 20,
			"ready_cmd":         "python3 -c 'import urllib.request,sys; sys.exit(0 if urllib.request.urlopen(\"http://127.0.0.1:8899/login/index.jsp\", timeout=3).status == 200 else 1)'",
			"ready_timeout_s":   15,
		}
		goal = "In Chromium, open the reflected-XSS payload URL " + reproPayloadURL + " . The replica echoes the username parameter unescaped in a JSON body served as Content-Type text/html, so Chromium parses <img src=x onerror=alert(document.domain)> and fires alert(127.0.0.1). Keep the JavaScript alert dialog visible in the final screenshot and report verdict=reproduced. Prefer visible GUI actions: {\"type\":\"tool\",\"tool\":\"chromium\"} then key \"ctrl+l\", type the full URL, key \"Return\"."
		criteria = []string{
			"Chromium shows a JavaScript alert dialog whose message is 127.0.0.1 (document.domain)",
			"the final screenshot captures the alert dialog",
		}
		return bootstrap, goal, criteria, true
	}
	return nil, "", nil, false
}

func (s *Server) buildReproEvent(f *db.DBFinding, eventID, callbackURL, template string) (map[string]any, error) {
	bootstrap, goal, criteria, ok := reproHarness(f)
	if !ok {
		return nil, fmt.Errorf("该漏洞类别暂无等价靶场 harness，无法发起桌面复现")
	}
	severity := strings.ToLower(f.Severity)
	switch severity {
	case "info", "low", "medium", "high", "critical":
	default:
		severity = "medium"
	}
	summary := f.Summary + "\n\n[repro-platform] 原目标不在沙箱可达范围（沙箱无出网）且不被访问；event.bootstrap 在沙箱内启动依据报告构造的最小等价靶场。"
	return map[string]any{
		"schema":      "artex.vuln.found/v1",
		"event_id":    eventID,
		"occurred_at": time.Now().UTC().Format("2006-01-02T15:04:05Z"),
		"trace_id":    fmt.Sprintf("alkaid-finding-%d", f.ID),
		"target": map[string]any{
			"asset_id": fmt.Sprintf("alkaid-finding-%d", f.ID),
			"url":      reproPayloadURL, "ip": "127.0.0.1", "port": 8899,
			"protocol": "http", "scope_id": "sandbox-replica",
		},
		"vulnerability": map[string]any{
			"title": f.Name, "cwe": "CWE-79", "severity": severity, "summary": summary,
		},
		"evidence": []map[string]any{{
			"kind": "platform_finding", "ref": fmt.Sprintf("alkaid:findings/%d", f.ID), "note": f.Name,
		}},
		"bootstrap": bootstrap,
		"repro_hint": map[string]any{
			"goal": goal, "preconditions": []string{"等价靶场已由 bootstrap 启动于 http://127.0.0.1:8899"},
			"success_criteria": criteria, "credentials_ref": "",
		},
		"callback": map[string]any{
			"url":     callbackURL,
			"headers": map[string]string{"X-Platform-Finding": fmt.Sprintf("%d", f.ID)},
		},
		"policy": map[string]any{
			"max_steps": 16, "timeout_s": 480, "require_approval": false,
			"allow_egress": []string{}, "keep_sandbox_s": 0, "viewers": []string{"user:demo"},
			"template": reproTemplateName(template), "record": true, "record_fps": 8,
		},
	}, nil
}

// reproTemplateName sanitises the operator-selected sandbox template (see the admin console
// "模板 / 镜像" page); empty or malformed names fall back to the gateway default "default".
func reproTemplateName(raw string) string {
	t := strings.TrimSpace(raw)
	if t == "" || len(t) > 64 {
		return "default"
	}
	for _, r := range t {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.') {
			return "default"
		}
	}
	return t
}

// --------------------------------------------------------------------------- real-target mode (显式授权门 + 非破坏性 PoC)

// realTargetRequest 是发起真实目标复现时的可选入参。仅当 authorized=true 且
// target_url 非空时启用真实目标模式；否则回退等价靶场。真实目标模式只允许
// 非破坏性 PoC（观察/良性标记文件），不做账号锁定、数据改动、webshell 写入。
type realTargetRequest struct {
	Mode       string `json:"mode"`        // "real" 启用真实目标；空/其它=等价靶场
	TargetURL  string `json:"target_url"`  // 受控/已授权目标的基础 URL
	PayloadURL string `json:"payload_url"` // 可选：含 payload 的完整 URL（XSS）或漏洞端点
	Goal       string `json:"goal"`        // 可选：自定义复现目标文案（覆盖按类别默认）
	Authorized bool   `json:"authorized"`  // 必须显式确认已获授权
	Template   string `json:"template"`    // 可选：沙箱模板名（管理端「模板 / 镜像」），空 = default
	// SessionSetup 可选：会话初始化脚本（沙箱内 shell 命令，规划器动手前执行，如先登录拿 cookie）。
	SessionSetup []string `json:"session_setup"`
	// Trigger 可选：触发来源（缺省 "manual"；未来自动触发器可传 "auto:finding_recorded" 等）。
	Trigger string `json:"trigger"`
}

// realTargetGoal 按漏洞类别给出非破坏性复现目标与判据。file_write 仅写良性标记
// 文件并读回验证后清理，明确禁止 webshell/可执行文件/覆盖站点。
func realTargetGoal(f *db.DBFinding, targetURL, payloadURL, customGoal string) (goal string, criteria []string, cwe string) {
	class := strings.ToLower(f.VulnClass)
	openURL := payloadURL
	if openURL == "" {
		openURL = targetURL
	}
	switch {
	case customGoal != "":
		goal = customGoal
		criteria = []string{"the final screenshot captures the proof described in the goal"}
	case strings.Contains(class, "xss"):
		goal = "In Chromium, open " + openURL + " . If the target is vulnerable to reflected XSS, a JavaScript alert dialog (e.g. alert(document.domain)) will appear. Keep the alert dialog visible in the final screenshot and report verdict=reproduced; if no dialog appears, report not_reproduced. Do not submit forms or modify data. Prefer visible GUI actions: {\"type\":\"tool\",\"tool\":\"chromium\"}, key \"ctrl+l\", type the URL, key \"Return\"."
		criteria = []string{"Chromium shows a JavaScript alert dialog triggered by the payload", "the final screenshot captures the alert dialog"}
		cwe = "CWE-79"
	case strings.Contains(class, "file_upload") || strings.Contains(class, "file_write") || strings.Contains(f.Name, "文件写入") || strings.Contains(f.Name, "文件上传"):
		marker := fmt.Sprintf("repro-proof-%d", time.Now().UnixNano())
		goal = "Demonstrate the unauthorized arbitrary file write NON-DESTRUCTIVELY against the controlled target " + targetURL + " . Write a benign plain-text marker file named " + marker + ".txt containing the single line " + marker + " to a controlled path via the vulnerable endpoint, then read it back over HTTP to confirm the write succeeded, then delete the marker file. STRICTLY FORBIDDEN: writing any .jsp/.jspx/.php/.war/executable/webshell, overwriting existing site files, or writing outside the agreed proof path. Capture the HTTP read-back showing the marker content in the final screenshot and report verdict=reproduced only if the marker was written and read back; otherwise not_reproduced."
		criteria = []string{"a benign marker text file was written via the vulnerable endpoint and read back over HTTP", "the marker file was deleted afterwards", "the final screenshot shows the read-back proof"}
		cwe = "CWE-434"
	case strings.Contains(class, "info_leak") || strings.Contains(class, "ssrf"):
		goal = "In Chromium, open " + openURL + " . Observe whether the unauthenticated endpoint returns internal/config data that should not be public. Capture the response showing the leaked data in the final screenshot and report verdict=reproduced if sensitive internal data is exposed; otherwise not_reproduced. Read-only: do not modify anything."
		criteria = []string{"the unauthenticated response exposes internal/config data", "the final screenshot captures the leaked response"}
		cwe = "CWE-200"
	default:
		goal = "In Chromium, open " + openURL + " and observe whether the reported vulnerability manifests. Capture proof in the final screenshot. Non-destructive only: no account lockout, no data modification, no file writes. Report verdict=reproduced only with clear visual proof; otherwise inconclusive."
		criteria = []string{"the final screenshot captures proof of the reported behavior"}
		cwe = "CWE-Other"
	}
	return goal, criteria, cwe
}

func (s *Server) buildRealTargetEvent(f *db.DBFinding, rt realTargetRequest, eventID, callbackURL string) (map[string]any, error) {
	u, err := url.Parse(rt.TargetURL)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, fmt.Errorf("target_url 无效（需 http/https 完整 URL）")
	}
	goal, criteria, cwe := realTargetGoal(f, rt.TargetURL, rt.PayloadURL, rt.Goal)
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
	return map[string]any{
		"schema":      "artex.vuln.found/v1",
		"event_id":    eventID,
		"occurred_at": time.Now().UTC().Format("2006-01-02T15:04:05Z"),
		"trace_id":    fmt.Sprintf("alkaid-finding-%d-real", f.ID),
		"target": map[string]any{
			"asset_id": fmt.Sprintf("alkaid-finding-%d", f.ID),
			"url":      rt.TargetURL, "ip": u.Hostname(), "port": port,
			"protocol": u.Scheme, "scope_id": "authorized-controlled",
		},
		"vulnerability": map[string]any{
			"title": f.Name, "cwe": cwe, "severity": severity,
			"summary": f.Summary + "\n\n[repro-platform] 真实目标复现（显式授权、受控实例、非破坏性 PoC）。",
		},
		"evidence": []map[string]any{{
			"kind": "platform_finding", "ref": fmt.Sprintf("alkaid:findings/%d", f.ID), "note": f.Name,
		}},
		"repro_hint": map[string]any{
			"goal": goal, "preconditions": []string{"目标为用户自有/已授权受控实例：" + rt.TargetURL},
			"success_criteria": criteria, "credentials_ref": "",
			"context": s.reproReportContext(f),
		},
		"callback": map[string]any{
			"url":     callbackURL,
			"headers": map[string]string{"X-Platform-Finding": fmt.Sprintf("%d", f.ID)},
		},
		"policy": map[string]any{
			// ComputerAgent 每个 step 约一个动作，预算 40 步 / 900s（与通用复现一致的口径）。
			"max_steps": 40, "timeout_s": 900, "require_approval": false,
			"allow_egress": []string{u.Hostname()}, "keep_sandbox_s": 0, "viewers": []string{"user:demo"},
			"template": reproTemplateName(rt.Template), "record": true, "record_fps": 8,
		},
	}, nil
}

// --------------------------------------------------------------------------- HTTP handlers

// startFindingRepro POST /api/findings/{id}/repro
//
// 2026-12-19 起：本接口不再直接组事件发网关，而是「触发漏洞复现 Agent（reproducer）」——
// 校验并解析请求参数后交给 StartFindingRepro（创建 reproducer 会话 + 作业行，返回 202 排队）。
// Agent 会在独立会话里调 start_finding_repro_run 启动隔离桌面复现、等终态并记录结论；
// run_id / 状态 / 录屏仍写回同一 finding_repro_jobs 行，面板轮询接口不变。
func (s *Server) startFindingRepro(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	if !s.reproEnabled() {
		writeErr(w, 409, "桌面复现未配置（缺少 repro.api_key）")
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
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
	var rt realTargetRequest
	if r.Body != nil {
		rawBody, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		_ = json.Unmarshal(rawBody, &rt)
	}
	mode := strings.ToLower(strings.TrimSpace(rt.Mode))
	if mode != "" && mode != "real" && mode != "replica" && mode != "generic" {
		writeErr(w, 400, "mode 必须为 generic / real / replica")
		return
	}
	if mode == "real" && (!rt.Authorized || strings.TrimSpace(rt.TargetURL) == "") {
		writeErr(w, 400, "真实目标复现需显式授权（authorized=true）并提供 target_url")
		return
	}
	// 请求参数原样交给复现 Agent 作为工具入参（空值不下发）。
	opts := map[string]any{}
	if mode != "" {
		opts["mode"] = mode
	}
	if v := strings.TrimSpace(rt.TargetURL); v != "" {
		opts["target_url"] = v
	}
	if v := strings.TrimSpace(rt.PayloadURL); v != "" {
		opts["payload_url"] = v
	}
	if v := strings.TrimSpace(rt.Goal); v != "" {
		opts["goal"] = v
	}
	if v := strings.TrimSpace(rt.Template); v != "" {
		opts["template"] = v
	}
	if rt.Authorized {
		opts["authorized"] = true
	}
	if len(rt.SessionSetup) > 0 {
		opts["session_setup"] = rt.SessionSetup
	}
	trigger := strings.TrimSpace(rt.Trigger)
	if trigger == "" {
		trigger = "manual"
	}
	job, created, err := s.StartFindingRepro(id, trigger, opts)
	if err != nil {
		var se *reproStartError
		if errors.As(err, &se) {
			writeErr(w, se.code, se.msg)
			return
		}
		writeErrRedacted(w, 500, err.Error())
		return
	}
	if !created {
		writeJSON(w, 200, map[string]any{"job": job, "dedup": true})
		return
	}
	writeJSON(w, 202, map[string]any{"job": job})
}

// reproTemplateList GET /api/findings/repro/templates — 代理复现网关的沙箱模板列表
// （模板名 → 镜像，来自管理端「模板 / 镜像」页），供面板在发起复现前选择模板。
func (s *Server) reproTemplateList(w http.ResponseWriter, r *http.Request) {
	if !s.reproEnabled() {
		writeJSON(w, 200, map[string]any{"default": "default", "templates": []any{}})
		return
	}
	cfg := s.reproConfig()
	req, _ := http.NewRequestWithContext(r.Context(), "GET", cfg.GatewayURL+"/api/admin/templates", nil)
	req.Header.Set("X-API-Key", cfg.APIKey)
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		writeErr(w, 502, "复现网关不可达")
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != 200 {
		writeErr(w, 502, fmt.Sprintf("复现网关拒绝模板列表请求 HTTP %d", resp.StatusCode))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(raw)
}

// getFindingRepro GET /api/findings/{id}/repro — 最近作业 + 实时观看令牌（活跃时）。
func (s *Server) getFindingRepro(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
		return
	}
	job, err := pg.GetLatestFindingReproJob(r.Context(), id)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	f, _ := pg.GetFinding(id)
	_, _, _, harnessOK := reproHarness(f)
	tg := s.deriveFindingTarget(f)
	enabled := s.reproEnabled()
	out := map[string]any{
		"job": job, "enabled": enabled, "harness_available": harnessOK,
		"can_start":  enabled && (tg.Origin != "" || harnessOK),
		"target_url": tg.Origin,
	}
	if job != nil && (job.Status == "queued" || job.Status == "running") && job.RunID != "" {
		if token, err := s.reproViewToken(r.Context(), job.RunID); err == nil && token != "" {
			out["view_url"] = "/api/repro/view/" + token
		}
	}
	if job != nil && job.RecordingFile != "" {
		out["recording_url"] = fmt.Sprintf("/api/findings/%d/repro/recording", id)
	}
	writeJSON(w, 200, out)
}

// reproViewTokCache 缓存漏洞页实时桌面的控制令牌：前端每 3 秒轮询 /repro，
// 若每次重签令牌，iframe src 变化会反复重挂 noVNC 连接（§13.45）。
var reproViewTokCache = struct {
	mu sync.Mutex
	m  map[string]reproViewTokEntry
}{m: map[string]reproViewTokEntry{}}

type reproViewTokEntry struct {
	token string
	exp   time.Time
}

func (s *Server) reproViewToken(ctx context.Context, runID string) (string, error) {
	reproViewTokCache.mu.Lock()
	e, ok := reproViewTokCache.m[runID]
	reproViewTokCache.mu.Unlock()
	if ok && time.Until(e.exp) > 2*time.Minute {
		return e.token, nil
	}
	cfg := s.reproConfig()
	// control：登录用户的漏洞页实时桌面可点击画面操作（§13.45）；分享链接仍用网关 view 令牌。
	body, _ := json.Marshal(map[string]any{"mode": "control", "ttl_s": 3600})
	req, _ := http.NewRequestWithContext(ctx, "POST", cfg.GatewayURL+"/api/v1/runs/"+runID+"/view-token", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-API-Key", cfg.APIKey)
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("view-token HTTP %d", resp.StatusCode)
	}
	var out struct {
		Token     string `json:"token"`
		ExpiresIn int    `json:"expires_in"`
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	_ = json.Unmarshal(raw, &out)
	if out.Token == "" {
		return "", fmt.Errorf("empty view token")
	}
	ttl := out.ExpiresIn
	if ttl <= 0 {
		ttl = 900
	}
	reproViewTokCache.mu.Lock()
	reproViewTokCache.m[runID] = reproViewTokEntry{token: out.Token, exp: time.Now().Add(time.Duration(ttl) * time.Second)}
	reproViewTokCache.mu.Unlock()
	return out.Token, nil
}

// serveReproRecording GET /api/findings/{id}/repro/recording — 同源反代网关录屏（支持 Range）。
func (s *Server) serveReproRecording(w http.ResponseWriter, r *http.Request) {
	pg := s.pg(w)
	if pg == nil {
		return
	}
	id, ok := pathInt(r, "id")
	if !ok || id <= 0 {
		writeErr(w, 400, "漏洞 id 无效")
		return
	}
	job, err := pg.GetLatestFindingReproJob(r.Context(), id)
	if err != nil || job == nil || job.RunID == "" {
		writeErr(w, 404, "暂无复现录屏")
		return
	}
	cfg := s.reproConfig()
	gw, _ := url.Parse(cfg.GatewayURL)
	proxy := &httputil.ReverseProxy{
		Director: func(req *http.Request) {
			req.URL.Scheme = gw.Scheme
			req.URL.Host = gw.Host
			req.URL.Path = "/api/v1/runs/" + job.RunID + "/evidence/recording.mp4"
			req.URL.RawQuery = ""
			req.Host = gw.Host
			req.Header.Set("X-API-Key", cfg.APIKey)
		},
	}
	proxy.ServeHTTP(w, r)
}

// reproCallback POST /api/repro/callback — 网关 HMAC 签名回调（免 JWT）。
func (s *Server) reproCallback(w http.ResponseWriter, r *http.Request) {
	pg := s.m.pg
	if pg == nil {
		writeErr(w, 503, "db 未就绪")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 8<<20))
	if err != nil {
		writeErr(w, 400, "读取回调失败")
		return
	}
	cfg := s.reproConfig()
	ts := r.Header.Get("X-Artex-Timestamp")
	sig := r.Header.Get("X-Artex-Signature")
	if cfg.CallbackSecret == "" || ts == "" || sig == "" {
		writeErr(w, 401, "缺少签名")
		return
	}
	mac := hmac.New(sha256.New, []byte(cfg.CallbackSecret))
	mac.Write([]byte(ts + "."))
	mac.Write(raw)
	want := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(want), []byte(sig)) {
		writeErr(w, 401, "签名无效")
		return
	}
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		writeErr(w, 400, "回调格式无效")
		return
	}
	runID, _ := payload["run_id"].(string)
	if runID == "" {
		writeErr(w, 400, "缺少 run_id")
		return
	}
	if _, err := s.convergeReproResult(r.Context(), runID, payload); err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true})
}

// convergeReproResult 把网关结果幂等收敛进作业（回调与轮询共用）。
func (s *Server) convergeReproResult(ctx context.Context, runID string, payload map[string]any) (*db.FindingReproJob, error) {
	pg := s.m.pg
	verdict, _ := payload["status"].(string)
	summary, _ := payload["summary"].(string)
	var confidence *float64
	if c, ok := payload["confidence"].(float64); ok {
		confidence = &c
	}
	recFile, recSHA, recBytes, recDur := recordingMeta(payload)
	resultRaw, _ := json.Marshal(payload)
	job, err := pg.FinishReproJob(ctx, runID, "delivered", verdict, summary, confidence, resultRaw, recFile, recSHA, recBytes, recDur)
	if err != nil {
		return nil, err
	}
	if job != nil {
		s.writeReproEvidence(ctx, job, payload)
	}
	return job, nil
}

func recordingMeta(payload map[string]any) (file, sha string, bytes int64, dur *float64) {
	arts, _ := payload["artifacts"].(map[string]any)
	rec, _ := arts["recording"].(map[string]any)
	if rec == nil {
		return "", "", 0, nil
	}
	file, _ = rec["file"].(string)
	sha, _ = rec["sha256"].(string)
	if b, ok := rec["bytes"].(float64); ok {
		bytes = int64(b)
	}
	if d, ok := rec["duration_s"].(float64); ok {
		dur = &d
	}
	return file, sha, bytes, dur
}

// writeReproEvidence 把复现截图回写为漏洞原生证据并提升证据版本（触发既有报告作业）。
// 仅当 finding 有探索节点时写证据表；录屏 bytes 不经图片端点（只收图片），存网关由代理播放。
//
// 2026-12-19 按需默认关闭：桌面复现的步骤截图暂不写入漏洞「复现与证据」Tab（先把主干完善）。
// 需要恢复时置 settings.repro.write_evidence=1（或 true），无需改代码。
func (s *Server) writeReproEvidence(ctx context.Context, job *db.FindingReproJob, payload map[string]any) {
	pg := s.m.pg
	if v, ok, _ := pg.GetSetting(reproSettingWriteEvidence); !ok || (v != "1" && !strings.EqualFold(v, "true")) {
		return
	}
	f, err := pg.GetFinding(job.FindingID)
	if err != nil || f == nil || f.NodeID == nil {
		return
	}
	nodeID := *f.NodeID
	evidence, _ := payload["evidence"].([]any)
	cfg := s.reproConfig()
	client := &http.Client{Timeout: 30 * time.Second}
	wrote := 0
	for _, e := range evidence {
		em, _ := e.(map[string]any)
		kind, _ := em["kind"].(string)
		uri, _ := em["uri"].(string)
		if kind != "screenshot" || uri == "" {
			continue
		}
		file := uri[strings.LastIndex(uri, "/")+1:]
		if !strings.HasSuffix(strings.ToLower(file), ".png") {
			continue
		}
		req, _ := http.NewRequestWithContext(ctx, "GET", cfg.GatewayURL+"/api/v1/runs/"+job.RunID+"/evidence/"+file, nil)
		req.Header.Set("X-API-Key", cfg.APIKey)
		resp, err := client.Do(req)
		if err != nil {
			continue
		}
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
		resp.Body.Close()
		if resp.StatusCode != 200 || len(raw) == 0 {
			continue
		}
		name := fmt.Sprintf("repro-%d-%s", job.ID, file)
		dir := s.evidenceDir(nodeID)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			continue
		}
		if err := os.WriteFile(filepath.Join(dir, name), raw, 0o644); err != nil {
			continue
		}
		step := 0
		if sv, ok := em["step"].(float64); ok {
			step = int(sv)
		}
		if _, err := pg.CreateFindingEvidence(nodeID, name, fmt.Sprintf("桌面复现步骤 %d", step), step); err == nil {
			wrote++
		}
	}
	if wrote > 0 {
		_, _ = pg.ExecContext(ctx, `UPDATE findings SET evidence_version=evidence_version+1 WHERE id=$1`, job.FindingID)
	}
}

// --------------------------------------------------------------------------- live view proxy

// reproViewPage GET /api/repro/view/{token} — 反代网关观看页并把 /vnc/ 路径改写到同源代理前缀。
func (s *Server) reproViewPage(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	cfg := s.reproConfig()
	req, _ := http.NewRequestWithContext(r.Context(), "GET", cfg.GatewayURL+"/view/"+token, nil)
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		writeErr(w, 502, "观看页不可达")
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != 200 {
		writeErr(w, resp.StatusCode, "观看令牌无效或沙箱已关闭")
		return
	}
	// 网关观看页自行按 location.pathname 推导前缀（/api/repro → /api/repro/vnc/…），
	// 这里再做 "/vnc/" → "/api/repro/vnc/" 的字符串替换会把已带前缀的路径二次前缀化（/api/repro/api/repro/vnc/… → 401）。
	html := string(raw)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(html))
}

// reproVncHTTP GET /api/repro/vnc/{token}/{rest...} — 反代 noVNC 静态资源。
func (s *Server) reproVncHTTP(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	rest := r.PathValue("rest")
	cfg := s.reproConfig()
	gw, _ := url.Parse(cfg.GatewayURL)
	proxy := &httputil.ReverseProxy{
		Director: func(req *http.Request) {
			req.URL.Scheme = gw.Scheme
			req.URL.Host = gw.Host
			req.URL.Path = "/vnc/" + token + "/" + rest
			req.Host = gw.Host
		},
	}
	proxy.ServeHTTP(w, r)
}

var reproWSUpgrader = websocket.Upgrader{
	ReadBufferSize:  32 * 1024,
	WriteBufferSize: 32 * 1024,
	CheckOrigin:     func(_ *http.Request) bool { return true },
	// noVNC/websockify 协商 "binary" 子协议；ALKAID 这一跳也须回选它，
	// 否则浏览器侧 ws.protocol 为空、noVNC 可能拒绝连接（网关跳已回选 binary）。
	Subprotocols: []string{"binary"},
}

// reproVncWS GET /api/repro/vnc/{token}/websockify — WebSocket 反代到网关 noVNC 流。
func (s *Server) reproVncWS(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	cfg := s.reproConfig()
	gw, _ := url.Parse(cfg.GatewayURL)
	upstreamURL := "ws://" + gw.Host + "/vnc/" + token + "/websockify"
	reqSubprotocols := websocket.Subprotocols(r)
	client, err := reproWSUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer client.Close()
	dialer := websocket.Dialer{HandshakeTimeout: 10 * time.Second, Subprotocols: reqSubprotocols}
	upstream, resp, err := dialer.Dial(upstreamURL, nil)
	if err != nil {
		_ = client.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(4403, "upstream unreachable"))
		return
	}
	if resp != nil {
		resp.Body.Close()
	}
	defer upstream.Close()
	done := make(chan struct{}, 2)
	go func() {
		defer func() { done <- struct{}{} }()
		for {
			mt, data, err := upstream.ReadMessage()
			if err != nil {
				return
			}
			if err := client.WriteMessage(mt, data); err != nil {
				return
			}
		}
	}()
	go func() {
		defer func() { done <- struct{}{} }()
		for {
			mt, data, err := client.ReadMessage()
			if err != nil {
				return
			}
			if err := upstream.WriteMessage(mt, data); err != nil {
				return
			}
		}
	}()
	<-done
}

// --------------------------------------------------------------------------- poller fallback

func (s *Server) runReproJobPoller(ctx context.Context) {
	t := time.NewTicker(reproPollTick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.tickReproJobs(ctx)
		}
	}
}

func (s *Server) tickReproJobs(ctx context.Context) {
	pg := s.m.pg
	if pg == nil || !s.reproEnabled() {
		return
	}
	jobs, err := pg.ListActiveReproJobs(ctx)
	if err != nil {
		return
	}
	cfg := s.reproConfig()
	client := &http.Client{Timeout: 15 * time.Second}
	for _, job := range jobs {
		req, _ := http.NewRequestWithContext(ctx, "GET", cfg.GatewayURL+"/api/v1/runs/"+job.RunID, nil)
		req.Header.Set("X-API-Key", cfg.APIKey)
		resp, err := client.Do(req)
		if err != nil {
			continue
		}
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		resp.Body.Close()
		if resp.StatusCode != 200 {
			continue
		}
		var run map[string]any
		if json.Unmarshal(raw, &run) != nil {
			continue
		}
		status, _ := run["status"].(string)
		switch status {
		case "delivered", "completed", "delivery_failed", "failed", "timeout", "cancelled":
			payload, _ := run["result"].(map[string]any)
			if payload == nil {
				payload = run
			}
			if _, ok := payload["run_id"]; !ok {
				payload["run_id"] = job.RunID
			}
			if _, err := s.convergeReproResult(ctx, job.RunID, payload); err != nil {
				log.Printf("[repro-job #%d] 收敛失败: %v", job.ID, err)
			}
		}
	}
}
