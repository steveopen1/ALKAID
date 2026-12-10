/**
 * pending-intents.tsx：「意图审批」页的【待审批意图】tab —— 跨任务待办队列。
 *
 * 与「审批记录」（已决策留痕）互补：这里是**还没人处置**的意图，审批人打开就能批，
 * 不用先选任务再进去找。数据来自 GET /api/intent-reviews/pending，
 * 只列 review_enabled 的任务，过滤条件与审核域共用同一套（state/executor/review_status）。
 *
 * 主要函数/类型：
 *   - PendingIntents：列表 + 通过/驳回弹窗
 *   - DecisionDialog：通过（可填风险备注）/ 驳回（必填理由）
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { toast } from "sonner";
import { ArrowUpRightIcon, CheckIcon, Loader2Icon, RefreshCwIcon, XIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { PendingIntentReview } from "@/lib/types";

const REFRESH_MS = 10_000;

export function PendingIntents() {
  const [items, setItems] = React.useState<PendingIntentReview[] | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(0);
  const [target, setTarget] = React.useState<PendingIntentReview | null>(null);
  const [mode, setMode] = React.useState<"approve" | "reject">("approve");
  const [note, setNote] = React.useState("");
  const [risk, setRisk] = React.useState("low");
  // 展开的意图：摘要往往是整段话，默认折 3 行，避免一屏只能看 2 条（亮色下更像一堵灰墙）。
  const [expanded, setExpanded] = React.useState<Set<number>>(() => new Set());

  const load = React.useCallback(async () => {
    try {
      const r = await api.pendingIntentReviews();
      setItems(r.items);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  React.useEffect(() => {
    let disposed = false;
    void load();
    const t = window.setInterval(() => {
      if (disposed || document.visibilityState !== "visible") return;
      void load();
    }, REFRESH_MS);
    return () => {
      disposed = true;
      window.clearInterval(t);
    };
  }, [load]);

  function open(kind: "approve" | "reject", row: PendingIntentReview) {
    setTarget(row);
    setMode(kind);
    setNote("");
    setRisk("low");
  }

  // approveNow：「通过」不带备注，与任务页那个绿色「通过」按钮语义一致；
  // 「通过 + 备注」走弹窗补风险提示（approve 类型）。
  async function approveNow(row: PendingIntentReview) {
    setBusy(row.intent_id);
    try {
      await api.reviewApprove(String(row.task_id), row.intent_id, row.content_version, "", "low");
      toast.success("已通过");
      await load();
    } catch (e) {
      toast.error((e as Error).message || "通过失败");
    } finally {
      setBusy(0);
    }
  }

  async function submit() {
    if (!target) return;
    if (mode === "reject" && !note.trim()) {
      toast.error("驳回必须写清理由（会退回 planner 修订）");
      return;
    }
    setBusy(target.intent_id);
    try {
      if (mode === "approve") {
        await api.reviewApprove(String(target.task_id), target.intent_id, target.content_version, note.trim(), risk);
        toast.success("已通过");
      } else {
        await api.reviewReject(String(target.task_id), target.intent_id, note.trim(), target.content_version);
        toast.success("已驳回，等待 planner 修订");
      }
      setTarget(null);
      await load();
    } catch (e) {
      toast.error((e as Error).message || "处置失败");
    } finally {
      setBusy(0);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2">
        <p className="text-xs text-foreground/70">
          跨任务待办 · 仅已开启意图审核的任务。通过可附风险备注（随意图下发执行者），驳回必须写清理由。
        </p>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          <RefreshCwIcon className="mr-1 size-3.5" />
          刷新
        </Button>
      </div>

      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="py-2 text-xs text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      {!items ? <Skeleton className="h-24" /> : null}
      {items && items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-14">
          <Empty>
            <EmptyHeader>
              <EmptyTitle>没有待审批的意图</EmptyTitle>
              <EmptyDescription>队列已清空。新意图送审后会自动出现在这里（每 10 秒刷新）。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : null}

      {(items ?? []).map((row) => {
        // 优先级色条：亮色模式下卡片与页面同为白底，靠这条竖条+边框+阴影把每条撑开，
        // 否则 10px 小字堆在白底上会糊成一片（用户反馈「糊成一坨」的直接原因）。
        const accent =
          row.priority >= 9 ? "bg-rose-500" : row.priority >= 7 ? "bg-amber-500" : "bg-sky-500";
        return (
          <div
            key={row.intent_id}
            className="relative overflow-hidden rounded-lg border border-border bg-card shadow-sm transition-shadow hover:shadow-md"
          >
            <span className={cn("absolute inset-y-0 left-0 w-1", accent)} aria-hidden />
            <div className="flex flex-col gap-2 py-2.5 pr-3 pl-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  {/* 任务名来自 tasks.description，实测可能是整段任务描述（几百字）。
                      不限宽会把整个头部撑成几百像素高，列表就"糊成一坨"了。 */}
                  <Link
                    href={`/function/tasks/detail?id=${row.task_id}`}
                    title={row.task_name || `任务 #${row.task_id}`}
                    className="inline-flex max-w-[18rem] items-center gap-1 truncate text-sm font-medium text-foreground hover:text-primary hover:underline"
                  >
                    <span className="truncate">{row.task_name || `任务 #${row.task_id}`}</span>
                    <ArrowUpRightIcon className="size-3 shrink-0" />
                  </Link>
                  <Badge
                    variant="outline"
                    className={cn(
                      "px-1.5 py-0 text-[10px] font-medium",
                      row.priority >= 9
                        ? "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                        : row.priority >= 7
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          : "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400",
                    )}
                  >
                    优先级 {row.priority}
                  </Badge>
                  {row.pending_executor ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-foreground/70">
                      执行者 {row.pending_executor}
                    </span>
                  ) : null}
                  {row.replaces > 0 ? (
                    <Badge
                      variant="outline"
                      className="border-sky-500/40 bg-sky-500/10 px-1.5 py-0 text-[10px] text-sky-600 dark:text-sky-400"
                      title={`替代旧意图 #${row.replaces}（旧意图已 stopped，整行仍在库里）`}
                    >
                      替代 #{row.replaces}
                    </Badge>
                  ) : null}
                  <span className="text-[11px] text-foreground/50 tabular-nums">
                    #{row.intent_id} · {new Date(row.created_at).toLocaleString("zh-CN")}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => open("reject", row)} disabled={busy === row.intent_id}>
                    <XIcon className="mr-1 size-3.5" />
                    驳回
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => open("approve", row)} disabled={busy === row.intent_id}>
                    通过 + 备注
                  </Button>
                  <Button size="sm" onClick={() => void approveNow(row)} disabled={busy === row.intent_id}>
                    {busy === row.intent_id ? (
                      <Loader2Icon className="mr-1 size-3.5 animate-spin" />
                    ) : (
                      <CheckIcon className="mr-1 size-3.5" />
                    )}
                    通过
                  </Button>
                </div>
              </div>
              <p
                className={cn(
                  "text-[13px] leading-relaxed text-foreground [overflow-wrap:anywhere]",
                  !expanded.has(row.intent_id) && "line-clamp-3",
                )}
              >
                {row.summary || "（无摘要）"}
              </p>
              {(row.summary?.length ?? 0) > 90 ? (
                <button
                  type="button"
                  onClick={() =>
                    setExpanded((prev) => {
                      const next = new Set(prev);
                      if (next.has(row.intent_id)) next.delete(row.intent_id);
                      else next.add(row.intent_id);
                      return next;
                    })
                  }
                  className="-mt-1 self-start text-[11px] text-primary hover:underline"
                >
                  {expanded.has(row.intent_id) ? "收起" : "展开全文"}
                </button>
              ) : null}
              {row.review_note ? (
                <p className="line-clamp-2 rounded border-l-2 border-amber-500/60 bg-amber-500/10 px-2 py-1 text-[11px] leading-relaxed text-foreground/80">
                  <span className="font-medium text-amber-700 dark:text-amber-400">预审建议 </span>
                  {row.review_note}
                </p>
              ) : (
                <p className="rounded border-l-2 border-border bg-muted/60 px-2 py-1 text-[11px] italic text-foreground/50">
                  预审中…（审核 agent 轮询后会补充建议；也可以直接人工处置）
                </p>
              )}
            </div>
          </div>
        );
      })}

      <Dialog open={target != null} onOpenChange={(v) => !v && setTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{mode === "approve" ? "通过意图" : "驳回意图"}</DialogTitle>
            <DialogDescription>
              {mode === "approve"
                ? "通过后可填写风险备注，执行者会收到「必须遵守」的约束段落。"
                : "驳回理由会作为修改建议退回 planner 修订这条意图。"}
            </DialogDescription>
          </DialogHeader>
          {target ? (
            <p className="line-clamp-3 rounded bg-muted/60 px-2 py-1.5 text-xs [overflow-wrap:anywhere]">{target.summary}</p>
          ) : null}
          <div className="space-y-3">
            {mode === "approve" ? (
              <div className="space-y-1.5">
                <Label>风险等级</Label>
                <Select value={risk} onValueChange={setRisk}>
                  <SelectTrigger size="sm" className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">低（默认）</SelectItem>
                    <SelectItem value="medium">中</SelectItem>
                    <SelectItem value="high">高</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="decision-note">
                {mode === "approve" ? "风险备注（可选）" : "驳回理由（必填）"}
              </Label>
              <Textarea
                id="decision-note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  mode === "approve"
                    ? "例如：只读验证，禁止写入业务数据；如遇 WAF 立即停止"
                    : "例如：与 #2451 重复，且缺少具体端点；请补上受影响 URL 与验证步骤"
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>
              取消
            </Button>
            <Button onClick={() => void submit()} disabled={busy > 0}>
              {busy > 0 ? <Loader2Icon className="mr-1 size-3.5 animate-spin" /> : null}
              确认{mode === "approve" ? "通过" : "驳回"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
