/**
 * page.tsx：交付中心「复测」工作台 + 复测概览。
 *
 * 两个 tab：
 *   - 复测执行：可批量勾选的漏洞列表 + 右侧复测面板（发起/历史/证据）
 *   - 复测概览（最右）：修复率、覆盖率、分级/分任务态势、14 天趋势
 *
 * 口径（后端 db/retest_overview.go 同源）：
 *   - 修复率分母 = 有明确结论的最新一次复测（fixed + reproduced），
 *     inconclusive / failed 不入分母；
 *   - 「已复测」按漏洞去重，每个漏洞只看最新结论。
 *
 * 主要函数/类型：
 *   - RetestsPage：主组件（筛选 + tab 切换 + 批量操作）
 *   - FindingRow：单行（勾选框 + 聚焦 + 复测状态）
 *   - OverviewTab：复测态势面板
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { toast } from "sonner";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Loader2Icon,
  RadioIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TargetIcon,
} from "lucide-react";

import { DistributionBar, GlowPanel, GradientStat, type VizTone } from "@/components/biz-viz";
import { FindingRetestPanel } from "@/components/finding-retest-panel";
import { PageHeader } from "@/components/page-header";
import { SelectAllToolbarButton } from "@/components/select-all-control";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { api } from "@/lib/api";
import { SEVERITY_FILTER_OPTIONS, statusMeta } from "@/lib/status";
import type {
  ActiveFindingRetest,
  Finding,
  FindingQuery,
  FindingRetestOverview,
  FindingStats,
  FindingsPage,
  RetestFindingRow,
  RetestOutcome,
  Severity,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;
// 与后端 startFindingRetestsBatch 的 maxBatch 保持一致：超出会被 400 拒绝，
// 所以前端在「未复测优先」里只取前 50 条，并在勾选超限时禁用批量按钮。
const MAX_BATCH = 50;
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

function findingLabel(finding: Finding) {
  return finding.name?.trim() || finding.vulnclass.trim() || "未分类";
}

function pct(v: number) {
  return `${Math.round(v * 100)}%`;
}

/** 单行：勾选框 + 标题 + 徽标。点行体（非勾选框）聚焦到右侧面板。 */
function FindingRow({
  finding,
  checked,
  focused,
  retestStatus,
  onToggle,
  onFocus,
}: {
  finding: Finding;
  checked: boolean;
  focused: boolean;
  retestStatus?: string;
  onToggle: () => void;
  onFocus: () => void;
}) {
  const sev = statusMeta("severity", finding.severity);
  return (
    <div
      className={cn(
        "group flex items-start gap-2 rounded-md px-1.5 py-2 transition-colors",
        focused ? "bg-muted/70" : "hover:bg-muted/40",
      )}
    >
      <Checkbox
        checked={checked}
        onCheckedChange={onToggle}
        aria-label={`选择漏洞：${findingLabel(finding)}`}
        className="mt-0.5"
      />
      <button type="button" onClick={onFocus} className="flex min-w-0 flex-1 items-start gap-2 text-left">
        <span
          className={cn("mt-1 h-8 w-1 shrink-0 rounded-full", SEVERITY_BAR[finding.severity] ?? "bg-muted-foreground/40")}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[13px] leading-snug [overflow-wrap:anywhere]">{findingLabel(finding)}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
              {sev.label}
            </Badge>
            <StatusBadge domain="finding" value={finding.status} dot />
            {retestStatus ? (
              <Badge
                variant={retestStatus === "running" ? "default" : "secondary"}
                className="px-1.5 py-0 text-[10px]"
              >
                <RadioIcon className="mr-0.5 size-2.5" />
                {retestStatus === "running" ? "复测中" : "排队中"}
              </Badge>
            ) : null}
            {finding.task_description ? (
              <span className="max-w-[9rem] truncate text-[10px] text-muted-foreground" title={finding.task_description}>
                {finding.task_description}
              </span>
            ) : null}
          </span>
        </span>
      </button>
    </div>
  );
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
  const [page, setPage] = React.useState(1);
  const [severity, setSeverity] = React.useState<"all" | Severity>("all");
  const [task, setTask] = React.useState("all");
  const [company, setCompany] = React.useState("all");
  // 复测状态筛选：never=未复测 / retested=已复测 / active=复测中 /
  // fixed|reproduced|inconclusive=最新一次复测的结论。
  const [retestState, setRetestState] = React.useState("all");
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [stats, setStats] = React.useState<FindingStats | null>(null);
  const [data, setData] = React.useState<FindingsPage | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
  const [focusedId, setFocusedId] = React.useState("");
  const [active, setActive] = React.useState<Map<string, string>>(new Map());
  const [selectingAll, setSelectingAll] = React.useState(false);
  const [batchBusy, setBatchBusy] = React.useState(false);
  const [refreshVersion, setRefreshVersion] = React.useState(0);
  const refresh = React.useCallback(() => setRefreshVersion((v) => v + 1), []);

  React.useEffect(() => {
    setPage(1);
  }, [severity, query, task, company, retestState]);

  // 下拉选项
  React.useEffect(() => {
    let disposed = false;
    void api.findingStats().then((s) => !disposed && setStats(s)).catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [refreshVersion]);

  // 进行中的复测（用于行内「复测中」徽标）：轻量接口，5 秒刷一次。
  React.useEffect(() => {
    let disposed = false;
    async function load() {
      try {
        const rows: ActiveFindingRetest[] = await api.activeFindingRetests();
        if (disposed) return;
        const m = new Map<string, string>();
        for (const r of rows) m.set(String(r.finding_id), r.status);
        setActive(m);
      } catch {
        /* 忽略：徽标不是关键路径 */
      }
    }
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 5000);
    return () => {
      disposed = true;
      window.clearInterval(t);
    };
  }, [refreshVersion]);

  const filter = React.useMemo<Omit<FindingQuery, "page" | "pageSize">>(
    () => ({
      severity: severity === "all" ? undefined : severity,
      task: task === "all" ? undefined : task,
      company: company === "all" ? undefined : company,
      retest: retestState === "all" ? undefined : (retestState as FindingQuery["retest"]),
      query: query || undefined,
      sort: "severity",
    }),
    [severity, task, company, retestState, query],
  );

  React.useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await api.findingsPage({ ...filter, page, pageSize: PAGE_SIZE });
        if (disposed) return;
        const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setData(result);
        setFocusedId((cur) => (result.items.some((f) => f.id === cur) ? cur : (result.items[0]?.id ?? "")));
      } finally {
        if (!disposed) timer = setTimeout(() => void load(), 6000);
      }
    }
    void refreshVersion;
    void load();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [filter, page, refreshVersion]);

  const loaded = data?.page === page;
  const findings = loaded ? (data?.items ?? []) : [];
  const focused = findings.find((f) => f.id === focusedId) ?? findings[0];
  const hasFilters =
    severity !== "all" || !!query || task !== "all" || company !== "all" || retestState !== "all";
  const pageIds = findings.map((f) => f.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  const toggle = React.useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const togglePage = React.useCallback(() => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) for (const id of pageIds) next.delete(id);
      else for (const id of pageIds) next.add(id);
      return next;
    });
  }, [allPageSelected, pageIds]);

  const selectAllMatching = React.useCallback(async () => {
    setSelectingAll(true);
    try {
      const { ids } = await api.findingIds(filter);
      setSelected(new Set(ids.map(String)));
      toast.success(`已选中全部筛选结果（${ids.length} 条）`);
    } catch (e) {
      toast.error((e as Error).message || "全选失败");
    } finally {
      setSelectingAll(false);
    }
  }, [filter]);

  // 未复测优先：一键 = 把筛选切到「未复测」+ 勾上前 50 条。
  // 为什么只取 50：批量接口单次上限就是 50（每条都会起一个复测会话，太多会压垮并发）。
  // 跑完一批再点一次即可继续捞，队列会自然推进。
  const selectNeverRetested = React.useCallback(async () => {
    setRetestState("never");
    setSelectingAll(true);
    try {
      const { ids, total } = await api.findingIds({ ...filter, retest: "never" });
      const picked = ids.slice(0, MAX_BATCH);
      setSelected(new Set(picked.map(String)));
      if (picked.length === 0) {
        toast.info("当前筛选下没有未复测的漏洞");
      } else if (ids.length > MAX_BATCH) {
        toast.success(`已选中前 ${picked.length} 条未复测（共 ${total} 条，单次上限 ${MAX_BATCH}，可重复执行）`);
      } else {
        toast.success(`已选中全部 ${picked.length} 条未复测漏洞`);
      }
    } catch (e) {
      toast.error((e as Error).message || "选取未复测漏洞失败");
    } finally {
      setSelectingAll(false);
    }
  }, [filter]);

  const runBatch = React.useCallback(async () => {
    if (selected.size === 0) return;
    setBatchBusy(true);
    try {
      const res = await api.startFindingRetestsBatch([...selected].map(Number), "");
      const parts = [`已发起 ${res.created.length} 个复测`];
      if (res.skipped.length) parts.push(`${res.skipped.length} 个已在复测中（跳过）`);
      if (res.failed.length) parts.push(`${res.failed.length} 个失败`);
      (res.failed.length ? toast.warning : toast.success)(parts.join("，"));
      setSelected(new Set());
      refresh();
    } catch (e) {
      toast.error((e as Error).message || "批量发起失败");
    } finally {
      setBatchBusy(false);
    }
  }, [selected, refresh]);

  const clearFilters = () => {
    setSeverity("all");
    setTask("all");
    setCompany("all");
    setRetestState("all");
    setSearch("");
    setQuery("");
  };

  return (
    // 外层就是 Tabs：这样 TabsList 能挂到 PageHeader 右侧，tab 切换在页面右上角，
    // 不占内容区一行。TabsContent 仍是它的子树，Radix 的 context 不受影响。
    <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
      <PageHeader
        icon={<ShieldCheckIcon />}
        title="复测"
        description="按项目统筹复测：一眼看清哪些漏洞仍可复现（未修复）、已修复（复测未复现）、无法确认或尚未复测；需要发起复测时切到「复测执行」。"
        actions={
          <TabsList>
            <TabsTrigger value="overview">复测总览</TabsTrigger>
            <TabsTrigger value="workbench">复测执行</TabsTrigger>
          </TabsList>
        }
      />

      {/* 筛选器在 tab 外：切到概览时同一组筛选继续生效，两页口径一致。 */}
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-56 shrink-0">
          <InputGroupInput
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="检索漏洞内容"
            aria-label="检索漏洞内容"
          />
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
        </InputGroup>
        <Button size="sm" variant="outline" onClick={() => setQuery(search.trim())}>
          搜索
        </Button>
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
        <Select value={company} onValueChange={setCompany}>
          <SelectTrigger size="sm" className="w-40 shrink-0">
            <SelectValue placeholder="公司" />
          </SelectTrigger>
          <SelectContent position="popper" align="start" className="w-[18rem]">
            <SelectItem value="all">全部公司</SelectItem>
            {(stats?.companies ?? []).map((c) => (
              <SelectItem key={String(c.id)} value={String(c.id)}>
                <span className="flex w-full items-center gap-1">
                  <span className="min-w-0 truncate" title={c.name}>
                    {c.name}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">（{c.count}）</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={task} onValueChange={setTask}>
          <SelectTrigger size="sm" className="w-56 shrink-0">
            <SelectValue placeholder="任务" />
          </SelectTrigger>
          <SelectContent position="popper" align="start" className="w-[20rem]">
            <SelectItem value="all">全部任务</SelectItem>
            <SelectItem value={UNASSIGNED_TASK}>未关联 / 任务已删除</SelectItem>
            {(stats?.tasks ?? []).map((t) => {
              const id = String(t.id);
              const label = t.name || t.description || `任务 #${id}（已删除）`;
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
          <SelectTrigger size="sm" className="w-32 shrink-0">
            <SelectValue placeholder="复测状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部复测状态</SelectItem>
            <SelectItem value="never">未复测</SelectItem>
            <SelectItem value="retested">已复测（任一）</SelectItem>
            <SelectItem value="active">复测中</SelectItem>
            <SelectItem value="fixed">已修复</SelectItem>
            <SelectItem value="reproduced">仍可复现</SelectItem>
            <SelectItem value="inconclusive">无法确认</SelectItem>
          </SelectContent>
        </Select>
        {hasFilters ? (
          <Button size="sm" variant="ghost" onClick={clearFilters}>
            清除筛选
          </Button>
        ) : null}
      </div>

      <TabsContent value="workbench">
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
            <Card className="min-w-0 gap-0 py-0">
              <CardHeader className="flex-row items-center justify-between gap-2 border-b py-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={allPageSelected}
                    onCheckedChange={togglePage}
                    aria-label="全选本页"
                    disabled={findings.length === 0}
                  />
                  <span className="text-xs text-muted-foreground">
                    本页 {findings.length}
                    {loaded ? ` · 共 ${data?.total ?? 0}` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void selectNeverRetested()}
                    disabled={selectingAll || batchBusy}
                    title="切到「未复测」筛选并勾选前 50 条（批量单次上限）"
                  >
                    {selectingAll ? <Loader2Icon className="mr-1 size-3.5 animate-spin" /> : null}
                    未复测优先
                  </Button>
                  <SelectAllToolbarButton
                    onSelectAllMatching={selectAllMatching}
                    onClearSelection={() => setSelected(new Set())}
                    selectedCount={selected.size}
                    selectingAllMatching={selectingAll}
                  />
                </div>
              </CardHeader>
              <CardContent className="max-h-[30rem] overflow-y-auto p-1">
                {!loaded ? <Skeleton className="m-2 h-24" /> : null}
                {findings.map((f) => (
                  <FindingRow
                    key={f.id}
                    finding={f}
                    checked={selected.has(f.id)}
                    focused={focused?.id === f.id}
                    retestStatus={active.get(f.finding_id || f.id)}
                    onToggle={() => toggle(f.id)}
                    onFocus={() => setFocusedId(f.id)}
                  />
                ))}
                {loaded && findings.length === 0 ? (
                  <Empty className="py-10">
                    <EmptyHeader>
                      <EmptyTitle>{hasFilters ? "当前筛选暂无漏洞" : "暂无漏洞"}</EmptyTitle>
                      <EmptyDescription>{hasFilters ? "请调整任务、公司或风险等级。" : "任务确认漏洞后即可复测。"}</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : null}
              </CardContent>
              {loaded && (data?.total ?? 0) > PAGE_SIZE ? (
                <CardFooter className="justify-between gap-2 border-t py-2">
                  <Button size="icon-sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="上一页">
                    <ChevronLeftIcon />
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {page} / {Math.ceil((data?.total ?? 0) / PAGE_SIZE)}
                  </span>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    disabled={page * PAGE_SIZE >= (data?.total ?? 0)}
                    onClick={() => setPage(page + 1)}
                    aria-label="下一页"
                  >
                    <ChevronRightIcon />
                  </Button>
                </CardFooter>
              ) : null}

              {/* 批量操作条：有勾选才出现，避免空占位 */}
              {selected.size > 0 ? (
                <div className="bg-muted/60 sticky bottom-0 flex items-center justify-between gap-2 border-t px-3 py-2">
                  <span className="text-xs">
                    已选 <span className="font-semibold tabular-nums">{selected.size}</span> 条
                    {selected.size > 500 ? (
                      <span className="ml-1 text-amber-600 dark:text-amber-400">· 单批次最多 500 个漏洞</span>
                    ) : null}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={batchBusy}>
                      清空
                    </Button>
                    <Button size="sm" onClick={() => void runBatch()} disabled={batchBusy}>
                      {batchBusy ? <Loader2Icon className="mr-1 size-3.5 animate-spin" /> : null}
                      批量发起复测
                    </Button>
                  </div>
                </div>
              ) : null}
            </Card>

            {focused ? (
              <div className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="min-w-0 flex-1 break-words font-medium">{findingLabel(focused)}</h2>
                  <div className="flex shrink-0 items-center gap-1">
                    {focused.task_id ? (
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/function/tasks/detail?id=${focused.task_id}`}>
                          <TargetIcon /> {focused.task_description || `任务 #${focused.task_id}`}
                        </Link>
                      </Button>
                    ) : null}
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`/function/findings/detail?id=${focused.finding_id || focused.id}`}>
                        漏洞详情 <ArrowUpRightIcon data-icon="inline-end" />
                      </Link>
                    </Button>
                  </div>
                </div>
                <FindingRetestPanel
                  key={focused.id}
                  findingId={focused.finding_id || focused.id}
                  findingName={findingLabel(focused)}
                  onCompleted={() => {
                    refresh();
                  }}
                />
              </div>
            ) : (
              <Card>
                <CardContent className="py-16 text-center text-sm text-muted-foreground">
                  从左侧选择一条漏洞，即可发起复测并查看历史记录。
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>

      <TabsContent value="overview">
        <OverviewTab filter={filter} />
      </TabsContent>
    </Tabs>
  );
}
