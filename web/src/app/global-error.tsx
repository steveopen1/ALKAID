"use client";

/**
 * global-error.tsx：根布局自身崩溃时的最后一道兜底。
 *
 * 这个文件会**替换整个根布局**（包括 <html>/<body> 与全局 CSS 引入），
 * 所以不能依赖主题变量或组件库 —— 用内联样式保证在任何情况下都能渲染。
 * 正常情况下用户看不到它：内容页异常由 app/error.tsx 与 (main)/error.tsx 接住。
 */

import * as React from "react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const ref = error.digest ? String(error.digest).slice(0, 12).toUpperCase() : "LOCAL-ERROR";
  React.useEffect(() => {
    console.error(`[ui] 根布局异常 ref=${ref}`, error);
  }, [error, ref]);

  return (
    <html lang="zh-CN">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
          background: "#0b1020",
          color: "#e5e7eb",
        }}
      >
        <div
          style={{
            maxWidth: 520,
            padding: 28,
            borderRadius: 14,
            border: "1px solid rgba(255,255,255,.12)",
            background: "rgba(255,255,255,.03)",
          }}
        >
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>系统初始化失败</h1>
          <p style={{ margin: "8px 0 0", fontSize: 13, lineHeight: 1.6, color: "#9ca3af" }}>
            应用外壳加载时遇到异常。可以点下方按钮重试；如果持续出现，请把错误 ID 提供给支持人员。
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button
              onClick={reset}
              style={{
                height: 32,
                padding: "0 14px",
                borderRadius: 8,
                border: 0,
                background: "#6366f1",
                color: "#fff",
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              重试
            </button>
            <a
              href="/login/"
              style={{
                height: 32,
                display: "inline-flex",
                alignItems: "center",
                padding: "0 14px",
                borderRadius: 8,
                border: "1px solid rgba(255,255,255,.2)",
                color: "#e5e7eb",
                fontSize: 13,
                textDecoration: "none",
              }}
            >
              回到登录页
            </a>
          </div>
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,.1)", fontSize: 11, color: "#6b7280", fontFamily: "ui-monospace, monospace" }}>
            错误 ID：{ref}
          </div>
        </div>
      </body>
    </html>
  );
}
