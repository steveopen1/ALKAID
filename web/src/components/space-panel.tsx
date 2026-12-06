/**
 * space-panel.tsx：大屏专用的「星空玻璃面板」。
 *
 * 大屏里的星系是柔和、发光、无硬边的，而常规仪表盘卡片是硬边框 + 平面渐变，
 * 两者放一起会显得上层是"贴上去的 UI"。这里做一套与星系同一视觉语言的面板：
 *
 *   - 无边框，改用「中心微亮 + 四角压暗」的径向渐变，模拟深空里的微弱辉光
 *   - 顶部一条发光细线（像星云边缘），而不是 1px 实线边框
 *   - 数值用带光晕的发光文字（text-shadow），与星系核球同质感
 *   - 悬停/活跃时辉光增强，而不是换背景色
 *
 * 只用于 /screen 大屏；控制台内页保持原有 biz-viz 组件不变。
 */
"use client";

import type * as React from "react";

import { cn } from "@/lib/utils";

/** 与大屏星系同一套语义色（比控制台的稍亮，适配深空底色）。 */
const GLOW: Record<string, string> = {
  blue: "#7dd3fc",
  emerald: "#5eead4",
  rose: "#fda4af",
  violet: "#c4b5fd",
  amber: "#fcd34d",
};

export type GlowTone = keyof typeof GLOW;

/**
 * 顶部指标块。
 *
 * 用径向渐变模拟「深空里的一块微光」，四边不做描边——只有底部一条极淡的
 * 光晕渐变，视觉上像是从星空里浮出来，而不是一张贴在画面上的卡片。
 */
export function SpaceStat({
  label,
  value,
  hint,
  tone = "blue",
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: GlowTone;
  className?: string;
}) {
  const color = GLOW[tone];
  return (
    <div
      className={cn("group relative overflow-hidden rounded-xl px-3.5 py-2.5", className)}
      style={{
        // 中心一点微光 + 整体极暗底：既有存在感，又不抢星系的视觉重心
        background: `radial-gradient(100% 130% at 50% 0%, ${color}2e 0%, ${color}12 40%, transparent 76%)`,
      }}
    >
      {/* 顶部发光细线：替代边框，像星云边缘 */}
      <span
        aria-hidden
        className="absolute inset-x-3 top-0 h-px opacity-60 transition-opacity duration-500 group-hover:opacity-100"
        style={{ background: `linear-gradient(90deg, transparent, ${color}, transparent)` }}
      />
      <div className="flex items-center gap-1.5">
        {/* 状态光点：与星系标签的圆点同款 */}
        <span className="size-1 rounded-full" style={{ background: color, boxShadow: `0 0 6px ${color}` }} />
        <span className="truncate text-[10.5px] text-slate-400 tracking-[0.08em]">{label}</span>
      </div>
      <div
        className="mt-0.5 font-semibold text-[22px] tabular-nums leading-tight"
        style={{ color, textShadow: `0 0 22px ${color}77, 0 0 6px ${color}44` }}
      >
        {value}
      </div>
      {hint ? <div className="mt-0.5 truncate text-[10px] text-slate-500">{hint}</div> : null}
    </div>
  );
}

/** 大屏里的轻量面板容器（选中项目详情、播报卡都用它）。 */
export function SpaceCard({
  children,
  className,
  glow,
}: {
  children: React.ReactNode;
  className?: string;
  glow?: GlowTone;
}) {
  const color = glow ? GLOW[glow] : "#7dd3fc";
  return (
    <div
      className={cn("relative overflow-hidden rounded-xl backdrop-blur-md", className)}
      style={{
        background: `radial-gradient(140% 120% at 50% 0%, ${color}14 0%, rgba(8,13,26,0.72) 55%, rgba(6,10,20,0.86) 100%)`,
      }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-4 top-0 h-px"
        style={{ background: `linear-gradient(90deg, transparent, ${color}88, transparent)` }}
      />
      {children}
    </div>
  );
}
