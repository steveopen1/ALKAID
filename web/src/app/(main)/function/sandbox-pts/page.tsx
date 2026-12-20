/**
 * page.tsx：引擎与能力 → 沙箱平台（Sandbox-PTS）。
 *
 * ALKAID 套壳：全出血 iframe 内嵌同源代理页面 /sandbox-pts/（ALKAID 服务端 JWT 鉴权后
 * 反代到 Sandbox-PTS 网关，Key 由反代注入），页面不需要再输入 API Key。
 */
"use client";

export default function SandboxPtsPage() {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <iframe
        title="Sandbox-PTS"
        src="/sandbox-pts/"
        className="block min-h-0 w-full flex-1 border-0 bg-transparent"
        allow="clipboard-read; clipboard-write"
      />
    </div>
  );
}
