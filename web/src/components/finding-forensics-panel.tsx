/**
 * finding-forensics-panel.tsx：漏洞「攻击现场还原」的右侧抽屉。
 *
 * 三种状态：
 *   1. 没有缓存 → 「还原攻击现场」按钮，点击后后台 agent 开始复盘；
 *   2. 正在还原 → 轮询状态 + 已产生的活动流（复用 Transcript），让用户看到在做什么；
 *   3. 已有报告 → 直接展示 Markdown 复盘，并给「重新还原」。
 *
 * 与「漏洞复测」的区别：复测验证现在是否可复现；还原回答当初怎么发现、
 * 意图如何产生、代码层面为什么会有这个漏洞。
 */
"use client";

import * as React from "react";

import { BrainIcon, HistoryIcon, Loader2Icon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";

import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import type { FindingForensics } from "@/lib/types";
import { cn } from "@/lib/utils";

function fmtTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", { hour12: false });
}

const STATUS_META: Record<string, { label: string; tone: string }> = {
  pending: { label: "排队中", tone: "text-muted-foreground" },
  running: { label: "还原中", tone: "text-blue-600 dark:text-blue-400" },
  done: { label: "已完成", tone: "text-emerald-600 dark:text-emerald-400" },
  failed: { label: "失败", tone: "text-rose-600 dark:text-rose-400" },
};

export function FindingForensicsPanel({
  findingId,
  open,
  onOpenChange,
}: {
  findingId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [item, setItem] = React.useState<FindingForensics | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [starting, setStarting] = React.useState(false);

  const load = React.useCallback(() => {
    return api
      .findingForensics(findingId)
      .then((value) => {
        setItem(value);
      })
      .catch(() => {
        // 保留上一次结果，轮询会重试。
      })
      .finally(() => setLoaded(true));
  }, [findingId]);

  React.useEffect(() => {
    if (!open) return;
    setLoaded(false);
    void load();
  }, [open, load]);

  // 进行中时轮询；完成后停。
  const active = item?.status === "pending" || item?.status === "running";
  React.useEffect(() => {
    if (!open || !active) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [open, active, load]);

  const start = async () => {
    setStarting(true);
    try {
      const r = await api.startFindingForensics(findingId);
      setItem(r.forensics);
      toast.success(r.created ? "已开始还原攻击现场" : "已有还原任务在进行中");
    } catch (e) {
      toast.error(`发起还原失败：${(e as Error).message}`);
    } finally {
      setStarting(false);
    }
  };

  const meta = STATUS_META[item?.status ?? ""] ?? STATUS_META.pending;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-3xl">
        <SheetHeader className="border-b px-5 py-4 pr-12">
          <SheetTitle className="flex items-center gap-2 text-sm">
            <BrainIcon className="size-4 text-primary" />
            攻击现场还原
            {item && (
              <Badge variant="outline" className={cn("font-normal", meta.tone)}>
                {meta.label}
              </Badge>
            )}
          </SheetTitle>
          <SheetDescription className="text-xs">
            复盘这个漏洞是怎么被发现的：走了哪些步骤、用了什么命令、意图从哪来、代码层为什么会有这个漏洞。
          </SheetDescription>
        </SheetHeader>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-5 py-2.5">
          <Button size="sm" onClick={() => void start()} disabled={starting || active}>
            {starting || active ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <RefreshCwIcon className="size-3.5" />
            )}
            {active ? "还原中…" : item?.status === "done" ? "重新还原" : "还原攻击现场"}
          </Button>
          {item?.finished_at && (
            <span className="text-muted-foreground text-xs">完成于 {fmtTime(item.finished_at)}</span>
          )}
          {item?.status === "done" && (
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <HistoryIcon className="size-3" />
              已缓存，可直接查看
            </span>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {!loaded ? (
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <Loader2Icon className="size-4 animate-spin" />
              加载还原记录…
            </div>
          ) : !item ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <BrainIcon className="size-8 text-muted-foreground/60" />
              <p className="text-muted-foreground text-sm">还没有还原过这个漏洞</p>
              <p className="max-w-md text-muted-foreground/70 text-xs">
                点击上方「还原攻击现场」，系统会读取这个漏洞的祖先链路与执行记录，生成一份完整的攻击复盘。
              </p>
            </div>
          ) : active ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/[0.04] px-3 py-2.5 text-xs">
                <Loader2Icon className="size-3.5 animate-spin text-primary" />
                <span className="font-medium">正在还原攻击现场…</span>
                <span className="text-muted-foreground">会依次梳理链路、命令、意图与成因，通常需要 1–3 分钟</span>
              </div>
              <p className="text-muted-foreground text-xs">开始于 {fmtTime(item.started_at || item.created_at)}</p>
            </div>
          ) : item.status === "failed" ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.05] px-3 py-2.5 text-xs">
                <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-rose-500" />
                <div className="min-w-0">
                  <p className="font-medium text-rose-600 dark:text-rose-400">还原失败</p>
                  <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">{item.error || "未知原因"}</p>
                </div>
              </div>
              {item.report && <Markdown text={item.report} />}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {item.summary && (
                <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <div className="text-[10px] text-muted-foreground">结论速览</div>
                  <p className="mt-1 text-sm leading-relaxed [overflow-wrap:anywhere]">{item.summary}</p>
                </div>
              )}
              {item.report ? (
                <Markdown text={item.report} />
              ) : (
                <p className="text-muted-foreground text-sm">报告为空。</p>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
