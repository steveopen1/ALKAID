/**
 * app-sidebar.tsx：应用侧栏根组件，组装侧栏头部 Logo、主导航与底部用户菜单。
 * 主要函数/类型：
 *   - AppSidebar：根据偏好存储同步侧栏 variant/collapsible 并渲染整体结构。
 */
"use client";

import Link from "next/link";

import { useShallow } from "zustand/react/shallow";

import { SidebarResizer } from "@/components/sidebar-resizer";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { APP_CONFIG } from "@/config/app-config";
import { useCurrentUser } from "@/hooks/use-current-user";
import { sidebarItems } from "@/navigation/sidebar/sidebar-items";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import { NavMain } from "./nav-main";
import { NavUser } from "./nav-user";

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const currentUser = useCurrentUser();
  const { sidebarVariant, sidebarCollapsible, isSynced } = usePreferencesStore(
    useShallow((s) => ({
      sidebarVariant: s.sidebarVariant,
      sidebarCollapsible: s.sidebarCollapsible,
      isSynced: s.isSynced,
    })),
  );

  const variant = isSynced ? sidebarVariant : props.variant;
  const collapsible = isSynced ? sidebarCollapsible : props.collapsible;

  return (
    <Sidebar {...props} variant={variant} collapsible={collapsible}>
      <SidebarHeader>
        {/* 品牌 + 折叠按钮同一行：参考图的侧栏右上角就是一个「‹」折叠键，
            不必再跑到顶栏去点。折叠成图标栏时按钮自动隐藏（那里没地方放）。 */}
        <div className="flex items-center gap-1">
          <SidebarMenu className="min-w-0 flex-1">
            <SidebarMenuItem>
              <SidebarMenuButton asChild>
                <Link prefetch={false} href="/function/tasks">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo.png" alt="ALKAID" width={36} height={36} className="shrink-0 rounded-lg" />
                  <span className="truncate font-semibold text-base group-data-[collapsible=icon]:hidden">
                    {APP_CONFIG.name}
                  </span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
          <SidebarTrigger className="shrink-0 group-data-[collapsible=icon]:hidden" />
        </div>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={sidebarItems} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={currentUser} />
      </SidebarFooter>
      {/* 拖拽调整侧栏宽度。渲染在 Sidebar 内部以便拿到 useSidebar 的折叠状态；
          元素自身是 fixed 定位，不参与侧栏的 flex 布局。 */}
      <SidebarResizer />
    </Sidebar>
  );
}
