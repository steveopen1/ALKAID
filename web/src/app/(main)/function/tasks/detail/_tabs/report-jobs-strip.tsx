/**
 * report-jobs-strip.tsx：任务概览里的「报告作业」条。
 *
 * 报告作业是 finding 级的持久化作业（发现入库时创建），由后台调度器按租约领取。
 * 这里只做概览：完成 / 待完善 / 待补证 / 失败 计数 + 「批量补齐」入口。
 *
 * 为什么放在任务概览："这次任务还有多少报告没写完"是交付前必须看的一项，
 * 以前只能逐个漏洞点开才知道。
 */
"use client";

import * as React from "react";

import { toast } from "sonner";
import { FileWarningIcon, Loader2Icon, SparklesIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/api";
import type { FindingReportJobCounts } from "@/lib/types";

export function ReportJobsStrip({ taskId }: { taskId: string }) {
  const [counts, setCounts] = React.useState<FindingReportJobCounts | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const r = await api.findingReportJobs(taskId, 1);
      setCounts(r.counts);
    } catch {
      // 统计不可用不影响概览其它内容
    }
  }, [taskId]);

  React.useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15000);
    return () => window.clearInterval(t);
  }, [load]);

  async function backfill() {
    setBusy(true);
    try {
      const dry = await api.backfillFindingReportJobs(taskId, true);
      if (dry.candidates === 0) {
        toast.success("没有需要补齐的报告");
        return;
      }
      const real = await api.backfillFindingReportJobs(taskId, false);
      toast.success(`已补建 ${real.created.length} 份报告作业`, {
        description: `候选 ${real.candidates} 条，已存在跳过 ${real.skipped} 条；作业会由后台按并发 2 逐个生成。`,
      });
      await load();
    } catch (e) {
      toast.error((e as Error).message || "批量补齐失败");
    } finally {
      setBusy(false);
    }
  }

  if (!counts || counts.total === 0) return null;

  const items = [
    { k: "完成", v: counts.completed, cls: "text-emerald-600 dark:text-emerald-400" },
    { k: "待完善", v: counts.stale, cls: "text-amber-600 dark:text-amber-400" },
    { k: "待补证", v: counts.need_evidence, cls: "text-rose-600 dark:text-rose-400" },
    { k: "生成中", v: counts.running + counts.queued, cls: "text-sky-600 dark:text-sky-400" },
    { k: "失败", v: counts.failed, cls: "text-muted-foreground" },
  ];

  return (
    <Card className="py-3">
      <CardContent className="flex flex-wrap items-center gap-4 px-4">
        <div className="flex items-center gap-2">
          {counts.need_evidence > 0 ? (
            <FileWarningIcon className="size-4 text-rose-500" />
          ) : (
            <SparklesIcon className="size-4 text-link" />
          )}
          <div className="leading-tight">
            <p className="text-sm font-medium">报告作业</p>
            <p className="text-muted-foreground text-[11px]">
              共 {counts.total} 份 · 按租约生成，未完成的会在后台排队
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {items.map((it) => (
            <span key={it.k} className="flex items-baseline gap-1 text-xs">
              <span className="text-muted-foreground">{it.k}</span>
              <span className={`tabular-nums font-semibold ${it.cls}`}>{it.v}</span>
            </span>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {counts.need_evidence > 0 ? (
            <Badge variant="outline" className="border-rose-500/40 text-rose-600 dark:text-rose-400">
              {counts.need_evidence} 份待补证
            </Badge>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void backfill()} disabled={busy}>
            {busy ? <Loader2Icon className="mr-1 size-3.5 animate-spin" /> : null}
            批量补齐报告
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
