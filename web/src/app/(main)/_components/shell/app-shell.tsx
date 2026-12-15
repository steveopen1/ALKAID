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

import { AnnualReportDialog } from "@/app/(main)/_components/annual-report-dialog";
import { EgressIpProvider } from "@/app/(main)/_components/egress-ip-banner";
import { cn } from "@/lib/utils";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";
import { moduleForPath } from "@/navigation/sidebar/global-nav";

import { MainContent } from "../main-content";
import { ModuleRail } from "./module-rail";
import { TopNav } from "./top-nav";

const RAIL_COLLAPSED_KEY = "alkaid_rail_collapsed";
const RAIL_WIDTH_KEY = "alkaid_rail_width";
const RAIL_WIDTH_MIN = 200;
const RAIL_WIDTH_MAX = 320;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const activeModule = moduleForPath(pathname);
  const [railCollapsed, setRailCollapsed] = React.useState(false);
  const [railWidth, setRailWidth] = React.useState(232);
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [immersive, setImmersive] = React.useState(false);
  const [navHidden, setNavHidden] = React.useState(false);
  const sidebarVariant = usePreferencesStore((s) => s.sidebarVariant);
  const sidebarCollapsible = usePreferencesStore((s) => s.sidebarCollapsible);
  const navbarStyle = usePreferencesStore((s) => s.navbarStyle);

  // 折叠状态放 localStorage：不同模块之间保持一致，刷新不跳。
  React.useEffect(() => {
    try {
      setRailCollapsed(window.localStorage.getItem(RAIL_COLLAPSED_KEY) === "1");
      const savedWidth = Number(window.localStorage.getItem(RAIL_WIDTH_KEY));
      if (Number.isFinite(savedWidth) && savedWidth >= RAIL_WIDTH_MIN && savedWidth <= RAIL_WIDTH_MAX) {
        setRailWidth(savedWidth);
      }
    } catch {
      // 隐私模式禁用 storage 时保持默认。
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

  // 拖拽调整局部侧栏宽度（旧侧栏的 SidebarResizer 能力，迁移时补回）。
  const startRailResize = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = railWidth;
      const clamp = (value: number) => Math.min(RAIL_WIDTH_MAX, Math.max(RAIL_WIDTH_MIN, value));
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const move = (ev: PointerEvent) => setRailWidth(clamp(startWidth + ev.clientX - startX));
      const up = () => {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        setRailWidth((value) => {
          try {
            window.localStorage.setItem(RAIL_WIDTH_KEY, String(value));
          } catch {
            // 忽略 storage 写入失败。
          }
          return value;
        });
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
    },
    [railWidth],
  );

  // 路由变化后收起移动端抽屉，避免停留在旧页面的导航上。
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname 是关闭抽屉的触发条件。
  React.useEffect(() => {
    setMobileNavOpen(false);
    setNavHidden(false);
  }, [pathname]);

  // 顶栏行为「随滚动」：下滚隐藏、上滚出现。吸顶模式始终显示。
  // 内容区的滚动容器是 #main-content（全出血详情页自身不滚动，保持不变）。
  React.useEffect(() => {
    if (navbarStyle !== "scroll" || immersive) {
      setNavHidden(false);
      return;
    }
    let last = 0;
    let frame = 0;
    const el = document.getElementById("main-content");
    if (!el) return;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const y = el.scrollTop;
        if (y > 32 && y > last + 2) setNavHidden(true);
        else if (y < last - 2) setNavHidden(false);
        last = y;
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [navbarStyle, pathname, immersive]);

  const offcanvas = sidebarCollapsible === "offcanvas";
  const railHidden = railCollapsed && offcanvas;
  const rowClass =
    sidebarVariant === "sidebar" ? "gap-0 p-0" : sidebarVariant === "floating" ? "gap-3 p-3" : "gap-2 p-2";
  const panelClass =
    sidebarVariant === "sidebar"
      ? "app-glass-panel overflow-hidden rounded-none border-0 shadow-none backdrop-blur-[6px]"
      : sidebarVariant === "floating"
        ? "app-glass-panel overflow-hidden rounded-2xl border border-border/70 bg-card/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_28px_64px_-24px_rgba(0,0,0,0.92)] backdrop-blur-[6px] dark:border-white/[0.06]"
        : "app-glass-panel overflow-hidden rounded-2xl border border-border/70 bg-card/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_22px_52px_-26px_rgba(0,0,0,0.85)] backdrop-blur-[6px] dark:border-white/[0.06]";

  // ⇧F 沉浸模式。在输入框里不拦截，避免影响正常输入大写 F。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // ⌘B / Ctrl+B：与旧 SidebarProvider 一致，收起/展开当前模块侧栏。
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        toggleRail();
        return;
      }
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
  }, [toggleRail]);

  return (
    <EgressIpProvider>
      <div className="flex h-svh min-h-0 flex-col overflow-hidden">
        {!immersive && !navHidden && (
          <TopNav onOpenMobileNav={() => setMobileNavOpen(true)} railHidden={railHidden} onExpandRail={toggleRail} />
        )}
        <div className={cn("flex min-h-0 flex-1", immersive ? "" : rowClass)}>
          {!immersive && (
            <ModuleRail
              module={activeModule}
              variant={sidebarVariant}
              desktopHidden={railHidden}
              width={railWidth}
              collapsed={railCollapsed && !offcanvas}
              onToggleCollapsed={toggleRail}
              onImmersive={() => {
                setMobileNavOpen(false);
                setImmersive(true);
              }}
              mobileOpen={mobileNavOpen}
              onMobileOpenChange={setMobileNavOpen}
            />
          )}
          {!immersive && !railHidden && !railCollapsed && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整侧栏宽度"
              onPointerDown={startRailResize}
              className="hidden w-1.5 shrink-0 cursor-col-resize rounded-full bg-transparent transition-colors hover:bg-primary/25 md:block"
            />
          )}
          <div className={cn("relative flex min-w-0 flex-1 flex-col", !immersive && panelClass)}>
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
        <AnnualReportDialog />
      </div>
    </EgressIpProvider>
  );
}
