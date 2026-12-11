/**
 * vuln-class-badge.tsx：漏洞类型标签。
 *
 * 为什么有两档视觉：
 *   第一版做成了「填充式徽标」，和严重度徽标并排时两块彩色圆角互相抢视觉，
 *   一眼看过去分不清哪个是"多严重"。严重度是**唯一**需要抢眼的字段，
 *   所以类型默认走「subtle」：一个小圆点 + 灰色小字，不抢色块。
 *   badge 档留给详情页/展开区这类有足够留白的地方。
 *
 * 主要组件：VulnClassBadge
 */
"use client";

import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { vulnClassLabel, vulnClassTone } from "@/lib/vulnclass";
import { cn } from "@/lib/utils";

// 圆点色：只用 small dot 承载语义色，不再铺满整个徽标底色。
const TONE_DOT: Record<string, string> = {
  rose: "bg-rose-500",
  red: "bg-red-500",
  amber: "bg-amber-500",
  violet: "bg-violet-500",
  yellow: "bg-yellow-500",
  blue: "bg-blue-500",
  slate: "bg-slate-400",
};

const TONE_TEXT: Record<string, string> = {
  rose: "text-rose-600 dark:text-rose-400",
  red: "text-red-600 dark:text-red-400",
  amber: "text-amber-600 dark:text-amber-400",
  violet: "text-violet-600 dark:text-violet-400",
  yellow: "text-yellow-600 dark:text-yellow-500",
  blue: "text-blue-600 dark:text-blue-400",
  slate: "text-slate-600 dark:text-slate-400",
};

export function VulnClassBadge({
  vulnclass,
  className,
  variant = "subtle",
}: {
  vulnclass?: string | null;
  className?: string;
  /** subtle=圆点+灰字（列表默认，不与严重度抢视觉）；badge=填充徽标（详情/展开区） */
  variant?: "subtle" | "badge";
}) {
  const key = (vulnclass ?? "").trim();
  const label = key ? vulnClassLabel(key) : "未分类";
  const tone = vulnClassTone(key);

  if (variant === "badge") {
    return (
      <Badge
        variant="outline"
        className={cn("shrink-0 gap-1 border-transparent bg-muted px-1.5 py-0 text-[10px] font-normal", TONE_TEXT[tone], className)}
        title={`漏洞类型：${label}`}
      >
        <span className={cn("size-1.5 rounded-full", TONE_DOT[tone])} aria-hidden />
        {label}
      </Badge>
    );
  }

  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground", className)}
      title={`漏洞类型：${label}`}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} aria-hidden />
      {label}
    </span>
  );
}
