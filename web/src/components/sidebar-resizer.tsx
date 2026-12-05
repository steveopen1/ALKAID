/**
 * sidebar-resizer.tsx：侧边栏宽度可拖拽调整。
 *
 * 为什么需要：sidebar 默认固定 16rem，长条目（"能力中心""审计日志"这类四字项 +
 * 计数徽标）在窄屏上会被截断，而宽屏用户又想要更宽的导航 —— 一个固定值满足不了
 * 两边。参考实现（Full-Chain-Sentinel-System 的 shell）给的是可折叠 + 窄屏抽屉；
 * 这里在折叠之外再补一条**拖拽改宽**，两者不冲突。
 *
 * 实现要点：
 *   - 宽度写到 `<html>` 的 `--alkaid-sb-w`，样式表用 `!important` 覆盖
 *     sidebar-wrapper 上的内联 `--sidebar-width`（内联样式优先级高于样式表，
 *     只有 !important 能压过它；反过来若直接改内联值，React 重渲染会把它改回去）。
 *   - 拖拽用 Pointer Events + setPointerCapture：鼠标移出窗口也不丢事件。
 *   - 拖动期间给 body 加 `alkaid-resizing-sidebar`：光标跟随、禁用文本选择与
 *     侧栏/面板的 width 过渡（否则每帧都在跑 transition，跟手很差）。
 *   - 双击复位到默认宽度。
 *   - 窄屏不显示手柄（移动端侧栏是抽屉，宽度固定）。
 *   - 宽度持久化到 localStorage；SSR 阶段不读，避免水合不一致。
 */
"use client";

import * as React from "react";

import { useSidebar } from "@/components/ui/sidebar";

/** 默认宽度，与 sidebar.tsx 的 SIDEBAR_WIDTH 保持一致（16rem = 256px @16px 根字号）。 */
const DEFAULT_WIDTH = 256;
/** 下限：再窄导航文字就放不下了（图标 3rem + 内边距 + 四字标签）。 */
const MIN_WIDTH = 200;
/** 上限：再宽就挤占了内容区，得不偿失。 */
const MAX_WIDTH = 420;
const STORAGE_KEY = "alkaid.sidebar.width";
const CSS_VAR = "--alkaid-sb-w";
const RESIZING_CLASS = "alkaid-resizing-sidebar";

function clamp(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_WIDTH;
  return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, px)));
}

function applyWidth(px: number) {
  document.documentElement.style.setProperty(CSS_VAR, `${clamp(px)}px`);
}

export function SidebarResizer() {
  // 折叠成图标栏时宽度由 --sidebar-width-icon 决定，此时不该能拖 —— 隐藏手柄。
  const { state } = useSidebar();
  const [dragging, setDragging] = React.useState(false);
  // 拖动会话的最小状态：起点指针 x + 起点宽度。放 ref 里避免每帧 setState。
  const drag = React.useRef<{ startX: number; startWidth: number } | null>(null);

  // 首帧恢复上次的宽度。
  // 放在 effect 里而不是 SSR 注入：宽度是纯客户端偏好，SSR 读不到 localStorage，
  // 硬塞只会造成水合不一致（服务端 16rem / 客户端 18rem，先闪一下再跳）。
  React.useEffect(() => {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) applyWidth(saved);
  }, []);

  // 拖动期间禁用过渡与文本选择。
  React.useEffect(() => {
    if (!dragging) return;
    document.body.classList.add(RESIZING_CLASS);
    return () => document.body.classList.remove(RESIZING_CLASS);
  }, [dragging]);

  const onPointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    // 只响应主键；右键/中键不进入拖拽。
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const current = document.documentElement.style.getPropertyValue(CSS_VAR);
    const startWidth = current ? Number.parseFloat(current) : DEFAULT_WIDTH;
    drag.current = { startX: e.clientX, startWidth: Number.isFinite(startWidth) ? startWidth : DEFAULT_WIDTH };
    setDragging(true);
  }, []);

  const onPointerMove = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    applyWidth(d.startWidth + (e.clientX - d.startX));
  }, []);

  const endDrag = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const current = document.documentElement.style.getPropertyValue(CSS_VAR);
    const width = current ? Number.parseFloat(current) : DEFAULT_WIDTH;
    if (Number.isFinite(width)) window.localStorage.setItem(STORAGE_KEY, String(clamp(width)));
  }, []);

  const onDoubleClick = React.useCallback(() => {
    applyWidth(DEFAULT_WIDTH);
    window.localStorage.removeItem(STORAGE_KEY);
  }, []);

  // 键盘可达：左右方向键微调，Home 复位。手柄是 role=separator，符合
  // WAI-ARIA 的可调整分隔条语义（焦点可停在上面）。
  const onKeyDown = React.useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const current = document.documentElement.style.getPropertyValue(CSS_VAR);
    const width = Number.isFinite(Number.parseFloat(current)) ? Number.parseFloat(current) : DEFAULT_WIDTH;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = width - 8;
    else if (e.key === "ArrowRight") next = width + 8;
    else if (e.key === "Home") next = DEFAULT_WIDTH;
    if (next === null) return;
    e.preventDefault();
    applyWidth(next);
    window.localStorage.setItem(STORAGE_KEY, String(clamp(next)));
  }, []);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整侧边栏宽度"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      data-dragging={dragging ? "1" : undefined}
      data-collapsed={state === "collapsed" ? "1" : undefined}
      aria-hidden={state === "collapsed" ? true : undefined}
      tabIndex={state === "collapsed" ? -1 : 0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      title="拖动调整侧边栏宽度（双击复位）"
      className="alkaid-sidebar-resizer"
    />
  );
}
