/**
 * app-shell.tsx：(main) 路由组的整体外壳（方案 01）。
 *
 * 结构：顶部全局导航 → 左侧当前模块的局部侧栏 → 内容区。
 * 局部侧栏可收起成图标栏；沉浸模式会同时隐藏顶部与侧栏，给排查漏洞/看大表
 * 留出整屏空间，右上角保留一个退出按钮，⇧F 可切换。
 */
"use client";

import * as React from "react";

import { usePathname } from "next/navigation";

import { Minimize2Icon } from "lucide-react";

import { EgressIpProvider } from "@/app/(main)/_components/egress-ip-banner";
import { cn } from "@/lib/utils";
import { moduleForPath } from "@/navigation/sidebar/global-nav";

import { MainContent } from "../main-content";
import { ModuleRail } from "./module-rail";
import { TopNav } from "./top-nav";

const RAIL_COLLAPSED_KEY = "alkaid_rail_collapsed";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const activeModule = moduleForPath(pathname);
  const [railCollapsed, setRailCollapsed] = React.useState(false);
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [immersive, setImmersive] = React.useState(false);

  // 折叠状态放 localStorage：不同模块之间保持一致，刷新不跳。
  React.useEffect(() => {
    try {
      setRailCollapsed(window.localStorage.getItem(RAIL_COLLAPSED_KEY) === "1");
    } catch {
      // 隐私模式禁用 storage 时保持默认展开。
    }
  }, []);

  const toggleRail = React.useCallback(() => {
    setRailCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(RAIL_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // 忽略 storage 写入失败。
      }
      return next;
    });
  }, []);

  // 路由变化后收起移动端抽屉，避免停留在旧页面的导航上。
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname 是关闭抽屉的触发条件。
  React.useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  // ⇧F 沉浸模式。在输入框里不拦截，避免影响正常输入大写 F。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "F" && event.key !== "f") return;
      if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      event.preventDefault();
      setImmersive((value) => !value);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <EgressIpProvider>
      <div className="flex h-svh min-h-0 flex-col overflow-hidden">
        {!immersive && <TopNav onOpenMobileNav={() => setMobileNavOpen(true)} />}
        <div className={cn("flex min-h-0 flex-1", immersive ? "" : "gap-2 p-2")}>
          {!immersive && (
            <ModuleRail
              module={activeModule}
              collapsed={railCollapsed}
              onToggleCollapsed={toggleRail}
              onImmersive={() => {
                setMobileNavOpen(false);
                setImmersive(true);
              }}
              mobileOpen={mobileNavOpen}
              onMobileOpenChange={setMobileNavOpen}
            />
          )}
          <div
            className={cn(
              "relative flex min-w-0 flex-1 flex-col",
              !immersive &&
                "app-glass-panel overflow-hidden rounded-2xl border border-border/70 bg-card/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_22px_52px_-26px_rgba(0,0,0,0.85)] backdrop-blur-[5px] dark:border-white/[0.06] dark:bg-[rgba(38,48,68,0.50)]",
            )}
          >
            {immersive && (
              <button
                type="button"
                onClick={() => setImmersive(false)}
                className="absolute top-3 right-3 z-40 flex items-center gap-1.5 rounded-full border border-border/70 bg-card/90 px-3 py-1.5 text-xs shadow-lg backdrop-blur transition-colors hover:bg-accent"
                title="退出沉浸模式（⇧F）"
              >
                <Minimize2Icon className="size-3.5" />
                退出沉浸
              </button>
            )}
            <MainContent>{children}</MainContent>
          </div>
        </div>
      </div>
    </EgressIpProvider>
  );
}
