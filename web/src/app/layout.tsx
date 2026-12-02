/**
 * layout.tsx：应用根布局，负责 metadata、主题/偏好启动脚本、字体变量以及全局 Provider（Tooltip、Preferences、Toaster）。
 * 主要函数/类型：
 *   - metadata：站点标题与描述
 *   - RootLayout：渲染 html/body 并挂载全部全局 Provider
 */
import type { ReactNode } from "react";

import type { Metadata } from "next";

import { AbyssBackdrop } from "@/components/abyss-backdrop";
import { PollGuardMount } from "@/components/poll-guard-mount";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { APP_CONFIG } from "@/config/app-config";
import { fontVars } from "@/lib/fonts/registry";
import { PREFERENCE_DEFAULTS } from "@/lib/preferences/preferences-config";
import { ThemeBootScript } from "@/scripts/theme-boot";
import { PreferencesStoreProvider } from "@/stores/preferences/preferences-provider";

import "./globals.css";

export const metadata: Metadata = {
  title: APP_CONFIG.meta.title,
  description: APP_CONFIG.meta.description,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const { theme_mode, theme_preset, content_layout, navbar_style, sidebar_variant, sidebar_collapsible, font } =
    PREFERENCE_DEFAULTS;
  return (
    <html
      lang="en"
      data-theme-mode={theme_mode}
      data-theme-preset="abyss"
      data-content-layout={content_layout}
      data-navbar-style={navbar_style}
      data-sidebar-variant={sidebar_variant}
      data-sidebar-collapsible={sidebar_collapsible}
      data-font={font}
      suppressHydrationWarning
    >
      <head>
        {/* Applies theme and layout preferences on load to avoid flicker and unnecessary server rerenders. */}
        <ThemeBootScript />
      </head>
      <body className={`${fontVars} min-h-screen antialiased`}>
        {/* 氛围背板：只在 dark + abyss 预设下显示（由 CSS 判定），
            放 body 第一子元素以保证它永远在最底层。 */}
        <AbyssBackdrop />
        {/* 全局轮询守卫：页面隐藏时挂起所有 ≥500ms 的 setInterval/setTimeout，
            可见时每个定时器最多补跑一次。全库 45 处轮询，逐个改不现实，
            这一层兜底能覆盖全部（含以后新增的页面）。 */}
        <PollGuardMount />
        <TooltipProvider>
          <PreferencesStoreProvider
            themeMode={theme_mode}
            themePreset={theme_preset}
            contentLayout={content_layout}
            navbarStyle={navbar_style}
            font={font}
          >
            {children}
            <Toaster />
          </PreferencesStoreProvider>
        </TooltipProvider>
      </body>
    </html>
  );
}
