/**
 * top-nav.tsx：顶部全局导航（方案 01）。
 *
 * 只放全局级入口：品牌、6 个模块、全局搜索、环境 IP、通知、帮助、主题、头像。
 * 模块内部的页面（任务/计划任务等）交给左侧局部侧栏，顶栏保持稳定不跳动。
 *
 * 信息降噪：
 *   - 时间与版本不再常驻顶栏；版本收进头像/帮助菜单。
 *   - 环境 IP 收成一个紧凑 chip（直连出口 + 刷新/关闭），全局代理放到悬停提示。
 *   - 屏幕变窄时（<xl）六个模块收进一个模块切换下拉，而不是挤成铁轨。
 */
"use client";

import * as React from "react";

import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  BellIcon,
  BellRingIcon,
  ChevronDownIcon,
  HelpCircleIcon,
  InfoIcon,
  KeyboardIcon,
  LayoutGridIcon,
  Maximize2Icon,
  MenuIcon,
  PanelLeftOpenIcon,
} from "lucide-react";

import { EgressIpNavbar } from "@/app/(main)/_components/egress-ip-banner";
import { SearchDialog } from "@/app/(main)/_components/sidebar/search-dialog";
import { ThemeSwitcher } from "@/app/(main)/_components/sidebar/theme-switcher";
import { UpdateBadge } from "@/app/(main)/_components/update-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { globalModules, moduleForPath } from "@/navigation/sidebar/global-nav";

import { AppearanceControls } from "./appearance-controls";
import { UserMenu } from "./user-menu";

function NotificationMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="通知" title="通知">
          <BellIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>通知</DropdownMenuLabel>
        <div className="px-3 pt-1 pb-4 text-center text-muted-foreground text-xs">暂无新通知</div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/system/notify">
            <BellRingIcon />
            通知推送设置
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HelpMenu({ version }: { version: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="帮助" title="帮助">
          <HelpCircleIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>帮助</DropdownMenuLabel>
        <div className="flex flex-col gap-1 px-2 pt-1 pb-2 text-muted-foreground text-xs">
          <span className="flex items-center gap-2">
            <KeyboardIcon className="size-3.5" />
            <kbd className="rounded border bg-muted px-1">⌘K</kbd> 全局搜索
          </span>
          <span className="flex items-center gap-2">
            <Maximize2Icon className="size-3.5" />
            <kbd className="rounded border bg-muted px-1">⇧F</kbd> 沉浸模式
          </span>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled className="text-muted-foreground">
          <InfoIcon />
          版本 {version || "dev"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModuleSwitcher({ activeLabel }: { activeLabel?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="min-w-0 gap-1.5 xl:hidden">
          <LayoutGridIcon className="size-4" />
          <span className="max-w-24 truncate">{activeLabel ?? "模块"}</span>
          <ChevronDownIcon className="size-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>全局模块</DropdownMenuLabel>
        {globalModules.map((module) => {
          const Icon = module.icon;
          return (
            <DropdownMenuItem key={module.id} asChild>
              <Link href={module.href}>
                <Icon />
                {module.label}
              </Link>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/system/settings">
            <LayoutGridIcon />
            系统配置
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TopNav({
  onOpenMobileNav,
  railHidden = false,
  onExpandRail,
}: {
  onOpenMobileNav: () => void;
  /** 抽屉折叠后局部侧栏已隐藏，在顶栏提供恢复入口。 */
  railHidden?: boolean;
  onExpandRail?: () => void;
}) {
  const pathname = usePathname();
  const active = moduleForPath(pathname);
  const [version, setVersion] = React.useState("");

  React.useEffect(() => {
    api
      .version()
      .then((h) => setVersion((h.version ?? "").replace(/^v(?=\d)/, "")))
      .catch(() => setVersion(""));
  }, []);

  return (
    <header className="relative z-30 flex h-[60px] shrink-0 items-center gap-2 border-b border-border/70 bg-background/45 px-3 backdrop-blur-xl dark:border-white/[0.06] dark:bg-[rgba(10,16,27,0.40)] lg:px-4">
      <Button
        variant="ghost"
        size="icon-sm"
        className="md:hidden"
        onClick={onOpenMobileNav}
        aria-label="打开导航"
        title="打开导航"
      >
        <MenuIcon className="size-4" />
      </Button>

      {railHidden && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="hidden md:inline-flex"
          onClick={onExpandRail}
          aria-label="展开侧栏"
          title="展开侧栏"
        >
          <PanelLeftOpenIcon className="size-4" />
        </Button>
      )}

      <Link prefetch={false} href="/dashboard" className="flex shrink-0 items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="ALKAID" width={28} height={28} className="size-7 rounded-lg" />
        <span className="hidden font-semibold text-[15px] tracking-wide sm:inline">ALKAID</span>
      </Link>

      <span className="mx-1 hidden h-5 w-px shrink-0 bg-border md:block" aria-hidden="true" />

      {/* 宽屏：完整模块导航；窄屏：模块切换下拉 */}
      <nav className="hidden min-w-0 items-center gap-0.5 xl:flex" aria-label="全局导航">
        {globalModules.map((module) => {
          const Icon = module.icon;
          const on = active?.id === module.id;
          return (
            <Link
              key={module.id}
              href={module.href}
              prefetch={false}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-transparent px-2.5 text-[13px] transition-colors",
                on
                  ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              )}
              aria-current={on ? "page" : undefined}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {module.label}
            </Link>
          );
        })}
      </nav>
      <ModuleSwitcher activeLabel={active?.label} />

      <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1 sm:gap-1.5">
        <div className="hidden w-[clamp(190px,23vw,380px)] lg:block">
          <SearchDialog variant="bar" />
        </div>
        <div className="lg:hidden">
          <SearchDialog variant="icon" />
        </div>
        <div className="hidden 2xl:block">
          <EgressIpNavbar compact />
        </div>
        <div className="hidden sm:block">
          <UpdateBadge />
        </div>
        <NotificationMenu />
        <div className="hidden md:block">
          <HelpMenu version={version} />
        </div>
        <div className="hidden sm:block">
          <AppearanceControls />
        </div>
        <div className="hidden sm:block">
          <ThemeSwitcher />
        </div>
        <UserMenu version={version} />
      </div>
    </header>
  );
}
