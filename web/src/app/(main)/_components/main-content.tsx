/**
 * main-content.tsx：主内容区外壳，渲染全局顶栏并在非任务详情页包裹 children。
 * 主要函数/类型：
 *   - MainContent：渲染顶栏（侧栏开关、账号菜单、搜索、主题/布局控制、版本徽标）与页面内容。
 *   - isFullBleed：判断是否为任务详情页，详情页跳过全局头部直接渲染 children。
 */
"use client";

import { type ReactNode, useEffect, useState } from "react";

import { usePathname } from "next/navigation";

import { BackendStatusBanner } from "@/components/backend-status-banner";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

import { EgressIpNavbar, EgressIpProvider } from "./egress-ip-banner";
import { LiveClock } from "./live-clock";
import { AccountSwitcher } from "./sidebar/account-switcher";
import { LayoutControls } from "./sidebar/layout-controls";
import { SearchDialog } from "./sidebar/search-dialog";
import { ThemeSwitcher } from "./sidebar/theme-switcher";
import { UpdateBadge } from "./update-badge";

// 任务详情页保持原样：它自带头部/Tabs 与内边距，这里不再叠加全局头部和 padding。
function isFullBleed(pathname: string) {
  const p = (() => {
    try {
      return decodeURIComponent(pathname);
    } catch {
      return pathname;
    }
  })();
  // 只有任务详情需要全出血（自带头部/Tabs）。不能用前缀判断 ——
  // /function/tasks/approvals 也会命中，结果审批页丢了全局头部和页面留白，
  // 看起来像另一个产品里的页面。
  const normalized = p.replace(/\/+$/, "");
  return normalized === "/function/tasks/detail";
}

export function MainContent({ children }: { children: ReactNode }) {
  return (
    <EgressIpProvider>
      <MainContentInner>{children}</MainContentInner>
    </EgressIpProvider>
  );
}

function MainContentInner({ children }: { children: ReactNode }) {
  const currentUser = useCurrentUser();
  const pathname = usePathname();
  const [version, setVersion] = useState("");

  useEffect(() => {
    api
      .version()
      .then((h) => setVersion((h.version ?? "").replace(/^v(?=\d)/, "")))
      .catch(() => setVersion(""));
  }, []);

  if (isFullBleed(pathname)) {
    return (
      <>
        <BackendStatusBanner />
        <main id="main-content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          {children}
        </main>
      </>
    );
  }

  return (
    <>
      <BackendStatusBanner />
      {/* 跳过导航：键盘/读屏用户按 Tab 第一下就能直达主内容，不用逐个穿过
          顶栏与侧栏的全部控件。视觉上只在获得焦点时出现。 */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:bg-primary focus:text-primary-foreground focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-md focus:px-3 focus:py-1.5 focus:text-sm"
      >
        跳到主内容
      </a>
      <header
        className={cn(
          "flex h-12 shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12",
          "[html[data-navbar-style=sticky]_&]:sticky [html[data-navbar-style=sticky]_&]:top-0 [html[data-navbar-style=sticky]_&]:z-50 [html[data-navbar-style=sticky]_&]:overflow-hidden [html[data-navbar-style=sticky]_&]:rounded-t-[inherit] [html[data-navbar-style=sticky]_&]:bg-background/50 [html[data-navbar-style=sticky]_&]:backdrop-blur-md",
        )}
      >
        <div className="flex min-w-0 w-full items-center gap-3 px-4 lg:gap-4 lg:px-6">
          <div className="flex shrink-0 items-center gap-1 lg:gap-2">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mx-2 data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center"
            />
            <SearchDialog />
          </div>
          <div className="min-w-0 flex-1">
            <EgressIpNavbar />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <LiveClock />
            {version && (
              <span className="font-medium text-muted-foreground text-xs tabular-nums">版本 · {version}</span>
            )}
            <UpdateBadge />
            <LayoutControls />
            <ThemeSwitcher />
            <AccountSwitcher user={currentUser} />
          </div>
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden p-4 outline-none has-data-[content-padding=false]:p-0 md:p-6 md:has-data-[content-padding=false]:p-0"
      >
        {children}
      </main>
    </>
  );
}
