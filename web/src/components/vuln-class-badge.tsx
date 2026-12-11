/**
 * vuln-class-badge.tsx：漏洞类型徽标。
 *
 * 为什么单独抽出：漏洞列表有两套行渲染 ——
 *   - 「按漏洞」视图：components/finding-case-list.tsx（卡片行）
 *   - 「原始上报 / 按任务分组」视图：findings-table.tsx（表格行）
 * 类型徽标两处都要，颜色又必须与「发现」页顶部类型构成色条一致（vulnClassTone），
 * 所以抽成一个组件 + 一张色表，避免三处各写一遍后漂移。
 *
 * 主要组件：VulnClassBadge
 */
"use client";

import * as React from "react";

import { ShieldAlertIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { vulnClassLabel, vulnClassTone } from "@/lib/vulnclass";
import { cn } from "@/lib/utils";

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
  showIcon = true,
}: {
  vulnclass?: string | null;
  className?: string;
  showIcon?: boolean;
}) {
  const key = (vulnclass ?? "").trim();
  const label = key ? vulnClassLabel(key) : "未分类";
  const tone = TONE_TEXT[vulnClassTone(key)] ?? TONE_TEXT.slate;
  return (
    <Badge
      variant="outline"
      className={cn("shrink-0 gap-1 border-transparent bg-muted px-1.5 py-0 text-[10px] font-normal", tone, className)}
      title={`漏洞类型：${label}`}
    >
      {showIcon ? <ShieldAlertIcon className="size-2.5 shrink-0" /> : null}
      {label}
    </Badge>
  );
}
