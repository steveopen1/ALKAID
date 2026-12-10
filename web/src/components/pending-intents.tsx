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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          跨任务待办：只显示已开启意图审核的任务。通过后可填风险备注（随意图下发给执行者）；驳回必须写清理由。
        </p>
        <Button size="sm" variant="ghost" onClick={() => void load()}>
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
        <Card>
          <CardContent className="py-14">
            <Empty>
              <EmptyHeader>
                <EmptyTitle>没有待审批的意图</EmptyTitle>
                <EmptyDescription>队列已清空。新意图送审后会自动出现在这里（每 10 秒刷新）。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      ) : null}

      {(items ?? []).map((row) => (
        <Card key={row.intent_id} className="gap-0 py-0">
          <CardContent className="flex flex-col gap-2 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/function/tasks/detail?id=${row.task_id}`}
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                {row.task_name || `任务 #${row.task_id}`}
                <ArrowUpRightIcon className="size-3" />
              </Link>
              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                优先级 {row.priority}
              </Badge>
              {row.pending_executor ? (
                <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                  执行者 {row.pending_executor}
                </Badge>
              ) : null}
              <span className="text-muted-foreground text-[10px]">
                意图 #{row.intent_id} · {new Date(row.created_at).toLocaleString("zh-CN")}
              </span>
            </div>
            <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{row.summary || "（无摘要）"}</p>
            {row.review_note ? (
              <p className="rounded bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">
                研判备注：{row.review_note}
              </p>
            ) : null}
            <div className="flex items-center justify-end gap-1.5">
              <Button size="sm" variant="outline" onClick={() => open("reject", row)} disabled={busy === row.intent_id}>
                <XIcon className="mr-1 size-3.5" />
                驳回
              </Button>
              <Button size="sm" onClick={() => open("approve", row)} disabled={busy === row.intent_id}>
                {busy === row.intent_id ? (
                  <Loader2Icon className="mr-1 size-3.5 animate-spin" />
                ) : (
                  <CheckIcon className="mr-1 size-3.5" />
                )}
                通过
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}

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
