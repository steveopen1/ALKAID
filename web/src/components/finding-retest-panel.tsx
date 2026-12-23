/**
 * finding-retest-panel.tsx：漏洞复测记录列表面板，展示状态与结论并轮询进行中复测。
 * 主要函数/类型：
 *   - FindingRetestPanel：复测列表面板组件（启动入口、状态/结论标签）
 */
"use client";

import * as React from "react";

import Link from "next/link";

import {
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  ClockIcon,
  FileSearchIcon,
  ListChecksIcon,
  RotateCcwIcon,
} from "lucide-react";

import { FindingRetestDialog } from "@/components/finding-retest-dialog";
import { Markdown } from "@/components/markdown";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { parseRetestEvidence, plainEvidenceHeading } from "@/lib/retest-evidence";
import type { FindingRetest, TrafficExchange } from "@/lib/types";
import { cn } from "@/lib/utils";

const statusLabels = {
  pending: "等待启动",
  running: "复测中",
  completed: "已完成",
  failed: "复测失败",
  stopped: "已停止",
};
function active(r: FindingRetest) {
  return r.status === "pending" || r.status === "running";
}

function retestVerdict(item: FindingRetest) {
  if (item.status === "completed" && item.verdict === "fixed") {
    return { label: "已修复", note: "复测未复现", tone: "emerald", badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400", accent: "border-l-emerald-500" };
  }
  if (item.status === "completed" && item.verdict === "reproduced") {
    return { label: "仍可复现", note: "漏洞仍存在 · 尚未修复", tone: "rose", badge: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400", accent: "border-l-rose-500" };
  }
  if (item.status === "completed" && item.verdict === "inconclusive") {
    return { label: "无法确认", note: "证据或环境不足，不能判定已修复", tone: "amber", badge: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400", accent: "border-l-amber-500" };
  }
  if (item.status === "completed") {
    return { label: "无明确结论", note: "已完成但未保存结论", tone: "amber", badge: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400", accent: "border-l-amber-500" };
  }
  if (active(item)) {
    return { label: statusLabels[item.status], note: "正在核对当前状态", tone: "blue", badge: "border-blue-500/25 bg-blue-500/10 text-blue-600 dark:text-blue-400", accent: "border-l-blue-500" };
  }
  return { label: statusLabels[item.status], note: "未取得有效结论，可重新发起", tone: "slate", badge: "border-slate-500/30 bg-slate-500/10 text-muted-foreground", accent: "border-l-slate-400" };
}

function VerdictIcon({ tone }: { tone: string }) {
  if (tone === "emerald") return <CircleCheckIcon className="size-3.5 shrink-0" aria-hidden="true" />;
  if (tone === "rose" || tone === "slate") return <CircleXIcon className="size-3.5 shrink-0" aria-hidden="true" />;
  if (tone === "blue") return <ClockIcon className="size-3.5 shrink-0" aria-hidden="true" />;
  return <CircleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />;
}

function VerdictBadge({ item }: { item: FindingRetest }) {
  const info = retestVerdict(item);
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium", info.badge)}>
      <VerdictIcon tone={info.tone} />
      {info.label}
    </span>
  );
}

function fmtRetestTime(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString("zh-CN", { hour12: false });
}

function httpStatusTone(status: number) {
  if (status >= 500) return "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400";
  if (status >= 400) return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400";
  if (status >= 300) return "border-blue-500/25 bg-blue-500/10 text-blue-600 dark:text-blue-400";
  if (status >= 200) return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  return "border-border bg-muted text-muted-foreground";
}

/** 真实录制流量步骤：默认只显示摘要，点开才请求原始请求/响应，避免大报文拖慢列表。 */
function TrafficStepCard({ exchange, index }: { exchange: TrafficExchange; index: number }) {
  const [expanded, setExpanded] = React.useState(false);
  const [detail, setDetail] = React.useState<{ req: string; resp: string } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!expanded || detail) return;
    let alive = true;
    setLoading(true);
    setError("");
    void api
      .trafficExchange(exchange.id)
      .then((d) => {
        if (alive) setDetail({ req: d.req ?? "", resp: d.resp ?? "" });
      })
      .catch((e: Error) => {
        if (alive) setError(e.message || "加载原始流量失败");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [expanded, detail, exchange.id]);

  return (
    <div className="min-w-0 overflow-hidden rounded-md border bg-card/50">
      <button
        type="button"
        className="flex w-full min-w-0 flex-wrap items-center gap-2 px-2.5 py-2 text-left hover:bg-muted/30"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <ChevronDownIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-link">步骤 {index + 1}</span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold">{exchange.method}</span>
        <span className={cn("shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums", httpStatusTone(exchange.status))}>
          {exchange.status}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" title={exchange.url}>
          {exchange.url}
        </span>
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{fmtRetestTime(exchange.ts)}</span>
      </button>
      {expanded ? (
        <div className="min-w-0 space-y-2 border-t bg-muted/15 px-3 py-2.5">
          {error ? <p className="text-destructive text-xs">{error}</p> : null}
          {loading && !detail ? (
            <p className="flex items-center gap-1.5 text-muted-foreground text-xs"><Spinner className="size-3.5" /> 正在读取原始请求/响应…</p>
          ) : null}
          {detail ? (
            <>
              <div>
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">原始请求</div>
                <pre className="max-h-64 min-w-0 max-w-full overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 px-2.5 py-2 font-mono text-[11px] leading-relaxed">{detail.req || "（无请求内容）"}</pre>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">原始响应</div>
                <pre className="max-h-72 min-w-0 max-w-full overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 px-2.5 py-2 font-mono text-[11px] leading-relaxed">{detail.resp || "（无响应内容）"}</pre>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function FindingRetestPanel({
  findingId,
  findingName,
  readOnly = false,
  onCompleted,
}: {
  findingId: string;
  findingName?: string;
  readOnly?: boolean;
  onCompleted?: () => void;
}) {
  const [items, setItems] = React.useState<FindingRetest[] | null>(null);
  const [error, setError] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState<Record<number, boolean>>({});
  const requestSeq = React.useRef(0);
  const previousItems = React.useRef<FindingRetest[]>([]);

  const load = React.useCallback(async () => {
    const seq = ++requestSeq.current;
    try {
      const rows = await api.findingRetests(findingId);
      if (seq !== requestSeq.current) return;
      const completed = previousItems.current.some(
        (item) => active(item) && rows.some((row) => row.id === item.id && !active(row)),
      );
      previousItems.current = rows;
      setItems(rows);
      setError("");
      if (completed) onCompleted?.();
    } catch (e) {
      if (seq === requestSeq.current) setError((e as Error).message);
    }
  }, [findingId, onCompleted]);

  React.useEffect(() => {
    void load();
    return () => {
      requestSeq.current++;
    };
  }, [load]);

  React.useEffect(() => {
    if (error || !items?.some(active)) return;
    const timer = setTimeout(() => void load(), 3000);
    return () => clearTimeout(timer);
  }, [error, items, load]);

  const running = items?.find(active);

  // 最新结论：按创建时间取最近一条「已完成且带结论」的复测。
  // 注意这是**派生值**：不回写 findings.status，漏洞自身的状态仍由人工显式维护。
  const latestVerdict = React.useMemo(() => {
    const completed = (items ?? []).filter((r) => r.status === "completed" && r.verdict);
    if (completed.length === 0) return "" as const;
    const sorted = [...completed].sort(
      (a, b) => new Date(b.finished_at ?? b.created_at).getTime() - new Date(a.finished_at ?? a.created_at).getTime(),
    );
    return sorted[0].verdict as "" | "fixed" | "reproduced" | "inconclusive";
  }, [items]);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>复测过程</CardTitle>
            {/* 派生徽标：只读地表达「最新一次复测结论」，不回写漏洞状态 */}
            {latestVerdict ? (
              <Badge variant={latestVerdict === "fixed" ? "default" : latestVerdict === "reproduced" ? "destructive" : "secondary"}>
                {latestVerdict === "fixed" ? "已修复" : latestVerdict === "reproduced" ? "未修复" : "无法确认"}
              </Badge>
            ) : items && items.length > 0 ? (
              <Badge variant="secondary">无明确结论</Badge>
            ) : items ? (
              <Badge variant="outline">未复测</Badge>
            ) : null}
          </div>
          <CardDescription>
            每次复测只追加一条记录，不会修改漏洞的概览、复现过程与证据；修复与否以「最新一次结论」为准。
          </CardDescription>
        </div>
        {running?.conversation_id != null ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`/chat?c=${running.conversation_id}`} title="查看正在进行的复测会话">
              <Spinner data-icon="inline-start" aria-hidden="true" />
              复测中
            </Link>
          </Button>
        ) : null}
        {!running && !readOnly ? (
          <Button size="sm" onClick={() => setOpen(true)} disabled={items === null || !!error}>
            <RotateCcwIcon data-icon="inline-start" />
            发起复测
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>
              加载复测记录失败：{error}
              <Button variant="outline" size="sm" onClick={() => void load()}>
                重试
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {!error && items === null ? <Skeleton className="h-16 w-full" /> : null}
        {!error && items?.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>暂无复测记录</EmptyTitle>
              <EmptyDescription>修复部署后可发起复测；每次复测都会作为独立一条记录留在这里。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {!error && items ? (
          <div className="space-y-3">
            {items.length > 0 ? (
              <div className="text-[11px] text-muted-foreground">
                共 {items.length} 次复测 · 最新一次默认展开；历史记录点击标题展开
              </div>
            ) : null}
            {items.map((item, index) => {
              const isLatest = index === 0;
              const expanded = !(collapsed[item.id] ?? !isLatest);
              const info = retestVerdict(item);
              const doc = expanded && item.status === "completed" && item.evidence ? parseRetestEvidence(item.evidence) : null;
              const hasStructured = !!doc && !!(doc.intro || doc.sections.length);
              return (
                <div
                  key={item.id}
                  className={cn("min-w-0 overflow-hidden rounded-lg border bg-card", isLatest && "border-primary/30")}
                >
                  <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left"
                      onClick={() =>
                        setCollapsed((prev) => ({
                          ...prev,
                          [item.id]: expanded,
                        }))
                      }
                      aria-expanded={expanded}
                    >
                      <ChevronDownIcon className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
                      <span className="text-sm font-medium">第 {items.length - index} 次复测</span>
                      {isLatest ? (
                        <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-400">最新</span>
                      ) : null}
                      <VerdictBadge item={item} />
                      <span className="text-muted-foreground text-xs">{fmtRetestTime(item.finished_at ?? item.created_at)}</span>
                    </button>
                    {item.conversation_id != null ? (
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/chat?c=${item.conversation_id}`}>查看会话</Link>
                      </Button>
                    ) : (
                      <span className="text-muted-foreground text-xs">会话已删除</span>
                    )}
                  </div>

                  {expanded ? (
                    <div className="min-w-0 space-y-3 border-t px-3 py-3">
                      {item.status === "completed" && item.summary ? (
                        <div className={cn("rounded-md border border-l-2 bg-muted/20 px-3 py-2.5", info.accent)}>
                          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs font-medium">
                            <ListChecksIcon className="size-3.5" aria-hidden="true" />
                            本次复测摘要
                            <span className="ml-auto font-normal text-muted-foreground">{info.note}</span>
                          </div>
                          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{item.summary}</p>
                        </div>
                      ) : null}
                      {item.status !== "completed" && !item.error ? (
                        <p className="text-sm text-muted-foreground">{info.note}</p>
                      ) : null}
                      {item.error ? (
                        <p className="whitespace-pre-wrap break-words text-destructive text-sm">{item.error}</p>
                      ) : null}
                      {item.notes ? (
                        <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
                          补充说明：{item.notes}
                        </p>
                      ) : null}

                      {item.status === "completed" && item.evidence ? (
                        hasStructured && doc ? (
                          <div className="min-w-0 space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="flex items-center gap-1.5 text-sm font-medium">
                                <FileSearchIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                                复测证据与步骤
                              </div>
                              <span className="text-muted-foreground text-[11px]">按证据原文分节；步骤与代码块保留</span>
                            </div>
                            {doc.title ? (
                              <div className="text-muted-foreground text-xs font-medium">{plainEvidenceHeading(doc.title)}</div>
                            ) : null}
                            {doc.intro ? (
                              <div className="min-w-0 overflow-x-auto rounded-md border bg-muted/20 px-3 py-2">
                                <Markdown text={doc.intro} />
                              </div>
                            ) : null}
                            {doc.sections.map((section, si) => (
                              <section key={`${item.id}-${si}`} className="min-w-0 overflow-hidden rounded-md border bg-background/40">
                                {section.title ? (
                                  <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-2">
                                    <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded bg-primary/10 px-1 text-[11px] font-semibold tabular-nums text-link">
                                      {String(si + 1).padStart(2, "0")}
                                    </span>
                                    <h4 className="min-w-0 flex-1 break-words text-sm font-semibold">
                                      {plainEvidenceHeading(section.title)}
                                    </h4>
                                  </div>
                                ) : null}
                                <div className="space-y-3 px-3 py-2.5">
                                  {section.body ? (
                                    <div className="min-w-0 overflow-x-auto">
                                      <Markdown text={section.body} />
                                    </div>
                                  ) : null}
                                  {section.steps.map((step, sti) => (
                                    <div key={`${item.id}-${si}-${sti}`} className="min-w-0 rounded-md border bg-card/60 px-3 py-2">
                                      <div className="flex items-start gap-2">
                                        <span className="mt-0.5 inline-flex shrink-0 items-center rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-link">
                                          步骤 {sti + 1}
                                        </span>
                                        <div className="min-w-0 flex-1 break-words text-sm font-medium">
                                          {plainEvidenceHeading(step.title)}
                                        </div>
                                      </div>
                                      {step.body ? (
                                        <div className="mt-2 min-w-0 overflow-x-auto border-t pt-2">
                                          <Markdown text={step.body} />
                                        </div>
                                      ) : null}
                                    </div>
                                  ))}
                                </div>
                              </section>
                            ))}
                          </div>
                        ) : (
                          <div className="min-w-0 overflow-x-auto rounded-md border bg-muted/15 px-3 py-2">
                            <Markdown text={item.evidence} />
                          </div>
                        )
                      ) : null}
                      {item.status === "completed" ? (
                        item.traffic && item.traffic.length > 0 ? (
                          <div className="min-w-0 space-y-2">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <div className="flex items-center gap-1.5 text-sm font-medium">
                                <ListChecksIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                                实跑流量证据
                              </div>
                              <span className="text-muted-foreground text-[11px]">
                                {item.traffic.length} 条真实录制 · 按复测时间窗与证据完整URL匹配 · 点击步骤查看原始请求/响应
                              </span>
                            </div>
                            <div className="min-w-0 space-y-2">
                              {item.traffic.map((exchange, ti) => (
                                <TrafficStepCard key={exchange.id} exchange={exchange} index={ti} />
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-md border border-dashed px-3 py-2.5 text-xs text-muted-foreground">
                            <div className="font-medium text-foreground/80">未能匹配到真实录制流量</div>
                            <div className="mt-0.5">本条复测没有可唯一对应的请求/响应原文，不能作为流量实证。可能原因：证据未写出完整URL、当时未经过录制代理或流量已超过保留期。</div>
                          </div>
                        )
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </CardContent>
      {open ? (
        <FindingRetestDialog
          findingId={findingId}
          findingName={findingName}
          onClose={() => setOpen(false)}
          onStarted={(retest) => {
            requestSeq.current++;
            const rows = [retest, ...previousItems.current.filter((item) => item.id !== retest.id)];
            previousItems.current = rows;
            setItems(rows);
            setError("");
            void load();
          }}
        />
      ) : null}
    </Card>
  );
}
