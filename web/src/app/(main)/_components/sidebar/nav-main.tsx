/**
 * nav-main.tsx：侧栏主导航，按分组渲染导航项并处理路由高亮与子菜单展开。
 * 主要函数/类型：
 *   - NavMain：按分组渲染导航列表，并根据当前路径计算高亮/展开态。
 *   - NavItem / NavLinkItem / NavDropdownItem / NavCollapsibleItem：各类导航项渲染组件。
 *   - NavLinkIcon / CollapsedIconFallback / NavItemBadge / InterceptPendingBadge：图标回退与徽标渲染。
 *   - hasSubItems：判断导航项是否为含子项的父项。
 */
"use client";

import * as React from "react";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { ChevronRight } from "lucide-react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { api } from "@/lib/api";
import { IconTile, TONE_BY_NAV_ID } from "@/components/icon-tile";
import { cn } from "@/lib/utils";
import type {
  NavBadge,
  NavGroup,
  NavMainItem,
  NavMainLinkItem,
  NavMainParentItem,
  NavSubEntry,
  NavSubParentItem,
} from "@/navigation/sidebar/sidebar-items";

interface NavMainProps {
  readonly items: readonly NavGroup[];
}
interface NavItemProps {
  readonly item: NavMainItem;
  readonly isItemActive: (item: NavMainItem) => boolean;
  readonly isSubItemActive: (url: string) => boolean;
  readonly isSubmenuOpen: (item: NavMainParentItem) => boolean;
  readonly isNestedOpen: (entry: NavSubParentItem) => boolean;
}

interface NavLinkItemProps {
  readonly item: NavMainLinkItem;
  readonly isActive: boolean;
  readonly showIconFallback: boolean;
}

interface NavLinkIconProps {
  readonly item: NavMainLinkItem;
  readonly showFallback: boolean;
}

interface NavDropdownItemProps {
  readonly item: NavMainParentItem;
  readonly isActive: boolean;
  readonly isSubItemActive: (url: string) => boolean;
}

interface NavCollapsibleItemProps {
  readonly item: NavMainParentItem;
  readonly isActive: boolean;
  readonly defaultOpen: boolean;
  readonly isSubItemActive: (url: string) => boolean;
  readonly isNestedOpen: (entry: NavSubParentItem) => boolean;
}

function CollapsedIconFallback({ title }: { title: string }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-xs font-medium text-[10px] outline">
      {title.slice(0, 1)}
    </span>
  );
}

function hasSubItems(item: NavMainItem): item is NavMainParentItem {
  return Boolean(item.subItems?.length);
}

/** 二级条目是否是可折叠父项（还有第三级）。 */
function isSubParent(entry: NavSubEntry): entry is NavSubParentItem {
  return "subItems" in entry && Array.isArray(entry.subItems) && entry.subItems.length > 0;
}

/** 展开某个一级条目的全部叶子 url（含三级）。 */
function collectEntryUrls(entries: NavSubEntry[]): string[] {
  return entries.flatMap((entry) => (isSubParent(entry) ? entry.subItems.map((sub) => sub.url) : [entry.url]));
}

/** 展开整棵导航的所有叶子 url，用于最长前缀匹配。 */
function collectLeafUrls(groups: readonly NavGroup[]): string[] {
  return groups.flatMap((group) =>
    group.items.flatMap((item) => (hasSubItems(item) ? collectEntryUrls(item.subItems) : [item.url])),
  );
}

export function NavMain({ items }: NavMainProps) {
  const rawPath = usePathname();
  // 路由段含中文，pathname 可能是百分号编码，解码后再与导航 url 比较，保证高亮命中。
  const path = (() => {
    try {
      return decodeURIComponent(rawPath);
    } catch {
      return rawPath;
    }
  })();

  // 收集所有叶子 url（含三级）
  const leafUrls = React.useMemo(() => collectLeafUrls(items), [items]);

  // 最长前缀匹配：导航里存在互为前缀的路径（/system/intercept 与
  // /system/intercept/assets）。逐个 startsWith 会让父项在子项的页面也亮起，
  // 所以统一选出唯一的最长命中项。
  const activeUrl = React.useMemo(() => {
    let best = "";
    for (const url of leafUrls) {
      if ((path === url || path.startsWith(`${url}/`)) && url.length > best.length) best = url;
    }
    return best;
  }, [leafUrls, path]);

  const isItemActive = (item: NavMainItem) => {
    if (hasSubItems(item)) {
      return collectEntryUrls(item.subItems).includes(activeUrl);
    }

    return item.url === activeUrl;
  };

  const isSubItemActive = (url: string) => {
    return url === activeUrl;
  };

  const isSubmenuOpen = (item: NavMainParentItem) => {
    return collectEntryUrls(item.subItems).includes(activeUrl);
  };

  // 三级父项（如 拦截规则）是否展开：其下链接命中当前路由
  const isNestedOpen = (entry: NavSubParentItem) => {
    return entry.subItems.some((sub) => sub.url === activeUrl);
  };

  return (
    <>
      {items.map((group) => (
        <SidebarGroup key={group.id}>
          {group.label && (
            <SidebarGroupLabel className="group-data-[collapsible=icon]:pointer-events-none">
              {group.label}
            </SidebarGroupLabel>
          )}
          <SidebarGroupContent>
            <SidebarMenu>
              {group.items.map((item) => (
                <NavItem
                  key={item.id}
                  item={item}
                  isItemActive={isItemActive}
                  isSubItemActive={isSubItemActive}
                  isSubmenuOpen={isSubmenuOpen}
                  isNestedOpen={isNestedOpen}
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </>
  );
}

function NavItem({ item, isItemActive, isSubItemActive, isSubmenuOpen, isNestedOpen }: NavItemProps) {
  const { state, isMobile } = useSidebar();
  const isCollapsedDesktop = state === "collapsed" && !isMobile;

  if (!hasSubItems(item)) {
    return <NavLinkItem item={item} isActive={isItemActive(item)} showIconFallback={isCollapsedDesktop} />;
  }

  if (isCollapsedDesktop) {
    return <NavDropdownItem item={item} isActive={isItemActive(item)} isSubItemActive={isSubItemActive} />;
  }

  return (
    // 展开态下只高亮具体模块，分栏标题只负责展开、不抢底色 ——
    // 否则「拦截审批 / 拦截审批」两行同时点亮，看起来像选中了两项。
    <NavCollapsibleItem
      item={item}
      isActive={false}
      defaultOpen={isSubmenuOpen(item)}
      isSubItemActive={isSubItemActive}
      isNestedOpen={isNestedOpen}
    />
  );
}

// InterceptPendingBadge polls /api/intercept/pending every 5 s and shows a red
// count badge when there are unresolved approval requests.
function InterceptPendingBadge() {
  const [count, setCount] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    async function poll() {
      try {
        const summary = await api.interceptPendingSummary();
        if (live) setCount(summary.count);
      } catch {
        /* ignore */
      }
    }
    poll();
    const t = setInterval(poll, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  if (count === 0) return null;
  return (
    <SidebarMenuBadge className="flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold leading-none text-white shadow-sm ring-1 ring-amber-400/40">
      {count > 99 ? "99+" : count}
    </SidebarMenuBadge>
  );
}

/** 子项用的小号待办徽标：与顶级项的 InterceptPendingBadge 同源同轮询。 */
function SubItemPendingBadge() {
  const [count, setCount] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    async function poll() {
      try {
        const summary = await api.interceptPendingSummary();
        if (live) setCount(summary.count);
      } catch {
        /* ignore */
      }
    }
    poll();
    const t = setInterval(poll, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  if (count === 0) return null;
  return (
    <span className="ml-auto flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 font-semibold text-[10px] text-white leading-none">
      {count > 99 ? "99+" : count}
    </span>
  );
}

function NavLinkItem({ item, isActive, showIconFallback }: NavLinkItemProps) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild aria-disabled={item.disabled} tooltip={item.title} isActive={isActive}>
        <Link
          prefetch={false}
          href={item.url}
          target={item.newTab ? "_blank" : undefined}
          rel={item.newTab ? "noreferrer" : undefined}
        >
          <NavLinkIcon item={item} showFallback={showIconFallback} />
          <span>{item.title}</span>
        </Link>
      </SidebarMenuButton>
      {item.id === "approvals" ? <InterceptPendingBadge /> : <NavItemBadge badge={item.badge} />}
    </SidebarMenuItem>
  );
}

function NavLinkIcon({ item, showFallback }: NavLinkIconProps) {
  const Icon = item.icon;

  if (Icon) {
    return <IconTile icon={<Icon />} tone={TONE_BY_NAV_ID[item.id] ?? "blue"} size="sm" />;
  }

  if (showFallback) {
    return <CollapsedIconFallback title={item.title} />;
  }

  return null;
}

function NavDropdownItem({ item, isActive, isSubItemActive }: NavDropdownItemProps) {
  const Icon = item.icon;

  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton tooltip={item.title} isActive={isActive} disabled={item.disabled}>
            {Icon ? <IconTile icon={<Icon />} tone={TONE_BY_NAV_ID[item.id] ?? "blue"} size="sm" /> : <CollapsedIconFallback title={item.title} />}
            <span>{item.title}</span>
          </SidebarMenuButton>
        </DropdownMenuTrigger>

        <DropdownMenuContent side="right" align="start" sideOffset={12} className="w-48">
          <DropdownMenuGroup>
            {item.subItems.map((subItem) => {
              const SubIcon = subItem.icon;

              // 折叠成图标栏时，带第三级的条目（拦截规则）用 Radix 子菜单承载，
              // 避免把三级链接压平成一层而丢失层级。
              if (isSubParent(subItem)) {
                return (
                  <DropdownMenuSub key={subItem.id}>
                    <DropdownMenuSubTrigger className="flex items-center gap-2">
                      {SubIcon && <SubIcon />}
                      <span>{subItem.title}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-44">
                      {subItem.subItems.map((leaf) => {
                        const LeafIcon = leaf.icon;

                        return (
                          <DropdownMenuItem key={leaf.id} asChild>
                            <Link
                              prefetch={false}
                              href={leaf.url}
                              aria-current={isSubItemActive(leaf.url) ? "page" : undefined}
                              className="flex items-center gap-2"
                            >
                              {LeafIcon && <LeafIcon />}
                              <span>{leaf.title}</span>
                            </Link>
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                );
              }

              return (
                <DropdownMenuItem key={subItem.id} asChild disabled={subItem.disabled}>
                  <Link
                    prefetch={false}
                    href={subItem.url}
                    target={subItem.newTab ? "_blank" : undefined}
                    rel={subItem.newTab ? "noreferrer" : undefined}
                    aria-current={isSubItemActive(subItem.url) ? "page" : undefined}
                    className="flex items-center gap-2"
                  >
                    {SubIcon && <SubIcon />}
                    <span>{subItem.title}</span>
                  </Link>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

function NavCollapsibleItem({ item, isActive, defaultOpen, isSubItemActive, isNestedOpen }: NavCollapsibleItemProps) {
  const Icon = item.icon;

  return (
    <Collapsible asChild defaultOpen={defaultOpen} className="group/collapsible">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={item.title} isActive={isActive} disabled={item.disabled}>
            {Icon ? <IconTile icon={<Icon />} tone={TONE_BY_NAV_ID[item.id] ?? "blue"} size="sm" /> : null}
            <span>{item.title}</span>
            <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <NavItemBadge badge={item.badge} />

        <CollapsibleContent>
          <SidebarMenuSub>
            {item.subItems.map((subItem) => (
              <NavSubEntryRow
                key={subItem.id}
                entry={subItem}
                isSubItemActive={isSubItemActive}
                isNestedOpen={isNestedOpen}
              />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

/**
 * NavSubEntryRow：二级条目。叶子渲染成链接；带第三级（如「拦截规则」）
 * 渲染成可再折叠的小节，缩进一层。
 */
function NavSubEntryRow({
  entry,
  isSubItemActive,
  isNestedOpen,
}: {
  entry: NavSubEntry;
  isSubItemActive: (url: string) => boolean;
  isNestedOpen: (entry: NavSubParentItem) => boolean;
}) {
  const Icon = entry.icon;

  if (isSubParent(entry)) {
    return (
      <SidebarMenuSubItem>
        <Collapsible defaultOpen={isNestedOpen(entry)} className="group/nested">
          <CollapsibleTrigger asChild>
            <SidebarMenuSubButton className="cursor-pointer">
              {Icon && <Icon />}
              <span>{entry.title}</span>
              <ChevronRight className="ml-auto size-3.5 transition-transform duration-200 group-data-[state=open]/nested:rotate-90" />
            </SidebarMenuSubButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SidebarMenuSub className="ml-2">
              {entry.subItems.map((leaf) => {
                const LeafIcon = leaf.icon;

                return (
                  <SidebarMenuSubItem key={leaf.id}>
                    <SidebarMenuSubButton asChild isActive={isSubItemActive(leaf.url)}>
                      <Link prefetch={false} href={leaf.url}>
                        {LeafIcon && <LeafIcon />}
                        <span>{leaf.title}</span>
                      </Link>
                    </SidebarMenuSubButton>
                  </SidebarMenuSubItem>
                );
              })}
            </SidebarMenuSub>
          </CollapsibleContent>
        </Collapsible>
      </SidebarMenuSubItem>
    );
  }

  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton asChild aria-disabled={entry.disabled} isActive={isSubItemActive(entry.url)}>
        <Link
          prefetch={false}
          href={entry.url}
          target={entry.newTab ? "_blank" : undefined}
          rel={entry.newTab ? "noreferrer" : undefined}
        >
          {Icon && <Icon />}
          <span>{entry.title}</span>
          {/* 审批待办数：子项也要显示，否则"有活要处置"这件事
              藏在二级菜单里没人看得见。 */}
          {entry.id === "approvals" ? <SubItemPendingBadge /> : null}
        </Link>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  );
}

function NavItemBadge({ badge }: { badge?: NavBadge }) {
  if (!badge) {
    return null;
  }

  return (
    <SidebarMenuBadge
      className={cn(
        "rounded-sm border capitalize",
        badge === "new" &&
          "border-green-600 text-green-600 peer-hover/menu-button:text-green-600 peer-data-active/menu-button:text-green-600",
        badge === "soon" && "border-muted-foreground text-muted-foreground",
      )}
    >
      {badge}
    </SidebarMenuBadge>
  );
}
