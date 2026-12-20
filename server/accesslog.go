// accesslog.go：HTTP 访问日志中间件，只对 4xx/5xx 与慢请求打日志并向 context 注入请求 ID。
// 主要函数/类型：
//   - accessLog：包装 handler，记录错误/慢请求日志并注入 req id。
//   - ReqIDFrom：从 context 取出请求 ID。
//   - statusWriter：记录响应状态码的 ResponseWriter 包装。
package server

// ═══ ALKAID 增强 · [P-LOG·M0 HTTP 访问日志中间件] ═══
// 只对 4xx/5xx 与 >2s 慢请求打日志（2xx 快请求不记，防刷屏）；每请求生成 req id
// 注入 context，配合 writeErr 的 5xx 日志可双向对照。
// 日期：2026-10-25

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"time"

	"artex/xlog"
)

type ctxKeyReqID struct{}

// ReqIDFrom 取访问日志中间件注入的 req id（无则空串）。
func ReqIDFrom(ctx context.Context) string {
	v, _ := ctx.Value(ctxKeyReqID{}).(string)
	return v
}

// statusWriter 记录响应状态码（默认 200）。
type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

// Flush 透传 http.Flusher——SSE 端点（/api/logs/stream 等）依赖它推送事件，
// 不实现会让 w.(http.Flusher) 断言失败、SSE 静默断流。
func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Hijack 透传 http.Hijacker——WebSocket 端点（/api/repro/vnc/{token}/websockify 实时桌面）
// 依赖 gorilla/websocket 升级连接，升级内部做 w.(http.Hijacker) 断言；statusWriter 若不实现
// Hijack，断言失败 → 升级返回 500，实时画面经 ALKAID 反代时永远连不上（直连网关正常）。
func (w *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	if hj, ok := w.ResponseWriter.(http.Hijacker); ok {
		return hj.Hijack()
	}
	return nil, nil, fmt.Errorf("accesslog: underlying ResponseWriter does not implement http.Hijacker")
}

// accessLog 包装 /api 处理器：4xx/5xx 与慢请求（>2s）各记一行。
func accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b := make([]byte, 4)
		_, _ = rand.Read(b)
		reqID := hex.EncodeToString(b)
		sw := &statusWriter{ResponseWriter: w, status: 200}
		start := time.Now()
		next.ServeHTTP(sw, r.WithContext(context.WithValue(r.Context(), ctxKeyReqID{}, reqID)))
		dur := time.Since(start)
		switch {
		case sw.status >= 500:
			xlog.Errorf("[api] %s %s → %d req=%s dur=%dms", r.Method, r.URL.Path, sw.status, reqID, dur.Milliseconds())
		case sw.status >= 400:
			xlog.Warnf("[api] %s %s → %d req=%s dur=%dms", r.Method, r.URL.Path, sw.status, reqID, dur.Milliseconds())
		case dur > 2*time.Second:
			xlog.Infof("[api] slow %s %s → %d req=%s dur=%dms", r.Method, r.URL.Path, sw.status, reqID, dur.Milliseconds())
		}
	})
}
