/**
 * worker-badge.tsx：执行者（planner / work#N / mainagent / review / goals / system）的统一展示。
 *
 * 为什么集中到组件：
 *   同一行 "work#3" 在不同页面会分别显示成「work#3」「执行器 3」「工程师 #3」，
 *   而且有的带头像有的不带。这里统一成「头像 + 姓名」一个小徽标，
 *   调用方只传 worker 字符串，可选再传意图 id 以显示「工程师 #2038」。
 */
"use client";

import { EngineerAvatar } from "@/components/engineer-avatar";
import { cn } from "@/lib/utils";
import { workerRoleInfo } from "@/lib/worker-role";

export function WorkerBadge({
  worker,
  intentId,
  size = 16,
  className,
  title,
}: {
  worker?: string | null;
  intentId?: string | number | null;
  size?: number;
  className?: string;
  title?: string;
}) {
  const info = workerRoleInfo(worker ?? "system", intentId);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)} title={title ?? info.label}>
      <EngineerAvatar seed={info.seed} role={info.role} size={size} title={info.label} />
      <span className="min-w-0 truncate text-xs">{info.label}</span>
    </span>
  );
}
