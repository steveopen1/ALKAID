/**
 * page.tsx：引擎与能力 → 沙箱平台（Sandbox-PTS）。
 *
 * 沙箱平台是独立控制台（自带顶栏、模块导航与浅/深色主题），不再用 iframe 套壳：
 *   - 侧栏「沙箱平台」直接以新标签页整页打开 /sandbox-pts/（同源反代 → 网关控制台）；
 *   - 本路由只作为旧链接 / 书签 / 历史记录的入口：挂载后立即 window.location.replace 到
 *     /sandbox-pts/，并保留一个可点击的兜底链接（脚本被禁用等场景）。
 * 鉴权沿用 ALKAID JWT（cookie alkaid_token），反代侧注入网关 Key，页面无需再输入 API Key。
 */
"use client";

import { useEffect } from "react";

const TARGET = "/sandbox-pts/";

export default function SandboxPtsPage() {
  useEffect(() => {
    window.location.replace(TARGET);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-background p-6 text-center">
      <p className="text-sm text-muted-foreground">正在打开 Sandbox-PTS 控制台…</p>
      <a href={TARGET} className="text-sm font-medium text-foreground underline underline-offset-4">
        若未自动跳转，点此进入沙箱平台
      </a>
    </div>
  );
}
