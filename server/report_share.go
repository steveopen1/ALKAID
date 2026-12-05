// report_share.go：报告的「客户交付链接」。
//
// 设计取舍：
//   - 链接是**能力令牌**（HMAC 签名 + 过期时间），不引入新表：报告本身已有
//     id/文件名，签名串里带上 id 与 exp 即可。代价是无法单独吊销某一条链接，
//     只能等过期；对「发给客户的临时下载地址」这个场景，7 天有效期足够，
//     而且误发后最坏影响是报告在有效期内可下载 —— 不接受这个风险时不要生成。
//   - 落地页只展示元数据（文件名/出具方/时间），不渲染漏洞内容：链接可能被
//     转发，页面上越少敏感信息越好。
//   - 两个公开路由挂在 /api/share/reports/ 下，并在 requireAuth 里豁免；
//     其余接口仍需登录。
package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"html"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"artex/db"
)

const (
	shareMaxTTL     = 30 * 24 * time.Hour
	shareTokenScope = "report-share-v1"
)

func shareSign(key []byte, payload string) string {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(shareTokenScope + ":" + payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func makeShareToken(key []byte, reportID int64, exp int64) string {
	payload := fmt.Sprintf("%d.%d", reportID, exp)
	return base64.RawURLEncoding.EncodeToString([]byte(payload)) + "." + shareSign(key, payload)
}

// parseShareToken 校验签名与有效期，返回 report id。错误信息面向用户，不泄漏内部细节。
func parseShareToken(key []byte, token string) (int64, time.Time, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return 0, time.Time{}, fmt.Errorf("链接格式无效")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return 0, time.Time{}, fmt.Errorf("链接格式无效")
	}
	payload := string(raw)
	if !hmac.Equal([]byte(parts[1]), []byte(shareSign(key, payload))) {
		return 0, time.Time{}, fmt.Errorf("链接签名无效")
	}
	kv := strings.Split(payload, ".")
	if len(kv) != 2 {
		return 0, time.Time{}, fmt.Errorf("链接格式无效")
	}
	id, err := strconv.ParseInt(kv[0], 10, 64)
	if err != nil || id <= 0 {
		return 0, time.Time{}, fmt.Errorf("链接格式无效")
	}
	exp, err := strconv.ParseInt(kv[1], 10, 64)
	if err != nil {
		return 0, time.Time{}, fmt.Errorf("链接格式无效")
	}
	expAt := time.Unix(exp, 0)
	if time.Now().After(expAt) {
		return 0, expAt, fmt.Errorf("链接已过期")
	}
	return id, expAt, nil
}

// shareReport 生成交付链接。days 可选（1–30，默认 7）。
func (s *Server) shareReport(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	rec, err := s.m.pg.GetReport(id)
	if err != nil || rec == nil {
		writeErr(w, 404, "报告不存在")
		return
	}
	days := 7
	if v := strings.TrimSpace(r.URL.Query().Get("days")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			days = n
		}
	}
	ttl := time.Duration(days) * 24 * time.Hour
	if ttl > shareMaxTTL {
		ttl = shareMaxTTL
	}
	exp := time.Now().Add(ttl)
	token := makeShareToken(s.jwtKey, id, exp.Unix())
	path := "/api/share/reports/" + token
	writeJSON(w, 200, map[string]any{
		"token":      token,
		"url":        path,
		"expires_at": exp.Format(time.RFC3339),
		"days":       int(ttl.Hours() / 24),
	})
}

// resolveReportFile 与 downloadReportByID 保持同一套路径回退策略：
// 优先 <dataDir>/reports/<basename>，再退回生成时记录的绝对路径。
func (s *Server) resolveReportFile(rec *db.Report) (string, bool) {
	if rec == nil {
		return "", false
	}
	path := filepath.Join(s.dataDir, "reports", filepath.Base(rec.Filename))
	if _, err := os.Stat(path); err != nil {
		path = rec.Path
	}
	if _, err := os.Stat(path); err != nil {
		return "", false
	}
	return path, true
}

// publicReportView 是免登录的交付落地页：只给元数据与下载入口。
func (s *Server) publicReportView(w http.ResponseWriter, r *http.Request) {
	id, expAt, err := parseShareToken(s.jwtKey, r.PathValue("token"))
	if err != nil {
		writeShareError(w, err.Error())
		return
	}
	rec, gerr := s.m.pg.GetReport(id)
	if gerr != nil || rec == nil {
		writeShareError(w, "报告不存在或已被删除")
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'")

	company := rec.Company
	if strings.TrimSpace(company) == "" {
		company = "ALKAID"
	}
	page := fmt.Sprintf(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>%s</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#0b1020;color:#e5e7eb}
.card{width:min(560px,92vw);border:1px solid rgba(255,255,255,.12);border-radius:14px;background:rgba(255,255,255,.03);padding:28px}
.h{font-size:13px;letter-spacing:.12em;color:#9ca3af;text-transform:uppercase}
.t{font-size:20px;font-weight:600;margin:8px 0 4px;word-break:break-all}
.m{font-size:13px;color:#9ca3af;line-height:1.9}
.row{display:flex;justify-content:space-between;gap:16px;border-top:1px solid rgba(255,255,255,.08);margin-top:18px;padding-top:16px}
.k{color:#6b7280;font-size:12px}.v{font-size:13px;text-align:right;word-break:break-all}
a.btn{display:inline-flex;align-items:center;justify-content:center;height:40px;margin-top:22px;padding:0 18px;border-radius:9px;background:#6366f1;color:#fff;text-decoration:none;font-size:14px;font-weight:500}
.f{margin-top:18px;font-size:11px;color:#6b7280}
</style></head><body><div class="card">
<div class="h">安全测试报告交付</div>
<div class="t">%s</div>
<div class="m">由 %s 出具</div>
<div class="row"><span class="k">报告文件</span><span class="v">%s</span></div>
<div class="row"><span class="k">生成时间</span><span class="v">%s</span></div>
<div class="row"><span class="k">链接有效期至</span><span class="v">%s</span></div>
<a class="btn" href="/api/share/reports/%s/download">下载报告</a>
<div class="f">该链接在有效期内可被持有者下载，请勿转发到不受控渠道。</div>
</div></body></html>`,
		html.EscapeString(rec.Filename),
		html.EscapeString(rec.Filename),
		html.EscapeString(company),
		html.EscapeString(rec.Filename),
		html.EscapeString(rec.CreatedAt.Format("2006-01-02 15:04")),
		html.EscapeString(expAt.Format("2006-01-02 15:04")),
		html.EscapeString(r.PathValue("token")),
	)
	_, _ = w.Write([]byte(page))
}

// publicReportDownload 用同一个 token 下载文件。
func (s *Server) publicReportDownload(w http.ResponseWriter, r *http.Request) {
	id, _, err := parseShareToken(s.jwtKey, r.PathValue("token"))
	if err != nil {
		writeShareError(w, err.Error())
		return
	}
	rec, gerr := s.m.pg.GetReport(id)
	if gerr != nil || rec == nil {
		writeShareError(w, "报告不存在或已被删除")
		return
	}
	path, ok := s.resolveReportFile(rec)
	if !ok {
		writeShareError(w, "报告文件已不存在")
		return
	}
	w.Header().Set("Content-Type", reportContentType(path))
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", rec.Filename))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeFile(w, r, path)
}

func writeShareError(w http.ResponseWriter, msg string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusGone)
	_, _ = w.Write([]byte(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>链接不可用</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#0b1020;color:#e5e7eb">
<div style="text-align:center"><div style="font-size:18px;font-weight:600">链接不可用</div>
<p style="color:#9ca3af;font-size:13px">` + html.EscapeString(msg) + `</p></div></body></html>`))
}
