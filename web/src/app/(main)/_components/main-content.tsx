/**
 * main-content.tsx：主内容区外壳。
 *
 * 新导航把全局顶栏放在 AppShell 里，这里只负责：
 *   - BackendStatusBanner（后端不可达提示）
 *   - 跳转到主内容的无障碍入口
 *   - 内容区的滚动与内边距（任务详情页全出血，不加 padding）
 */
"use client";

import type { ReactNode } from "react";

import { usePathname } from "next/navigation";

import { BackendStatusBanner } from "@/components/backend-status-banner";
import { cn } from "@/lib/utils";

// 任务详情页与任务列表页保持全出血：它们自带工具条/面板边界，这里不再叠加
// 一层 padding；否则任务列表会在外层玻璃面板内又缩进一圈，形成空白和盒中盒。
function normalizedPathname(pathname: string) {
  try {
    return decodeURIComponent(pathname).replace(/\/+$/, "");
  } catch {
    return pathname.replace(/\/+$/, "");
  }
}

function isFullBleed(pathname: string) {
  const normalized = normalizedPathname(pathname);
  return normalized === "/function/tasks" || normalized === "/function/tasks/detail" || normalized === "/function/sandbox-pts";
}

export function MainContent({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // 任务列表全出血只去掉外 padding，长表格仍必须由 main 纵向滚动。
  // 不能套用详情页的 overflow-hidden（详情/对话页自带内部滚动容器）。
  const isTaskList = normalizedPathname(pathname) === "/function/tasks";
  const fullBleed = isFullBleed(pathname);

  return (
    <>
      <BackendStatusBanner />
      {/* 跳过导航：键盘/读屏用户按 Tab 第一下就能直达主内容。 */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:bg-primary focus:text-primary-foreground focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-md focus:px-3 focus:py-1.5 focus:text-sm"
      >
        跳到主内容
      </a>
      <main
        id="main-content"
        tabIndex={-1}
        className={cn(
          "min-h-0 min-w-0 flex-1 outline-none",
          isTaskList
            ? "overflow-x-hidden overflow-y-auto"
            : fullBleed
            ? "flex flex-col overflow-hidden"
            : "overflow-x-hidden overflow-y-auto p-4 md:p-6 [html[data-content-layout=centered]_&]:mx-auto [html[data-content-layout=centered]_&]:w-full [html[data-content-layout=centered]_&]:max-w-screen-2xl",
        )}
      >
        {children}
      </main>
    </>
  );
}
