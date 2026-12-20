/**
 * module-rail.tsx：当前业务模块的局部侧栏（方案 01 的左侧部分）。
 *
 * 只有进入某个模块时才出现，内容来自 global-nav 的 sections；顶部是模块名，
 * 底部是沉浸模式。桌面端可收成图标栏，移动端以 Sheet 呈现「全局模块 + 当前模块」。
 */
"use client";

import * as React from "react";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { BellRingIcon, ExternalLinkIcon, Maximize2Icon, PanelLeftCloseIcon, PanelLeftOpenIcon, Settings2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  type GlobalModule,
  globalModules,
  isNavActive,
  type LocalNavItem,
  type LocalNavLink,
  systemLinks,
} from "@/navigation/sidebar/global-nav";

function isLink(item: LocalNavItem): item is LocalNavLink {
  return "url" in item;
}

/**
 * PendingApprovalBadge：审批记录上的待处理数。
 *
 * 旧侧栏在「拦截审批」上挂了这个红色计数，新导航迁移时漏掉了；
 * 审批是低频但需要及时处理的入口，不能只靠进入页面才发现。
 * 共用旧的 /api/intercept/pending 轮询（5s），收起成图标栏时退化成红点。
 */
function PendingApprovalBadge({ collapsed }: { collapsed: boolean }) {
  const [count, setCount] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .interceptPendingSummary()
        .then((summary) => {
          if (alive) setCount(summary.count);
        })
        .catch(() => {
          // 失败保留上一次计数，下一轮重试。
        });
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (count <= 0) return null;
  if (collapsed) {
    return (
      <span
        className="absolute top-1 right-1 size-1.5 rounded-full bg-rose-500"
        title={`${count} 条待审批`}
        aria-label={`${count} 条待审批`}
      />
    );
  }
  return (
    <span
      className="ml-auto shrink-0 rounded-full bg-rose-500/15 px-1.5 text-[10px] font-medium text-rose-500 tabular-nums"
      title={`${count} 条待审批`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function LocalLinks({
  module,
  collapsed,
  onNavigate,
}: {
  module: GlobalModule;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  return (
    <div className="flex flex-col gap-1">
      {module.sections.map((section, index) => (
        <div key={section.label ?? `section-${index}`} className="flex flex-col gap-0.5">
          {section.label && !collapsed && (
            <div className="px-2.5 pt-3 pb-1 font-medium text-[10px] text-muted-foreground tracking-wider">
              {section.label}
            </div>
          )}
          {section.items.map((item) => {
            if (isLink(item)) {
              const Icon = item.icon;
              const external = Boolean(item.external);
              // 外部/独立页入口不在 ALKAID 路由内，不做当前页高亮。
              const on = !external && isNavActive(pathname, item.url);
              const cls = cn(
                "flex h-9 items-center gap-2.5 rounded-md text-sm transition-colors",
                collapsed ? "justify-center px-0" : "px-2.5",
                on
                  ? "border-ring/30 bg-ring/[0.04] font-medium text-foreground relative before:absolute before:left-0.5 before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-full before:bg-ring before:shadow-[0_0_8px_rgba(129,167,255,0.65)]"
                  : "border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              );
              const content = (
                <>
                  {Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : <span className="size-4" />}
                  {!collapsed && <span className="min-w-0 flex-1 truncate">{item.title}</span>}
                  {!collapsed && external && (
                    <ExternalLinkIcon className="size-3 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                  )}
                  {item.id === "approvals" && <PendingApprovalBadge collapsed={collapsed} />}
                </>
              );
              if (external) {
                // 独立控制台（如沙箱平台）：新标签页整页打开，不影响 ALKAID 当前页面状态。
                return (
                  <a
                    key={item.id}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={onNavigate}
                    title={collapsed ? `${item.title}（新标签页打开）` : "在新标签页打开独立控制台"}
                    aria-label={`${item.title}（新标签页打开）`}
                    className={cls}
                  >
                    {content}
                  </a>
                );
              }
              return (
                <Link
                  key={item.id}
                  href={item.url}
                  prefetch={false}
                  onClick={onNavigate}
                  title={collapsed ? item.title : undefined}
                  aria-current={on ? "page" : undefined}
                  className={cls}
                >
                  {content}
                </Link>
              );
            }

            const ParentIcon = item.icon;
            if (collapsed) {
              return (
                <div key={item.id} className="flex flex-col gap-0.5">
                  {item.children.map((child) => {
                    const ChildIcon = child.icon;
                    const on = isNavActive(pathname, child.url);
                    return (
                      <Link
                        key={child.id}
                        href={child.url}
                        prefetch={false}
                        onClick={onNavigate}
                        title={child.title}
                        aria-current={on ? "page" : undefined}
                        className={cn(
                          "relative flex h-9 items-center justify-center rounded-md border transition-colors",
                          on
                            ? "border-ring/30 bg-ring/[0.04] text-foreground relative before:absolute before:left-0.5 before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-full before:bg-ring before:shadow-[0_0_8px_rgba(129,167,255,0.65)]"
                            : "border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                        )}
                      >
                        {ChildIcon ? <ChildIcon className="size-4" aria-hidden="true" /> : null}
                      </Link>
                    );
                  })}
                </div>
              );
            }

            return (
              <div key={item.id} className="flex flex-col gap-0.5">
                <div className="flex h-8 items-center gap-2 px-2.5 font-medium text-[11px] text-muted-foreground">
                  {ParentIcon ? <ParentIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
                  {item.title}
                </div>
                <div className="ml-3 flex flex-col gap-0.5 border-border/60 border-l pl-2">
                  {item.children.map((child) => {
                    const ChildIcon = child.icon;
                    const on = isNavActive(pathname, child.url);
                    return (
                      <Link
                        key={child.id}
                        href={child.url}
                        prefetch={false}
                        onClick={onNavigate}
                        aria-current={on ? "page" : undefined}
                        className={cn(
                          "relative flex h-8 items-center gap-2 rounded-md border px-2 text-[13px] transition-colors",
                          on
                            ? "border-ring/30 bg-ring/[0.04] font-medium text-foreground relative before:absolute before:left-0.5 before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-full before:bg-ring before:shadow-[0_0_8px_rgba(129,167,255,0.65)]"
                            : "border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                        )}
                      >
                        {ChildIcon ? <ChildIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
                        <span className="min-w-0 flex-1 truncate">{child.title}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function ImmersiveButton({ collapsed, onImmersive }: { collapsed: boolean; onImmersive: () => void }) {
  return (
    <button
      type="button"
      onClick={onImmersive}
      title="沉浸模式（⇧F）"
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-md border border-border/60 bg-muted/20 text-muted-foreground text-xs transition-colors hover:bg-accent/50 hover:text-foreground",
        collapsed ? "justify-center px-0" : "px-2.5",
      )}
    >
      <Maximize2Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {!collapsed && (
        <>
          <span className="flex-1 text-left">沉浸模式</span>
          <kbd className="rounded border bg-background/60 px-1 text-[10px]">⇧F</kbd>
        </>
      )}
    </button>
  );
}

export function ModuleRail({
  module,
  variant = "inset",
  desktopHidden = false,
  width = 232,
  collapsed,
  onToggleCollapsed,
  onImmersive,
  mobileOpen,
  onMobileOpenChange,
}: {
  module?: GlobalModule;
  variant?: "inset" | "sidebar" | "floating";
  /** 抽屉折叠后隐藏桌面侧栏，但保留移动端 Sheet。 */
  desktopHidden?: boolean;
  /** 展开态宽度（可拖拽调整）。 */
  width?: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onImmersive: () => void;
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
}) {
  const headerLabel = module?.label ?? "导航";
  const HeaderIcon = module?.icon;

  return (
    <>
      {/* 桌面局部侧栏 */}
      <aside
        className={cn(
          "app-glass-rail shrink-0 flex-col overflow-hidden border border-border/70 bg-sidebar/45 backdrop-blur-xl transition-[width] duration-200 dark:border-white/[0.06]",
          desktopHidden ? "hidden" : "hidden lg:flex",
          variant === "sidebar"
            ? "rounded-none border-y-0 border-l-0 shadow-none"
            : variant === "floating"
              ? "rounded-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_26px_58px_-24px_rgba(0,0,0,0.92)]"
              : "rounded-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_18px_44px_-28px_rgba(0,0,0,0.8)]",
          collapsed ? "w-14" : "",
        )}
        style={collapsed ? undefined : { width }}
        aria-label={`${headerLabel}导航`}
      >
        <div className={cn("flex h-12 shrink-0 items-center gap-2", collapsed ? "justify-center px-1" : "px-3")}>
          {HeaderIcon ? <HeaderIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
          {!collapsed && <span className="min-w-0 flex-1 truncate font-medium text-sm">{headerLabel}</span>}
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn("text-muted-foreground", collapsed && "hidden")}
            onClick={onToggleCollapsed}
            aria-label="收起侧栏"
            title="收起侧栏"
          >
            <PanelLeftCloseIcon className="size-3.5" />
          </Button>
        </div>
        {collapsed && (
          <div className="flex justify-center pb-1">
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground"
              onClick={onToggleCollapsed}
              aria-label="展开侧栏"
              title="展开侧栏"
            >
              <PanelLeftOpenIcon className="size-3.5" />
            </Button>
          </div>
        )}

        <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {module ? <LocalLinks module={module} collapsed={collapsed} /> : null}
        </nav>

        <div className="shrink-0 border-t p-2">
          <ImmersiveButton collapsed={collapsed} onImmersive={onImmersive} />
        </div>
      </aside>

      {/* 移动端：全局模块 + 当前模块局部导航 */}
      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent side="left" className="w-[286px] p-0">
          <SheetTitle className="sr-only">导航</SheetTitle>
          <SheetDescription className="sr-only">全局模块与当前模块的页面导航</SheetDescription>
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="ALKAID" width={28} height={28} className="size-7 rounded-lg" />
              <span className="font-semibold tracking-wide">ALKAID</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <div className="px-2.5 pb-1 font-medium text-[10px] text-muted-foreground tracking-wider">全局</div>
              <div className="flex flex-col gap-0.5">
                {globalModules.map((item) => {
                  const Icon = item.icon;
                  const on = module?.id === item.id;
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      prefetch={false}
                      onClick={() => onMobileOpenChange(false)}
                      className={cn(
                        "relative flex h-9 items-center gap-2.5 rounded-md border px-2.5 text-sm transition-colors",
                        on
                          ? "border-ring/30 bg-ring/[0.04] font-medium text-foreground relative before:absolute before:left-0.5 before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-full before:bg-ring before:shadow-[0_0_8px_rgba(129,167,255,0.65)]"
                          : "border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                      )}
                    >
                      <Icon className="size-4 shrink-0" />
                      {item.label}
                    </Link>
                  );
                })}
              </div>

              {module && module.sections.length > 0 && (
                <>
                  <div className="mt-4 px-2.5 pb-1 font-medium text-[10px] text-muted-foreground tracking-wider">
                    {module.label}
                  </div>
                  <LocalLinks module={module} collapsed={false} onNavigate={() => onMobileOpenChange(false)} />
                </>
              )}
            </div>
            <div className="shrink-0 border-t p-3">
              <div className="mb-2 flex flex-col gap-0.5">
                {systemLinks.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.id}
                      href={item.url}
                      prefetch={false}
                      onClick={() => onMobileOpenChange(false)}
                      className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-muted-foreground text-sm hover:bg-accent/50 hover:text-foreground"
                    >
                      {Icon ? <Icon className="size-4 shrink-0" /> : <Settings2Icon className="size-4" />}
                      {item.title}
                    </Link>
                  );
                })}
              </div>
              <ImmersiveButton collapsed={false} onImmersive={onImmersive} />
              <div className="mt-2 flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                <BellRingIcon className="size-3" />
                通知与系统入口已收进头像菜单
              </div>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
