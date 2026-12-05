/**
 * task-cleanup-preview.tsx：删除任务前的「影响预览」。
 *
 * 参考 Gatyusha 的 task resource cleanup：删除前先盘清楚会清掉什么、留下什么，
 * 而不是让用户在几个复选框之间猜。数量用现有接口现查：
 *   - 资产：/assets/counts?task_id=
 *   - 流量：/traffic?task_id=&size=1 的 total
 *   - 模型调用：/llm/records?task=&size=1 的 total
 *   - 发现：任务对象自带的分档统计
 * 文件（工作目录/附件）没有计数接口，只列出范围，不编数字。
 */
"use client";

import * as React from "react";

import { DatabaseIcon, FileTextIcon, FolderIcon, RadioIcon, ScrollTextIcon } from "lucide-react";

import { api } from "@/lib/api";
import type { DeleteTaskOptions } from "@/lib/types";
import { cn } from "@/lib/utils";

type Counts = { assets: number; traffic: number; llm: number };

export function TaskCleanupPreview({
  taskId,
  findingsCount,
  options,
}: {
  taskId: string;
  findingsCount: number;
  options: DeleteTaskOptions;
}) {
  const [counts, setCounts] = React.useState<Counts | null>(null);

  React.useEffect(() => {
    let alive = true;
    Promise.all([
      api.assetCounts(taskId).catch(() => ({}) as Record<string, number>),
      api.traffic(0, 1, "", "", "", { taskId }).catch(() => null),
      api.llmRecords({ task: taskId, page: 0, size: 1 }).catch(() => null),
    ]).then(([assetMap, traffic, llm]) => {
      if (!alive) return;
      setCounts({
        assets: Object.values(assetMap ?? {}).reduce((sum, n) => sum + (Number(n) || 0), 0),
        traffic: traffic?.total ?? 0,
        llm: llm?.total ?? 0,
      });
    });
    return () => {
      alive = false;
    };
  }, [taskId]);

  const rows: { key: keyof DeleteTaskOptions; label: string; icon: React.ElementType; value: string }[] = [
    {
      key: "delete_assets",
      label: "关联资产",
      icon: DatabaseIcon,
      value: counts ? `${counts.assets} 项` : "…",
    },
    {
      key: "delete_traffic",
      label: "流量记录",
      icon: RadioIcon,
      value: counts ? `${counts.traffic} 条` : "…",
    },
    {
      key: "delete_findings",
      label: "发现 / 漏洞",
      icon: ScrollTextIcon,
      value: `${findingsCount} 条`,
    },
    {
      key: "delete_llm_records",
      label: "模型调用记录",
      icon: FileTextIcon,
      value: counts ? `${counts.llm} 条` : "…",
    },
    {
      key: "delete_files",
      label: "任务文件",
      icon: FolderIcon,
      value: "工作目录与附件",
    },
  ];

  return (
    <div className="bg-muted/25 rounded-md border p-3 text-xs">
      <div className="mb-2 font-medium">删除影响预览</div>
      <div className="flex flex-col gap-1">
        {rows.map((r) => {
          const Icon = r.icon;
          const clean = Boolean(options[r.key]);
          return (
            <div key={r.key} className="flex items-center gap-2">
              <Icon className="text-muted-foreground size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              <span className="text-muted-foreground tabular-nums">{r.value}</span>
              <span
                className={cn(
                  "w-12 shrink-0 rounded px-1 py-0.5 text-center text-[10px] font-medium",
                  clean
                    ? "bg-destructive/10 text-destructive"
                    : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                )}
              >
                {clean ? "清理" : "保留"}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-muted-foreground mt-2 text-[10px] leading-relaxed">
        任务本身与探索链路一定会删除；未勾选的类别会保留。与其他任务共享的资产无论是否勾选都会保留。
      </p>
    </div>
  );
}
