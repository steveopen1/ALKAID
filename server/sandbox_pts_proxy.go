package server

// sandbox_pts_proxy.go：Sandbox-PTS 管理台的 ALKAID 同源套壳代理（控制台页面与 /api/ 沿用
// ALKAID JWT；/view/{token} 与 /vnc/{token}/... 只凭网关的观看令牌，见 auth.go 豁免）。
//
//   - 浏览器只与 ALKAID 同源（:9787 或反代域名）交互，登录态是 ALKAID 的 cookie/Bearer JWT，
//     不需要再在管理台里输入任何 API Key；
//   - 路径映射：
//       /sandbox-pts/               → 网关 /sandbox-pts/（控制台页面与 assets）
//       /sandbox-pts/api/...        → 网关 /api/...（管理 API / 运行 / 证据）
//       /sandbox-pts/view/{token}   → 网关 /view/{token}（沙箱实时桌面，模板内用绝对 /vnc/...）
//       /sandbox-pts/vnc/...        → 网关 /vnc/...（noVNC HTTP + WebSocket）
//       /vnc/...                    → 网关 /vnc/...（同一 token 桌面页的内部资源）
//   - 转发时注入网关 Key：优先 settings.repro.admin_key（写操作需要 ADMIN_API_KEY），
//     缺省回退 repro.api_key；并剥离 ALKAID 的 Cookie/Authorization，网关不接触 ALKAID 凭据。

import (
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
)

// sandboxPtsSettingAdminKey 是网关管理员 Key 的 settings 键（未配置时回退 repro.api_key）。
const sandboxPtsSettingAdminKey = "repro.admin_key"

func (s *Server) sandboxPtsProxy() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cfg := s.reproConfig()
		gw, err := url.Parse(cfg.GatewayURL)
		if err != nil || gw.Host == "" {
			writeErr(w, 502, "复现网关未配置")
			return
		}
		key := cfg.APIKey
		if pg := s.m.pg; pg != nil {
			if v, ok, _ := pg.GetSetting(sandboxPtsSettingAdminKey); ok && v != "" {
				key = v
			}
		}
		if key == "" {
			writeErr(w, 502, "复现网关 Key 未配置")
			return
		}
		proxy := &httputil.ReverseProxy{
			Director: func(req *http.Request) {
				p := req.URL.Path
				if strings.HasPrefix(p, "/sandbox-pts") {
					p = strings.TrimPrefix(p, "/sandbox-pts")
				}
				switch {
				case strings.HasPrefix(p, "/api/"), strings.HasPrefix(p, "/view/"), strings.HasPrefix(p, "/vnc/"):
					// 网关原生路径，原样转发。
				default:
					if p == "" {
						p = "/"
					}
					p = "/sandbox-pts" + p
				}
				req.URL.Scheme = gw.Scheme
				req.URL.Host = gw.Host
				req.URL.Path = p
				req.Host = gw.Host
				// /view/{token} 与 /vnc/{token}/... 由网关的观看令牌鉴权（分享链接没有 ALKAID 登录），
				// 不注入网关管理 Key：拿链接的人即使拼别的路径也换不到管理接口；/api/ 与控制台照旧注入。
				if !strings.HasPrefix(p, "/view/") && !strings.HasPrefix(p, "/vnc/") {
					req.Header.Set("X-API-Key", key)
				}
				req.Header.Del("Cookie")
				req.Header.Del("Authorization")
			},
			ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
				writeErr(w, 502, "Sandbox-PTS 网关不可达")
			},
		}
		proxy.ServeHTTP(w, r)
	})
}
