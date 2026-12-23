"use client";

import * as React from "react";

import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Loader2Icon,
  TargetIcon,
} from "lucide-react";

import { GlowPanel } from "@/components/biz-viz";
import { FindingRetestPanel } from "@/components/finding-retest-panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { statusMeta } from "@/lib/status";
import type { FindingQuery, FindingRetestOverview, RetestFindingRow, RetestOutcome } from "@/lib/types";
import { cn } from "@/lib/utils";

const NEEDS_RETEST: RetestOutcome[] = ["never", "reproduced", "inconclusive", "failed"];

const OUTCOME_LABEL: Record<RetestOutcome, { label: string; className: string }> = {
  reproduced: { label: "复测后仍存在", className: "text-rose-600 dark:text-rose-400 border-rose-500/25 bg-rose-500/10" },
  inconclusive: { label: "无法确认", className: "text-amber-700 dark:text-amber-400 border-amber-500/25 bg-amber-500/10" },
  never: { label: "未复测", className: "text-muted-foreground border-border bg-muted/50" },
  pending: { label: "排队中", className: "text-blue-600 dark:text-blue-400 border-blue-500/25 bg-blue-500/10" },
  running: { label: "复测中", className: "text-blue-600 dark:text-blue-400 border-blue-500/25 bg-blue-500/10" },
  fixed: { label: "已修复", className: "text-emerald-700 dark:text-emerald-400 border-emerald-500/25 bg-emerald-500/10" },
  failed: { label: "复测失败", className: "text-muted-foreground border-slate-500/25 bg-slate-500/10" },
};

function rowLabel(row: RetestFindingRow) {
  return row.name?.trim() || row.vulnclass?.trim() || "未命名漏洞";
}

function rowProject(row: RetestFindingRow) {
  return row.task_name?.trim() || (row.task_id ? "未命名项目" : "未关联项目");
}

function outcomePillClass(outcome: RetestOutcome) {
  return OUTCOME_LABEL[outcome]?.className ?? OUTCOME_LABEL.failed.className;
}

function OutcomePill({ outcome }: { outcome: RetestOutcome }) {
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0 text-[10px] font-medium", outcomePillClass(outcome))}>
      {OUTCOME_LABEL[outcome]?.label ?? outcome}
    </span>
  );
}

/**
 * 复测执行：以项目为主体的修复验证工作台。
 * 生命周期：未复测 / 无法确认 -> 下发复测 -> 仍可复现 = 继续修复后再次复测 -> 已修复。
 */
export function RetestWorkbench({ filter }: { filter: Omit<FindingQuery, "page" | "pageSize"> }) {
  const [data, setData] = React.useState<FindingRetestOverview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [selected, setSelected] = React.useState<Set<number>>(() => new Set());
  const [focusedId, setFocusedId] = React.useState<number | null>(null);
  const [openTask, setOpenTask] = React.useState<number | null>(null);
  // null = 用户尚未选择项目 / 已收起全部项目。首次加载不自动展开任何项目。
  const openTaskRef = React.useRef<number | null>(null);
  const [batchBusy, setBatchBusy] = React.useState(false);
  const [refreshVersion, setRefreshVersion] = React.useState(0);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [paneHeight, setPaneHeight] = React.useState<number | null>(null);
  const hasData = data !== null;
  const refresh = React.useCallback(() => setRefreshVersion((v) => v + 1), []);
  const filterKey = JSON.stringify(filter);

  // 桌面端：把工作台约束在 #main-content 的剩余视口高度内，左右列各自滚动，
  // 避免右侧复测证据撑高整页时把左侧项目队列一起带着滚。
  React.useEffect(() => {
    const root = rootRef.current;
    const main = document.getElementById("main-content");
    if (!root || !main) return;
    const measure = () => {
      if (window.innerWidth < 1024) {
        setPaneHeight(null);
        return;
      }
      const mainRect = main.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      const padBottom = parseFloat(getComputedStyle(main).paddingBottom) || 0;
      const visibleBottom = Math.min(mainRect.bottom, window.innerHeight);
      setPaneHeight(Math.max(360, Math.floor(visibleBottom - rootRect.top - padBottom)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [hasData]);

  React.useEffect(() => {
    setSelected(new Set());
    setFocusedId(null);
    setOpenTask(null);
    openTaskRef.current = null;
  }, [filterKey]);

  React.useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load(showSkeleton: boolean) {
      if (showSkeleton) setLoading(true);
      try {
        const d = await api.findingRetestOverview(filter);
        if (disposed) return;
        setData(d);
        setError("");
        const prevOpen = openTaskRef.current;
        const nextOpen = prevOpen != null && d.by_task.some((t) => t.task_id === prevOpen) ? prevOpen : null;
        openTaskRef.current = nextOpen;
        setOpenTask(nextOpen);
        setFocusedId((cur) =>
          cur != null && d.findings.some((f) => f.finding_id === cur) ? cur : null,
        );
        setSelected((prev) => new Set([...prev].filter((id) => d.findings.some((f) => f.finding_id === id))));
      } catch (e) {
        if (!disposed) setError((e as Error).message || "加载复测队列失败");
      } finally {
        if (!disposed) {
          setLoading(false);
          timer = setTimeout(() => void load(false), 5000);
        }
      }
    }
    void load(true);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, refreshVersion]);

  if (error && !data) return <Card className="border-destructive/40"><CardContent className="py-3 text-sm text-destructive">{error}</CardContent></Card>;
  if (!data) {
    return (
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  const findings = data.findings ?? [];
  const projects = data.by_task ?? [];
  const selectedRows = findings.filter((row) => selected.has(row.finding_id));
  const focused = findings.find((row) => row.finding_id === focusedId) ?? null;
  const openProject = openTask == null ? null : (projects.find((project) => project.task_id === openTask) ?? null);

  const toggleSelected = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectMatching = (taskId: number | null, kind: "never" | "reproduced" | "inconclusive" | "needs" | "failed") => {
    const scoped = taskId == null ? findings : findings.filter((row) => row.task_id === taskId);
    const picked = scoped.filter((row) => {
      if (kind === "needs") return NEEDS_RETEST.includes(row.outcome);
      if (kind === "failed") return row.outcome === "failed";
      return row.outcome === kind;
    });
    if (picked.length === 0) {
      toast.info("当前范围内没有符合条件的漏洞");
      return;
    }
    setSelected(new Set(picked.map((row) => row.finding_id)));
    const labels = { never: "未复测", reproduced: "复测后仍存在", inconclusive: "无法确认", needs: "全部需复测", failed: "复测失败/中断" };
    toast.success(`已勾选 ${picked.length} 个「${labels[kind]}」漏洞`);
  };

  const focusProject = (taskId: number) => {
    if (openTaskRef.current === taskId) {
      openTaskRef.current = null;
      setOpenTask(null);
      return;
    }
    openTaskRef.current = taskId;
    setOpenTask(taskId);
    const first = findings.find((row) => row.task_id === taskId);
    if (first) setFocusedId(first.finding_id);
  };

  const selectProjectStatus = (taskId: number, kind: "never" | "reproduced" | "inconclusive" | "needs" | "failed") => {
    if (openTaskRef.current !== taskId) {
      openTaskRef.current = taskId;
      setOpenTask(taskId);
      const first = findings.find((row) => row.task_id === taskId);
      if (first) setFocusedId(first.finding_id);
    }
    selectMatching(taskId, kind);
  };

  const runBatch = async () => {
    if (selectedRows.length === 0) return;
    setBatchBusy(true);
    try {
      const res = await api.startFindingRetestsBatch(selectedRows.map((row) => row.finding_id), "");
      const parts = [`已下发 ${res.created.length} 个复测`];
      if (res.skipped.length) parts.push(`${res.skipped.length} 个已在复测中（幂等跳过）`);
      if (res.failed.length) parts.push(`${res.failed.length} 个失败`);
      (res.failed.length ? toast.warning : toast.success)(parts.join("，"));
      setSelected(new Set());
      refresh();
    } catch (e) {
      toast.error((e as Error).message || "批量发起失败");
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="flex min-h-0 flex-col gap-4 lg:overflow-hidden"
      style={paneHeight != null ? { height: paneHeight } : undefined}
    >
      {openProject ? (
        <Card className="gap-0 py-0">
          <CardContent className="flex flex-wrap items-center gap-2 py-3">
            <div className="mr-1">
              <div className="text-sm font-medium">快速勾选需复测漏洞 · {openProject.task_name?.trim() || (openProject.task_id ? "未命名项目" : "未关联项目")}</div>
              <div className="text-[11px] text-muted-foreground">仅勾选当前项目；不设批量上限，全部进入后台待执行队列。</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => selectMatching(openProject.task_id, "never")}>
              勾选未复测
            </Button>
            <Button size="sm" variant="outline" onClick={() => selectMatching(openProject.task_id, "reproduced")}>
              勾选复测后仍存在
            </Button>
            <Button size="sm" variant="outline" onClick={() => selectMatching(openProject.task_id, "inconclusive")}>
              勾选无法确认
            </Button>
            {openProject.failed > 0 ? (
              <Button size="sm" variant="outline" onClick={() => selectMatching(openProject.task_id, "failed")}>
                勾选失败/中断
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => selectMatching(openProject.task_id, "needs")}>
              勾选全部需复测
            </Button>
            {selected.size > 0 ? (
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>清空已选</Button>
            ) : null}
            <Button size="sm" className="ml-auto" onClick={() => void runBatch()} disabled={batchBusy || selected.size === 0}>
              {batchBusy ? <Loader2Icon className="mr-1 size-3.5 animate-spin" /> : null}
              批量发起复测{selected.size > 0 ? `（${selected.size}）` : ""}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(24rem,34rem)_minmax(0,1fr)]">
        <Card className="min-w-0 gap-0 py-0 lg:h-full lg:min-h-0 lg:flex lg:flex-col">
          <CardHeader className="flex shrink-0 flex-row items-center justify-between gap-2 border-b py-2.5">
            <div>
              <div className="text-sm font-medium">项目复测队列</div>
              <div className="text-[11px] text-muted-foreground">点击项目展开后启用快捷勾选；也可直接点项目上的状态徽标勾选对应漏洞，跨项目选择会累计。</div>
            </div>
          </CardHeader>
          <CardContent data-retest-pane="queue" className="max-h-[38rem] overflow-y-auto p-1.5 lg:max-h-none lg:min-h-0 lg:flex-1">
            {projects.map((project) => {
              const rows = findings.filter((row) => row.task_id === project.task_id);
              const open = openTask === project.task_id;
              const name = project.task_name?.trim() || (project.task_id ? "未命名项目" : "未关联项目");
              return (
                <div key={String(project.task_id)} className={cn("mb-1 overflow-hidden rounded-md border", open ? "border-border bg-muted/15" : "border-transparent")}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-2 px-2 py-2 text-left transition-colors hover:bg-muted/40"
                    onClick={() => focusProject(project.task_id)}
                    aria-expanded={open}
                  >
                    {open ? <ChevronDownIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium" title={name}>{name}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">共 {rows.length}</span>
                      </span>
                    </span>
                  </button>
                  <div className="-mt-1 flex flex-wrap items-center gap-1 px-2 pb-2 pl-7 text-[10px]">
                    {project.reproduced > 0 ? (
                      <button type="button" title="勾选本项目复测后仍存在的漏洞" className="rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-600 transition-shadow hover:ring-1 hover:ring-rose-500/30 dark:text-rose-400" onClick={() => selectProjectStatus(project.task_id, "reproduced")}>
                        仍存在 {project.reproduced}
                      </button>
                    ) : null}
                    {project.inconclusive > 0 ? (
                      <button type="button" title="勾选本项目无法确认的漏洞" className="rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 transition-shadow hover:ring-1 hover:ring-amber-500/30 dark:text-amber-400" onClick={() => selectProjectStatus(project.task_id, "inconclusive")}>
                        无法确认 {project.inconclusive}
                      </button>
                    ) : null}
                    {project.never > 0 ? (
                      <button type="button" title="勾选本项目未复测的漏洞" className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground transition-shadow hover:ring-1 hover:ring-border" onClick={() => selectProjectStatus(project.task_id, "never")}>
                        未复测 {project.never}
                      </button>
                    ) : null}
                    {project.active > 0 ? <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-blue-600 dark:text-blue-400">进行中 {project.active}</span> : null}
                    {project.failed > 0 ? (
                      <button type="button" title="勾选本项目复测失败/中断的漏洞" className="rounded bg-slate-500/10 px-1.5 py-0.5 text-muted-foreground transition-shadow hover:ring-1 hover:ring-border" onClick={() => selectProjectStatus(project.task_id, "failed")}>
                        失败 {project.failed}
                      </button>
                    ) : null}
                    {project.fixed > 0 ? <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-400">已修复 {project.fixed}</span> : null}
                    {rows.length === 0 ? <span className="text-muted-foreground">暂无漏洞</span> : null}
                  </div>
                  {open ? (
                    <>
                      <div className="border-t border-border/60 p-1">
                        {rows.map((row) => {
                          const selectedRow = selected.has(row.finding_id);
                          const focusedRow = focusedId === row.finding_id;
                          const selectable = row.outcome !== "pending" && row.outcome !== "running";
                          const sev = statusMeta("severity", row.severity).label;
                          return (
                            <div key={String(row.finding_id)} className={cn("group flex items-start gap-2 rounded-md px-1.5 py-2 transition-colors", focusedRow ? "bg-accent/70" : "hover:bg-muted/35")}>
                              <Checkbox
                                checked={selectedRow}
                                disabled={!selectable}
                                onCheckedChange={() => toggleSelected(row.finding_id)}
                                aria-label={`选择漏洞：${rowLabel(row)}`}
                                className="mt-0.5"
                              />
                              <button type="button" onClick={() => setFocusedId(row.finding_id)} className="flex min-w-0 flex-1 items-start gap-2 text-left">
                                <span className="min-w-0 flex-1">
                                  <span className="line-clamp-2 text-[13px] leading-snug [overflow-wrap:anywhere]">{rowLabel(row)}</span>
                                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                    <span className="text-[10px] text-muted-foreground">{sev}</span>
                                    <OutcomePill outcome={row.outcome} />
                                    <span className="text-[10px] text-muted-foreground">{row.latest_at || "尚无复测"}</span>
                                    {row.retest_count > 0 ? <span className="text-[10px] text-muted-foreground">· {row.retest_count} 次</span> : null}
                                  </span>
                                </span>
                              </button>
                            </div>
                          );
                        })}
                        {rows.length === 0 ? <div className="py-6 text-center text-xs text-muted-foreground">该项目暂无漏洞</div> : null}
                      </div>
                    </>
                  ) : null}
                </div>
              );
            })}
            {projects.length === 0 ? <div className="py-10 text-center text-xs text-muted-foreground">当前筛选下暂无项目</div> : null}
          </CardContent>
          <CardFooter className="sticky bottom-0 z-10 flex shrink-0 flex-wrap gap-2 border-t bg-background/95 px-3 py-2.5 backdrop-blur lg:static">
            <span className="text-xs">
              已选 <span className="font-semibold tabular-nums">{selected.size}</span> 个
              {selected.size > 0 ? <span className="ml-1 text-muted-foreground">· 全部下发，无批量上限</span> : null}
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              {selected.size > 0 ? <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={batchBusy}>清空</Button> : null}
              <Button size="sm" onClick={() => void runBatch()} disabled={batchBusy || selected.size === 0}>
                {batchBusy ? <Loader2Icon className="mr-1 size-3.5 animate-spin" /> : null}
                批量发起复测{selected.size > 0 ? `（${selected.size}）` : ""}
              </Button>
            </div>
          </CardFooter>
        </Card>

        {focused ? (
          <div data-retest-pane="detail" className="min-w-0 space-y-3 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-1">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="break-words font-medium">{rowLabel(focused)}</h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground">{rowProject(focused)}</span>
                  <StatusBadge domain="severity" value={focused.severity} />
                  <StatusBadge domain="finding" value={focused.finding_status} dot />
                  <OutcomePill outcome={focused.outcome} />
                  {focused.retest_count > 0 ? <span className="text-[11px] text-muted-foreground">已复测 {focused.retest_count} 次 · {focused.latest_at}</span> : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {focused.task_id ? (
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/function/tasks/detail?id=${focused.task_id}`}>
                      <TargetIcon /> {rowProject(focused)}
                    </Link>
                  </Button>
                ) : null}
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/function/findings/detail?id=${focused.finding_id}`}>
                    漏洞详情 <ArrowUpRightIcon data-icon="inline-end" />
                  </Link>
                </Button>
              </div>
            </div>
            {focused.summary || focused.error ? (
              <GlowPanel tone={focused.outcome === "reproduced" ? "rose" : focused.outcome === "fixed" ? "emerald" : "amber"}>
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">最新复测摘要 / 依据</div>
                <div className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed">{focused.summary || focused.error}</div>
              </GlowPanel>
            ) : null}
            <FindingRetestPanel
              key={focused.finding_id}
              findingId={String(focused.finding_id)}
              findingName={rowLabel(focused)}
              onCompleted={refresh}
            />
          </div>
        ) : (
          <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">从左侧项目队列选择一条漏洞，即可查看最新复测状态并再次发起复测。</CardContent></Card>
        )}
      </div>
    </div>
  );
}
