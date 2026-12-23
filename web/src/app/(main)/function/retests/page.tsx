/**
 * page.tsx：交付中心「复测」工作台 + 复测概览。
 *
 * 两个 tab：
 *   - 复测总览（默认）：项目复测矩阵 + 逐漏洞最新结论/修复判断
 *   - 复测执行：以项目为主体的生命周期队列 + 状态快选 + 无上限批量下发
 *
 * 口径（后端 db/retest_overview.go 同源）：
 *   - 修复率分母 = 有明确结论的最新一次复测（fixed + reproduced），
 *     inconclusive / failed 不入分母；
 *   - 「已复测」按漏洞去重，每个漏洞只看最新结论。
 *
 * 主要函数/类型：
 *   - RetestsPage：主组件（筛选 + tab 切换）
 *   - OverviewTab：复测态势面板
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ArrowUpRightIcon,
  RadioIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TargetIcon,
  XIcon,
} from "lucide-react";

import { DistributionBar, GlowPanel, GradientStat, type VizTone } from "@/components/biz-viz";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { api } from "@/lib/api";
import { SEVERITY_FILTER_OPTIONS, statusMeta } from "@/lib/status";
import type {
  FindingQuery,
  FindingRetestOverview,
  FindingStats,
  RetestFindingRow,
  RetestOutcome,
  Severity,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { RetestWorkbench } from "./workbench-tab";

const UNASSIGNED_TASK = "__unassigned__";

// 严重度 → 行左侧色条：列表扫一眼就能按紧急度分辨，比读文字快。
const SEVERITY_BAR: Record<string, string> = {
  critical: "bg-rose-500",
  high: "bg-orange-500",
  medium: "bg-amber-500",
  low: "bg-sky-500",
};

const trendConfig = {
  runs: { label: "复测次数", color: "hsl(217 91% 60%)" },
  fixed: { label: "确认修复", color: "hsl(160 84% 45%)" },
  reproduced: { label: "仍可复现", color: "hsl(0 84% 60%)" },
} satisfies ChartConfig;

const OUTCOME_META: Record<RetestOutcome, { label: string; detail: string; badge: string }> = {
  fixed: {
    label: "已修复",
    detail: "复测未复现",
    badge: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  reproduced: {
    label: "仍可复现",
    detail: "尚未修复",
    badge: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  },
  inconclusive: {
    label: "无法确认",
    detail: "证据不足 / 环境阻塞",
    badge: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  never: {
    label: "未复测",
    detail: "尚无复测结论",
    badge: "border-border bg-muted text-muted-foreground",
  },
  pending: { label: "排队中", detail: "等待执行复测", badge: "border-blue-500/25 bg-blue-500/10 text-blue-600 dark:text-blue-400" },
  running: { label: "复测中", detail: "正在验证当前状态", badge: "border-blue-500/25 bg-blue-500/10 text-blue-600 dark:text-blue-400" },
  failed: { label: "复测失败", detail: "未取得结论，需重新发起", badge: "border-slate-500/30 bg-slate-500/10 text-muted-foreground" },
};

type OutcomeFilter = "all" | "reproduced" | "fixed" | "inconclusive" | "never" | "active";
const DETAIL_PAGE_SIZE = 12;

type RetestStatusCounts = Record<"all" | "never" | "retested" | "active" | "fixed" | "reproduced" | "inconclusive", number>;

function outcomeMeta(outcome: string) {
  return OUTCOME_META[outcome as RetestOutcome] ?? OUTCOME_META.failed;
}

function projectDisplayName(row: Pick<RetestFindingRow, "task_id" | "task_name">) {
  return row.task_name?.trim() || (row.task_id ? "未命名项目" : "未关联项目");
}

function OutcomeBadge({ outcome }: { outcome: string }) {
  const meta = outcomeMeta(outcome);
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium", meta.badge)}>
      {meta.label}
    </span>
  );
}

function pct(v: number) {
  return `${Math.round(v * 100)}%`;
}

function OverviewTab({ filter }: { filter: Omit<FindingQuery, "page" | "pageSize"> }) {
  const [data, setData] = React.useState<FindingRetestOverview | null>(null);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [projectFilter, setProjectFilter] = React.useState<number | null>(null);
  const [outcomeFilter, setOutcomeFilter] = React.useState<OutcomeFilter>("all");
  const [detailPage, setDetailPage] = React.useState(1);

  const key = JSON.stringify(filter);
  React.useEffect(() => {
    setProjectFilter(null);
    setOutcomeFilter("all");
    setDetailPage(1);
  }, [key]);
  React.useEffect(() => {
    let disposed = false;
    setLoading(true);
    void api
      .findingRetestOverview(filter)
      .then((d) => {
        if (!disposed) {
          setData(d);
          setError("");
        }
      })
      .catch((e: Error) => {
        if (!disposed) setError(e.message);
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (error) {
    return <Card className="border-destructive/40"><CardContent className="py-3 text-sm text-destructive">{error}</CardContent></Card>;
  }
  if (!data) {
    return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>;
  }

  const findings = data.findings ?? [];
  const latestCounts = findings.reduce(
    (acc, row) => {
      acc[row.outcome] += 1;
      return acc;
    },
    { fixed: 0, reproduced: 0, inconclusive: 0, never: 0, pending: 0, running: 0, failed: 0 } as Record<RetestOutcome, number>,
  );
  const activeCount = latestCounts.pending + latestCounts.running;
  const projectRows = data.by_task ?? [];
  const selectedProject = projectFilter == null ? null : projectRows.find((t) => t.task_id === projectFilter) ?? null;
  const scopedFindings = projectFilter == null ? findings : findings.filter((row) => row.task_id === projectFilter);
  const outcomeCounts = {
    all: scopedFindings.length,
    reproduced: scopedFindings.filter((row) => row.outcome === "reproduced").length,
    fixed: scopedFindings.filter((row) => row.outcome === "fixed").length,
    inconclusive: scopedFindings.filter((row) => row.outcome === "inconclusive").length,
    never: scopedFindings.filter((row) => row.outcome === "never").length,
    active: scopedFindings.filter((row) => row.outcome === "pending" || row.outcome === "running").length,
  };
  const outcomeFilters: { value: OutcomeFilter; label: string; count: number }[] = [
    { value: "all", label: "全部", count: outcomeCounts.all },
    { value: "reproduced", label: "仍可复现", count: outcomeCounts.reproduced },
    { value: "fixed", label: "已修复", count: outcomeCounts.fixed },
    { value: "inconclusive", label: "无法确认", count: outcomeCounts.inconclusive },
    { value: "never", label: "未复测", count: outcomeCounts.never },
    { value: "active", label: "进行中", count: outcomeCounts.active },
  ];
  const filteredFindings = scopedFindings.filter((row) => {
    if (outcomeFilter === "all") return true;
    if (outcomeFilter === "active") return row.outcome === "pending" || row.outcome === "running";
    return row.outcome === outcomeFilter;
  });
  const detailPages = Math.max(1, Math.ceil(filteredFindings.length / DETAIL_PAGE_SIZE));
  const currentDetailPage = Math.min(detailPage, detailPages);
  const pagedFindings = filteredFindings.slice((currentDetailPage - 1) * DETAIL_PAGE_SIZE, currentDetailPage * DETAIL_PAGE_SIZE);
  const selectProject = (taskId: number | null) => {
    setProjectFilter(taskId);
    setOutcomeFilter("all");
    setDetailPage(1);
  };
  const selectOutcome = (value: OutcomeFilter) => {
    setOutcomeFilter(value);
    setDetailPage(1);
  };
  const sevSegments = data.by_severity
    .filter((r) => r.total > 0)
    .map((r) => ({
      label: `${statusMeta("severity", r.severity).label} · ${r.retested}/${r.total}`,
      value: r.total,
      tone: ({ critical: "rose", high: "amber", medium: "yellow", low: "blue" } as Record<string, VizTone>)[r.severity] ?? "slate",
    }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <GradientStat
          icon={<ShieldCheckIcon className="size-3.5" />}
          label="已修复"
          value={String(latestCounts.fixed)}
          hint={`修复率 ${data.conclusive > 0 ? pct(data.fix_rate) : "—"} · 有明确结论 ${data.conclusive}`}
          tone={latestCounts.fixed > 0 ? "emerald" : "slate"}
        />
        <GradientStat
          icon={<SparklesIcon className="size-3.5" />}
          label="仍可复现"
          value={String(latestCounts.reproduced)}
          hint="仍未修复，优先跟进"
          tone={latestCounts.reproduced > 0 ? "rose" : "emerald"}
        />
        <GradientStat
          icon={<TargetIcon className="size-3.5" />}
          label="无法确认"
          value={String(latestCounts.inconclusive)}
          hint={`复测失败/中断 ${latestCounts.failed}`}
          tone={latestCounts.inconclusive > 0 ? "amber" : "slate"}
        />
        <GradientStat
          icon={<ShieldCheckIcon className="size-3.5" />}
          label="未复测"
          value={String(latestCounts.never)}
          hint={`共 ${data.total} 个漏洞待统筹`}
          tone="slate"
        />
        <GradientStat
          icon={<TargetIcon className="size-3.5" />}
          label="已复测覆盖"
          value={pct(data.cover_rate)}
          hint={`已测 ${data.retested} / ${data.total} · 每次按漏洞去重`}
          tone={data.cover_rate >= 0.6 ? "emerald" : data.cover_rate >= 0.3 ? "amber" : "rose"}
        />
        <GradientStat
          icon={<RadioIcon className="size-3.5" />}
          label="进行中"
          value={String(activeCount)}
          hint={`累计复测 ${data.runs} 次 · 排队 ${latestCounts.pending}`}
          tone={activeCount > 0 ? "blue" : "slate"}
        />
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="border-b py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-sm font-medium">项目复测矩阵</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                一眼看清每个项目：哪些仍可复现、哪些已修复、哪些无法确认、哪些还没复测。点击项目可筛选下方漏洞明细。
              </div>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              {selectedProject ? (
                <Button size="sm" variant="ghost" onClick={() => selectProject(null)}>
                  清除项目筛选
                </Button>
              ) : null}
              <span>{projectRows.length} 个项目</span>
            </div>
          </div>
        </CardHeader>
        <div className="max-h-[22rem] overflow-auto">
          <Table className="min-w-[980px]">
            <TableHeader className="bg-muted/35 sticky top-0 z-10">
              <TableRow>
                <TableHead className="min-w-[190px]">项目</TableHead>
                <TableHead className="text-right">漏洞</TableHead>
                <TableHead className="text-right">已复测</TableHead>
                <TableHead className="text-right">仍可复现</TableHead>
                <TableHead className="text-right">已修复</TableHead>
                <TableHead className="text-right">无法确认</TableHead>
                <TableHead className="text-right">失败/中断</TableHead>
                <TableHead className="text-right">未复测</TableHead>
                <TableHead className="text-right">进行中</TableHead>
                <TableHead className="text-right">覆盖率</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projectRows.map((t) => {
                const active = projectFilter === t.task_id;
                const name = projectDisplayName(t);
                return (
                  <TableRow
                    key={String(t.task_id)}
                    className={cn("cursor-pointer", active ? "bg-accent/70 hover:bg-accent/70" : "hover:bg-muted/35")}
                    onClick={() => selectProject(active ? null : t.task_id)}
                  >
                    <TableCell className="max-w-[240px]">
                      <button
                        type="button"
                        className="block w-full truncate text-left text-xs font-medium hover:underline"
                        title={name}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectProject(active ? null : t.task_id);
                        }}
                      >
                        {name}
                      </button>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{t.total}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.retested}</TableCell>
                    <TableCell className={cn("text-right font-medium tabular-nums", t.reproduced > 0 && "text-rose-600 dark:text-rose-400")}>{t.reproduced}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", t.fixed > 0 && "font-medium text-emerald-600 dark:text-emerald-400")}>{t.fixed}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", t.inconclusive > 0 && "font-medium text-amber-700 dark:text-amber-400")}>{t.inconclusive}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{t.failed}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{t.never}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", t.active > 0 && "font-medium text-blue-600 dark:text-blue-400")}>{t.active}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{pct(t.cover_rate)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {projectRows.length === 0 ? <div className="py-8 text-center text-xs text-muted-foreground">当前筛选下暂无项目</div> : null}
      </Card>

      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="border-b py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">漏洞复测明细</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                每个漏洞只看最新一次复测：仍可复现 = 尚未修复；已修复 = 复测未复现。无法确认 / 未复测单独列出，方便统筹。
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {outcomeFilters.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={outcomeFilter === item.value}
                  onClick={() => selectOutcome(item.value)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors",
                    outcomeFilter === item.value
                      ? "border-transparent bg-accent font-medium text-accent-foreground"
                      : "border-border text-muted-foreground hover:bg-muted/40",
                  )}
                >
                  {item.label}
                  <span className="tabular-nums opacity-70">{item.count}</span>
                </button>
              ))}
            </div>
          </div>
          {selectedProject ? (
            <div className="text-xs text-muted-foreground">
              当前项目：<span className="font-medium text-foreground">{projectDisplayName(selectedProject)}</span>
              <button type="button" className="ml-2 hover:text-foreground hover:underline" onClick={() => selectProject(null)}>
                查看全部项目
              </button>
            </div>
          ) : null}
        </CardHeader>
        <div className="overflow-x-auto">
          <Table className="min-w-[1180px]">
            <TableHeader className="bg-muted/35">
              <TableRow>
                <TableHead className="min-w-[150px]">项目</TableHead>
                <TableHead className="min-w-[300px]">漏洞</TableHead>
                <TableHead>等级</TableHead>
                <TableHead>原漏洞状态</TableHead>
                <TableHead className="min-w-[150px]">最新复测结论</TableHead>
                <TableHead className="min-w-[120px]">修复判断</TableHead>
                <TableHead className="min-w-[260px]">最新摘要 / 依据</TableHead>
                <TableHead className="whitespace-nowrap">最近复测</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedFindings.map((row) => {
                const meta = outcomeMeta(row.outcome);
                const title = row.name?.trim() || row.vulnclass?.trim() || "未命名漏洞";
                const summary = row.summary?.trim() || row.error?.trim() || "";
                return (
                  <TableRow key={String(row.finding_id)} className="align-top">
                    <TableCell className="max-w-[190px]">
                      <span className="block truncate text-xs text-muted-foreground" title={projectDisplayName(row)}>
                        {projectDisplayName(row)}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-[420px]">
                      <div className="line-clamp-2 text-[13px] leading-snug [overflow-wrap:anywhere]" title={title}>
                        {title}
                      </div>
                      {row.vulnclass ? <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{row.vulnclass}</div> : null}
                    </TableCell>
                    <TableCell>
                      <StatusBadge domain="severity" value={row.severity} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge domain="finding" value={row.finding_status} dot />
                    </TableCell>
                    <TableCell>
                      <OutcomeBadge outcome={row.outcome} />
                      <div className="mt-1 text-[11px] text-muted-foreground">{meta.detail}</div>
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          "text-xs",
                          row.outcome === "reproduced" && "font-medium text-rose-600 dark:text-rose-400",
                          row.outcome === "fixed" && "font-medium text-emerald-600 dark:text-emerald-400",
                        )}
                      >
                        {row.outcome === "reproduced"
                          ? "未修复"
                          : row.outcome === "fixed"
                            ? "已修复"
                            : row.outcome === "inconclusive"
                              ? "待确认"
                              : row.outcome === "never"
                                ? "未验证"
                                : "复测中"}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-[360px]">
                      {summary ? (
                        <span className="line-clamp-2 text-xs leading-snug text-muted-foreground" title={summary}>
                          {summary}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground/60">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                      {row.latest_at || "—"}
                      {row.retest_count > 1 ? <div className="text-[11px]">共 {row.retest_count} 次</div> : null}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button asChild size="xs" variant="ghost">
                        <Link href={`/function/findings/detail?id=${row.finding_id}`}>
                          详情 <ArrowUpRightIcon />
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {filteredFindings.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground">当前项目/结论筛选下没有漏洞。</div>
        ) : null}
        {filteredFindings.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
            <span>
              共 <span className="font-medium tabular-nums text-foreground">{filteredFindings.length}</span> 条 · 第 {currentDetailPage}/{detailPages} 页
              {loading ? " · 正在刷新…" : ""}
            </span>
            <div className="flex items-center gap-1.5">
              <Button size="xs" variant="outline" disabled={currentDetailPage <= 1} onClick={() => setDetailPage(currentDetailPage - 1)}>
                上一页
              </Button>
              <Button size="xs" variant="outline" disabled={currentDetailPage >= detailPages} onClick={() => setDetailPage(currentDetailPage + 1)}>
                下一页
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <GlowPanel tone="emerald">
          <div className="mb-3 flex items-baseline justify-between">
            <span className="text-sm font-medium">修复率</span>
            <span className="text-muted-foreground text-[11px]">分母只算有明确结论的漏洞</span>
          </div>
          <div className="mb-3 flex items-end gap-2">
            <span className="text-4xl font-semibold tabular-nums text-emerald-500">
              {data.conclusive > 0 ? pct(data.fix_rate) : "—"}
            </span>
            <span className="text-muted-foreground mb-1 text-xs">
              {data.fixed} 已修复 / {data.conclusive} 有结论
            </span>
          </div>
          <DistributionBar
            segments={[
              { label: `已修复 ${latestCounts.fixed}`, value: latestCounts.fixed, tone: "emerald" },
              { label: `仍可复现 ${latestCounts.reproduced}`, value: latestCounts.reproduced, tone: "rose" },
              { label: `无法确认 ${latestCounts.inconclusive}`, value: latestCounts.inconclusive, tone: "amber" },
              { label: `复测失败 ${latestCounts.failed}`, value: latestCounts.failed, tone: "slate" },
            ]}
            total={latestCounts.fixed + latestCounts.reproduced + latestCounts.inconclusive + latestCounts.failed}
          />
        </GlowPanel>

        <GlowPanel tone="blue">
          <div className="mb-3 flex items-baseline justify-between">
            <span className="text-sm font-medium">按风险等级</span>
            <span className="text-muted-foreground text-[11px]">复测数 / 总数</span>
          </div>
          <div className="space-y-2.5">
            {data.by_severity.map((r) => (
              <div key={r.severity} className="space-y-1">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium">{statusMeta("severity", r.severity).label}</span>
                  <span className="text-muted-foreground tabular-nums">
                    覆盖 {r.retested}/{r.total}（{pct(r.cover_rate)}） · 修复率 {r.total > 0 ? pct(r.fix_rate) : "—"}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn("h-full rounded-full transition-all duration-500", SEVERITY_BAR[r.severity] ?? "bg-slate-400")}
                    style={{ width: `${Math.max(r.cover_rate * 100, r.total > 0 ? 2 : 0)}%` }}
                  />
                </div>
              </div>
            ))}
            {data.by_severity.length === 0 ? <div className="py-6 text-center text-xs text-muted-foreground">暂无数据</div> : null}
          </div>
        </GlowPanel>
      </div>

      <div>
        <GlowPanel tone="amber">
          <div className="mb-3 flex items-baseline justify-between">
            <span className="text-sm font-medium">近 14 天复测趋势</span>
            <span className="text-muted-foreground text-[11px]">次数 / 结论</span>
          </div>
          <ChartContainer config={trendConfig} className="h-[170px] w-full">
            <AreaChart data={data.trend} margin={{ top: 6, right: 4, bottom: 0, left: -22 }}>
              <defs>
                <linearGradient id="retestRuns" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-runs)" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="var(--color-runs)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} tickMargin={6} interval="preserveStartEnd" />
              <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10 }} width={26} allowDecimals={false} />
              <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
              <Area dataKey="runs" type="monotone" stroke="var(--color-runs)" strokeWidth={2} fill="url(#retestRuns)" dot={false} />
              <Area dataKey="fixed" type="monotone" stroke="var(--color-fixed)" strokeWidth={1.4} fill="transparent" dot={false} />
              <Area dataKey="reproduced" type="monotone" stroke="var(--color-reproduced)" strokeWidth={1.4} strokeDasharray="3 3" fill="transparent" dot={false} />
            </AreaChart>
          </ChartContainer>
        </GlowPanel>

      </div>

      <Card className="border-dashed">
        <CardContent className="py-2 text-[11px] text-muted-foreground">
          口径：修复率 = 最新结论为「已修复」的漏洞 / 有明确结论（已修复 + 仍可复现）的漏洞；
          无法确认与复测失败不计入分母。「已复测」按漏洞去重，同一漏洞复测多次只算一条。
          {loading ? " 正在刷新…" : ""}
        </CardContent>
      </Card>
    </div>
  );
}

export default function RetestsPage() {
  const [tab, setTab] = React.useState("overview");
  const [severity, setSeverity] = React.useState<"all" | Severity>("all");
  const [task, setTask] = React.useState("all");
  const [retestState, setRetestState] = React.useState("all");
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [stats, setStats] = React.useState<FindingStats | null>(null);
  const [statusCounts, setStatusCounts] = React.useState<RetestStatusCounts | null>(null);

  React.useEffect(() => {
    let disposed = false;
    void api.findingStats().then((s) => !disposed && setStats(s)).catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, []);

  // 输入即搜：防抖 300ms；按 Enter 仍可立即搜索。
  React.useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // 状态下拉的数量只随风险/项目/搜索变化；不包含“复测状态”自身，
  // 否则选了一个状态后其它状态的数量都会变成0。
  React.useEffect(() => {
    let disposed = false;
    void api
      .findingRetestOverview({
        severity: severity === "all" ? undefined : severity,
        task: task === "all" ? undefined : task,
        query: query || undefined,
        sort: "severity",
      })
      .then((d) => {
        if (disposed) return;
        const raw: Record<RetestOutcome, number> = { fixed: 0, reproduced: 0, inconclusive: 0, never: 0, pending: 0, running: 0, failed: 0 };
        for (const row of d.findings ?? []) raw[row.outcome] += 1;
        const total = (d.findings ?? []).length;
        setStatusCounts({
          all: total,
          never: raw.never,
          retested: total - raw.never,
          active: raw.pending + raw.running,
          fixed: raw.fixed,
          reproduced: raw.reproduced,
          inconclusive: raw.inconclusive,
        });
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [severity, task, query]);

  const filter = React.useMemo<Omit<FindingQuery, "page" | "pageSize">>(
    () => ({
      severity: severity === "all" ? undefined : severity,
      task: task === "all" ? undefined : task,
      retest: retestState === "all" ? undefined : (retestState as FindingQuery["retest"]),
      query: query || undefined,
      sort: "severity",
    }),
    [severity, task, retestState, query],
  );

  const clearFilters = () => {
    setSeverity("all");
    setTask("all");
    setRetestState("all");
    setSearch("");
    setQuery("");
  };
  const hasFilters =
    severity !== "all" || !!query || task !== "all" || retestState !== "all";

  return (
    <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
      <PageHeader
        icon={<ShieldCheckIcon />}
        title="复测"
        actions={
          <TabsList>
            <TabsTrigger value="overview">复测总览</TabsTrigger>
            <TabsTrigger value="workbench">复测执行</TabsTrigger>
          </TabsList>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-9 w-72 shrink-0 rounded-md bg-background/70">
          <InputGroupInput
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setQuery(search.trim());
            }}
            placeholder="搜索漏洞名称、摘要或项目"
            aria-label="搜索漏洞"
            className="text-sm"
          />
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          {search ? (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="清除搜索"
                title="清除搜索"
                onClick={() => {
                  setSearch("");
                  setQuery("");
                }}
              >
                <XIcon aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        <ToggleGroup
          type="single"
          value={severity}
          onValueChange={(v) => v && setSeverity(v as "all" | Severity)}
          variant="outline"
          size="sm"
          spacing={0}
        >
          {SEVERITY_FILTER_OPTIONS.map(([val, label]) => (
            <ToggleGroupItem key={val} value={val} aria-label={`按${label}等级筛选`}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Select value={task} onValueChange={setTask}>
          <SelectTrigger size="sm" className="w-56 shrink-0">
            <SelectValue placeholder="项目 / 任务" />
          </SelectTrigger>
          <SelectContent position="popper" align="start" className="w-[20rem]">
            <SelectItem value="all">全部项目 / 任务</SelectItem>
            <SelectItem value={UNASSIGNED_TASK}>未关联 / 任务已删除</SelectItem>
            {(stats?.tasks ?? []).map((t) => {
              const id = String(t.id);
              const label = t.name || t.description || "未命名项目";
              return (
                <SelectItem key={id} value={id}>
                  <span className="flex w-full items-center gap-1">
                    <span className="min-w-0 truncate" title={label}>
                      {label}
                    </span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">（{t.count}）</span>
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
        <Select value={retestState} onValueChange={setRetestState}>
          <SelectTrigger size="sm" className="w-48 shrink-0">
            <SelectValue placeholder="复测状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部复测状态{statusCounts ? ` ${statusCounts.all}` : ""}</SelectItem>
            <SelectItem value="never">未复测{statusCounts ? ` ${statusCounts.never}` : ""}</SelectItem>
            <SelectItem value="retested">已复测{statusCounts ? ` ${statusCounts.retested}` : ""}</SelectItem>
            <SelectItem value="active">复测中{statusCounts ? ` ${statusCounts.active}` : ""}</SelectItem>
            <SelectItem value="fixed">已修复{statusCounts ? ` ${statusCounts.fixed}` : ""}</SelectItem>
            <SelectItem value="reproduced">复测后仍存在{statusCounts ? ` ${statusCounts.reproduced}` : ""}</SelectItem>
            <SelectItem value="inconclusive">无法确认{statusCounts ? ` ${statusCounts.inconclusive}` : ""}</SelectItem>
          </SelectContent>
        </Select>
        {hasFilters ? (
          <Button size="sm" variant="ghost" onClick={clearFilters}>
            清除筛选
          </Button>
        ) : null}
      </div>

      <TabsContent value="overview">
        <OverviewTab filter={filter} />
      </TabsContent>
      <TabsContent value="workbench">
        <RetestWorkbench filter={filter} />
      </TabsContent>
    </Tabs>
  );
}
