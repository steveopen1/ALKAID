//go:build embedui

// webui_embed.go：embedui 构建下把内嵌前端产物（webui/dist）作为 SPA 静态服务。
// 主要函数/类型：
//   - webuiDist：内嵌的前端静态产物 embed.FS。
//   - webuiHandler / serveFileIfExists：SPA 路由服务（按路由出 index.html，未知路径回退首页）。
package server

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// webuiDist holds the statically-exported frontend (built with
// `cd web && npm run build:static`, then copied into server/webui/dist). Compiled
// into the binary only when building with `-tags embedui`. The `all:` prefix is
// required so Next's `_next/` asset dir (leading underscore) is included.
//
//go:embed all:webui/dist
var webuiDist embed.FS

// webuiHandler serves the embedded SPA. Public (no JWT) — auth is enforced
// client-side and on /api. Serves the exported per-route index.html files and
// falls back to index.html so client-side routing still resolves unknown paths.
func (s *Server) webuiHandler() http.Handler {
	root, err := fs.Sub(webuiDist, "webui/dist")
	if err != nil {
		panic(err)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" {
			p = "index.html"
		}
		setWebUICacheHeaders(w, p)
		// 1) exact file (assets: _next/*, favicon.ico, ...)
		// 2) route dir → <p>/index.html (trailingSlash export)
		// 3) <p>.html
		// 4) SPA 兜底 → index.html（交给客户端路由）
		for _, cand := range []string{p, p + "/index.html", p + ".html"} {
			if serveFileIfExists(w, r, root, cand) {
				return
			}
		}
		http.ServeFileFS(w, r, root, "index.html")
	})
}

// setWebUICacheHeaders 明确声明缓存策略。
//
// 之前这里完全不设 Cache-Control：embed 出来的文件没有可靠的 Last-Modified，
// 浏览器就会对 index.html 做启发式缓存。结果每次发版后，用户刷新拿到的仍是
// 旧 index.html —— 它指向已被替换的旧 chunk，界面维持在变更前的样子，
// 看起来就是"改了没生效"。HTML 必须每次回源校验，带内容哈希的静态资源才可以长缓存。
func setWebUICacheHeaders(w http.ResponseWriter, name string) {
	p := strings.TrimPrefix(path.Clean(name), "/")
	switch {
	case strings.HasPrefix(p, "_next/static/"):
		// 文件名自带内容哈希，内容永不变化。
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	case strings.HasSuffix(p, ".html") || !strings.Contains(path.Base(p), "."):
		// 页面与 SPA 兜底：每次回源，保证发版后立刻生效。
		w.Header().Set("Cache-Control", "no-cache, must-revalidate")
	default:
		w.Header().Set("Cache-Control", "no-cache")
	}
}

// serveFileIfExists serves name from fsys when it exists as a regular file.
func serveFileIfExists(w http.ResponseWriter, r *http.Request, fsys fs.FS, name string) bool {
	f, err := fsys.Open(name)
	if err != nil {
		return false
	}
	st, statErr := f.Stat()
	_ = f.Close()
	if statErr != nil || st.IsDir() {
		return false
	}
	http.ServeFileFS(w, r, fsys, name)
	return true
}
