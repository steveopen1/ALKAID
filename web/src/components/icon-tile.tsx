/**
 * icon-tile.tsx：带色调渐变底的小图标块。
 *
 * 目的：把侧栏/页头里清一色的线性灰图标，换成有品牌色的小色块，
 * 让系统第一眼更像成体商业产品，而不是「默认 lucide 图标」的自研 demo。
 *
 * 约束：只用语义色（与 biz-viz / status.ts 同一套），避免每个模块自造颜色；
 * 图标本身继承前景色，尺寸由调用方控制。
 */
import type * as React from "react";

import { cn } from "@/lib/utils";

export type IconTone = "blue" | "sky" | "cyan" | "teal" | "emerald" | "violet" | "indigo" | "rose" | "amber" | "slate";

const TONE_HEX: Record<IconTone, string> = {
  blue: "#3b82f6",
  sky: "#38bdf8",
  cyan: "#22d3ee",
  teal: "#14b8a6",
  emerald: "#10b981",
  violet: "#8b5cf6",
  indigo: "#6366f1",
  rose: "#f43f5e",
  amber: "#f59e0b",
  slate: "#94a3b8",
};

export function IconTile({
  icon,
  tone = "blue",
  size = "md",
  className,
}: {
  icon: React.ReactNode;
  tone?: IconTone;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const color = TONE_HEX[tone];
  const box = size === "md" ? "size-7 rounded-lg" : size === "sm" ? "size-6 rounded-md" : "size-5 rounded";
  const iconSize = size === "md" ? "[&_svg]:size-4" : size === "sm" ? "[&_svg]:size-3.5" : "[&_svg]:size-3";
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center", box, iconSize, className)}
      style={{
        background: `linear-gradient(135deg, ${color}33, ${color}0f)`,
        color,
        boxShadow: `inset 0 0 0 1px ${color}2e`,
      }}
    >
      {icon}
    </span>
  );
}

/** 路径 → 模块色调。集中在这里，侧栏与页头共用同一套映射。 */
export function toneForPath(pathname: string): IconTone {
  const p = pathname || "";
  if (p.startsWith("/function/findings")) return "rose";
  if (p.startsWith("/function/reports")) return "blue";
  if (p.startsWith("/function/assets")) return "teal";
  if (p.startsWith("/function/commands") || p.startsWith("/function/llm-records")) return "sky";
  if (p.startsWith("/function/traffic") || p.startsWith("/function/repeater")) return "cyan";
  if (p.startsWith("/function/tasks") || p.startsWith("/function/schedules")) return "violet";
  if (p.startsWith("/system/audit") || p.startsWith("/system/logs")) return "emerald";
  if (p.startsWith("/system/intercept")) return "amber";
  if (p.startsWith("/system/agents") || p.startsWith("/system/llm") || p.startsWith("/system/skills")) return "indigo";
  if (p.startsWith("/system/mcp") || p.startsWith("/system/knowledge") || p.startsWith("/system/tools"))
    return "violet";
  if (p.startsWith("/system")) return "slate";
  if (p.startsWith("/chat")) return "sky";
  return "blue";
}

/** 侧栏 item.id → 色调。与 toneForPath 的模块语义保持一致。 */
export const TONE_BY_NAV_ID: Record<string, IconTone> = {
  dashboard: "blue",
  chat: "sky",
  "task-group": "violet",
  tasks: "violet",
  schedules: "indigo",
  "delivery-group": "rose",
  findings: "rose",
  reports: "blue",
  "approval-group": "amber",
  approvals: "amber",
  "intercept-group": "amber",
  intercept: "amber",
  "asset-intercept": "amber",
  "asset-group": "teal",
  "assets-list": "teal",
  "traffic-group": "cyan",
  traffic: "cyan",
  repeater: "sky",
  "runtime-group": "sky",
  commands: "sky",
  "llm-records": "indigo",
  "capability-group": "indigo",
  agents: "indigo",
  llm: "violet",
  skills: "violet",
  mcp: "teal",
  knowledge: "emerald",
  tools: "amber",
  workspace: "slate",
  "audit-group": "emerald",
  logs: "slate",
  audit: "emerald",
  "system-group": "slate",
  notify: "amber",
  settings: "slate",
};
