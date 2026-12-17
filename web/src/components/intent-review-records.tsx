/**
 * intent-review-records.tsx：意图审批审计记录（全局 / 任务内两种形态）。
 * 主要函数/类型：
 *   - IntentReviewRecords：列表 + 可视化聚合（结论分布 / 时间趋势 / 任务排行）
 *   - DecisionBadge / RiskBadge / StateBadge：结论、风险、意图当前状态徽标
 *
 * 数据来自 GET /api/intent-reviews（服务端一次返回 items + stats，与列表同口径）。
 * taskId 传了就按任务过滤（任务页「意图审批记录」子 tab），不传则是安全审计的全局视图。
 */
"use client";

import * as React from "react";

import { ChevronDownIcon, Loader2Icon, RefreshCwIcon, SearchIcon } from "lucide-react";

import { DistributionBar, MiniTrend, RankBars, VizStat, VizStatBand, type VizTone } from "@/components/biz-viz";
import { FilteredEmptyState } from "@/components/filtered-empty-state";
import { TablePagination } from "@/components/table-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import type { IntentReview, IntentReviewStats, IntentReviewTaskOption } from "@/lib/types";

const DECISION_LABEL: Record<string, string> = {
  approve: "通过",
  reject: "驳回",
  undecided: "未决",
  advice: "预审建议",
};

const DECISION_TONE: Record<string, VizTone> = {
  approve: "emerald",
  reject: "red",
  undecided: "amber",
  advice: "blue",
};

const DECISION_CLASS: Record<string, string> = {
  approve: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  reject: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  undecided: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  advice: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
};

// 意图「现在」的状态（join exploration_nodes）。用于回答「这条意图后来跑完了没有」。
const STATE_LABEL: Record<string, string> = {
  proposed: "待审",
  open: "待执行",
  running: "执行中",
  active: "执行中",
  done: "已完成",
  confirmed: "已确认",
  blocked: "受阻",
  exhausted: "已收敛",
  superseded: "已取代",
  deleted: "已删除",
  rejected: "已驳回",
  origin: "起点",
  met: "已达成",
};

const SOURCE_LABEL: Record<string, string> = { auto: "审核 agent", manual: "人工" };

function fmtTime(value?: string) {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function DecisionBadge({ decision }: { decision: string }) {
  return (
    <Badge variant="outline" className={`text-[10px] ${DECISION_CLASS[decision] ?? ""}`}>
      {DECISION_LABEL[decision] ?? decision}
    </Badge>
  );
}

function RiskBadge({ risk }: { risk: string }) {
  if (!risk) return <span className="text-muted-foreground text-[10px]">—</span>;
  const cls =
    risk === "high"
      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
      : risk === "medium"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        : "border-slate-500/30 bg-slate-500/10 text-slate-600 dark:text-slate-300";
  const label = risk === "high" ? "高" : risk === "medium" ? "中" : "低";
  return <Badge variant="outline" className={`text-[10px] ${cls}`}>{label}</Badge>;
}

function StateBadge({ state }: { state: string }) {
  if (!state) return <span className="text-muted-foreground text-[10px]">—</span>;
  return (
    <Badge variant="secondary" className="text-[10px]">
      {STATE_LABEL[state] ?? state}
    </Badge>
  );
}

const PAGE_SIZE_OPTIONS = [20, 50, 100, 200];

export function IntentReviewRecords({ taskId }: { taskId?: string }) {
  const [items, setItems] = React.useState<IntentReview[]>([]);
  const [total, setTotal] = React.useState(0);
  const [stats, setStats] = React.useState<IntentReviewStats | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [decision, setDecision] = React.useState("all");
  const [source, setSource] = React.useState("all");
  const [searchInput, setSearchInput] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(50);
  const [expanded, setExpanded] = React.useState<number | null>(null);
  // 按任务筛选（仅全局视图启用；任务页子 tab 本来就被 taskId 钉死了）。
  const [taskFilter, setTaskFilter] = React.useState<number | undefined>(undefined);
  const [taskOptions, setTaskOptions] = React.useState<IntentReviewTaskOption[]>([]);

  // 搜索输入防抖：按住键不放不该每敲一下打一个请求。
  React.useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // 首次进入时从 URL 恢复 ?task=28，刷新/分享链接都还能回到同一份筛选结果。
  React.useEffect(() => {
    if (taskId) return;
    const raw = new URLSearchParams(window.location.search).get("task");
    if (raw && /^\d+$/.test(raw) && Number(raw) > 0) setTaskFilter(Number(raw));
  }, [taskId]);

  const queryTaskId = taskId ? Number(taskId) : taskFilter;

  const load = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api.intentReviews({
        task_id: queryTaskId,
        decision: decision === "all" ? undefined : decision,
        source: source === "all" ? undefined : source,
        q: search || undefined,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      setItems(r.items ?? []);
      setTotal(r.total ?? 0);
      setStats(r.stats ?? null);
      // task_options 是后端不带筛选算出来的，切换筛选不会丢选项。
      setTaskOptions(r.task_options ?? []);
    } catch (e) {
      setError((e as Error).message || "加载失败");
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [queryTaskId, decision, source, search, page, pageSize]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // 下拉首项是「全部任务」；URL 里带了一个没有记录的任务时，临时补一项免得选中态看不见。
  const taskChoices = React.useMemo<IntentReviewTaskOption[]>(() => {
    const list = [...taskOptions];
    if (taskFilter && !list.some((item) => item.task_id === taskFilter)) {
      list.unshift({ task_id: taskFilter, task_name: `#${taskFilter}`, count: 0 });
    }
    return [{ task_id: 0, task_name: "全部任务", count: 0 }, ...list];
  }, [taskOptions, taskFilter]);
  const selectedTask = taskChoices.find((item) => (item.task_id || undefined) === taskFilter) ?? taskChoices[0];

  const hasFilters = decision !== "all" || source !== "all" || search !== "" || taskFilter !== undefined;
  const clearFilters = () => {
    setDecision("all");
    setSource("all");
    setSearchInput("");
    setSearch("");
    selectTask(undefined);
  };

  // 选中任务：写回 URL（?task=28）+ 重置分页。分享或刷新都能复现同一视图。
  function selectTask(id: number | undefined) {
    if (taskId) return;
    setTaskFilter(id);
    setPage(1);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("task", String(id));
    else url.searchParams.delete("task");
    window.history.replaceState(null, "", url.toString());
  }

  const summary = stats?.summary;
  const decisionSegments = (stats?.by_decision ?? []).map((s) => ({
    label: DECISION_LABEL[s.key] ?? s.key,
    value: s.count,
    tone: DECISION_TONE[s.key] ?? ("slate" as VizTone),
  }));
  const taskRows = (stats?.by_task ?? []).map((t) => ({
    label: t.task_name || `#${t.task_id}`,
    value: t.count,
    tone: "blue" as VizTone,
  }));
  const daily = stats?.daily ?? [];
  const prevDaily = stats?.prev_daily ?? [];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <VizStatBand>
        <VizStat label="审批记录" value={summary?.total ?? total} hint="含预审建议与未决" tone="slate" />
        <VizStat label="通过" value={summary?.approved ?? 0} tone="emerald" hint="已放行进入执行" />
        <VizStat label="驳回" value={summary?.rejected ?? 0} tone="red" hint="退回 planner 修订" />
        <VizStat label="未决 / 建议" value={`${summary?.undecided ?? 0} / ${summary?.advice ?? 0}`} tone="amber" hint="等人工处置 / 仅预审" />
        <VizStat
          label="通过率"
          value={summary ? `${summary.approval_rate.toFixed(0)}%` : "—"}
          tone="blue"
          hint="分母=通过+驳回"
        />
      </VizStatBand>

      <div className="grid gap-3 lg:grid-cols-3">
        <Card>
          <CardContent className="pt-3">
            {decisionSegments.length > 0 ? (
              <DistributionBar title="审批结论分布" segments={decisionSegments} />
            ) : (
              <div className="text-muted-foreground py-8 text-center text-xs">暂无结论数据</div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-3">
            {daily.length > 0 ? (
              <MiniTrend
                title="近 14 天审批量"
                points={daily.map((d) => ({ label: d.day, value: d.count }))}
                compare={prevDaily.map((d) => ({ label: d.day, value: d.count }))}
                compareLabel="上期"
                tone="blue"
              />
            ) : (
              <div className="text-muted-foreground py-8 text-center text-xs">暂无趋势数据</div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-3">
            {taskRows.length > 0 ? (
              <RankBars title="按任务（记录数 Top 10）" rows={taskRows} limit={10} />
            ) : (
              <div className="text-muted-foreground py-8 text-center text-xs">暂无任务数据</div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!taskId ? (
          <Select
            value={taskFilter ? String(taskFilter) : "all"}
            onValueChange={(value) => selectTask(value === "all" ? undefined : Number(value))}
          >
            <SelectTrigger className="h-8 w-64 text-xs">
              <SelectValue placeholder="全部任务" />
            </SelectTrigger>
            <SelectContent position="popper" align="start" className="w-[20rem]">
              <SelectItem value="all">全部任务</SelectItem>
              {taskChoices
                .filter((item) => item.task_id > 0)
                .map((item) => (
                  <SelectItem key={item.task_id} value={String(item.task_id)}>
                    <span className="flex w-full items-center gap-1.5">
                      <span className="shrink-0 font-mono text-muted-foreground">#{item.task_id}</span>
                      <span className="min-w-0 truncate" title={item.task_name}>
                        {item.task_name}
                      </span>
                      <span className="shrink-0 text-muted-foreground tabular-nums">· {item.count} 条</span>
                    </span>
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        ) : null}
        <div className="relative">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索备注 / 意图正文 / 任务名"
            className="h-8 w-64 pl-7 text-xs"
          />
        </div>
        <Select value={decision} onValueChange={(v) => { setDecision(v); setPage(1); }}>
          <SelectTrigger className="h-8 w-32 text-xs">
            <SelectValue placeholder="结论" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部结论</SelectItem>
            <SelectItem value="approve">通过</SelectItem>
            <SelectItem value="reject">驳回</SelectItem>
            <SelectItem value="undecided">未决</SelectItem>
            <SelectItem value="advice">预审建议</SelectItem>
          </SelectContent>
        </Select>
        <Select value={source} onValueChange={(v) => { setSource(v); setPage(1); }}>
          <SelectTrigger className="h-8 w-32 text-xs">
            <SelectValue placeholder="来源" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部来源</SelectItem>
            <SelectItem value="auto">审核 agent</SelectItem>
            <SelectItem value="manual">人工</SelectItem>
          </SelectContent>
        </Select>
        {hasFilters && (
          <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={clearFilters}>
            清除筛选
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {loading && <Loader2Icon className="text-muted-foreground size-3.5 animate-spin" />}
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => void load()} disabled={loading}>
            <RefreshCwIcon className="mr-1 size-3.5" />
            刷新
          </Button>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/5 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              <TableHead className="w-[150px] text-[11px]">时间</TableHead>
              {!taskId && <TableHead className="w-[150px] text-[11px]">任务</TableHead>}
              <TableHead className="w-[90px] text-[11px]">意图</TableHead>
              <TableHead className="w-[90px] text-[11px]">结论</TableHead>
              <TableHead className="w-[90px] text-[11px]">来源</TableHead>
              <TableHead className="w-[60px] text-[11px]">风险</TableHead>
              <TableHead className="text-[11px]">备注（下发给 agent 的内容）</TableHead>
              <TableHead className="w-[90px] text-[11px]">意图现状</TableHead>
              <TableHead className="w-[40px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && items.length === 0 ? (
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={taskId ? 8 : 9}>
                    <Skeleton className="h-4 w-full" />
                  </TableCell>
                </TableRow>
              ))
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={taskId ? 8 : 9}>
                  <FilteredEmptyState
                    title="没有意图审批记录"
                    description={
                      hasFilters
                        ? "当前筛选条件下没有记录，试试放宽筛选。"
                        : "任务开启意图审批（review_enabled）后，审核 agent 每轮研判与人工处置都会记录在这里。"
                    }
                    total={total}
                    hasFilters={hasFilters}
                    onClearFilters={clearFilters}
                  />
                </TableCell>
              </TableRow>
            ) : (
              items.map((r) => {
                const open = expanded === r.id;
                return (
                  <React.Fragment key={r.id}>
                    <TableRow className="align-top">
                      <TableCell className="text-[11px] tabular-nums text-muted-foreground">{fmtTime(r.created_at)}</TableCell>
                      {!taskId && (
                        <TableCell className="text-[11px]">
                          <span className="line-clamp-2">{r.task_name || `#${r.task_id}`}</span>
                        </TableCell>
                      )}
                      <TableCell className="text-[11px] tabular-nums">#{r.intent_id}</TableCell>
                      <TableCell><DecisionBadge decision={r.decision} /></TableCell>
                      <TableCell className="text-[11px]">{SOURCE_LABEL[r.source] ?? r.source}</TableCell>
                      <TableCell><RiskBadge risk={r.risk} /></TableCell>
                      <TableCell className="text-[11px]">
                        <div className={open ? "" : "line-clamp-2"}>{r.note || <span className="text-muted-foreground">（无备注）</span>}</div>
                      </TableCell>
                      <TableCell><StateBadge state={r.current_state || r.intent_state} /></TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          onClick={() => setExpanded(open ? null : r.id)}
                          title="展开意图正文与元信息"
                        >
                          <ChevronDownIcon className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
                        </Button>
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="bg-muted/30">
                        <TableCell colSpan={taskId ? 8 : 9} className="text-[11px]">
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div>
                              <div className="text-muted-foreground mb-1 text-[10px]">意图正文（决策时的快照）</div>
                              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border bg-background p-2 text-[11px]">
                                {r.intent_text || "（无正文快照）"}
                              </pre>
                            </div>
                            <div className="space-y-1">
                              <div><span className="text-muted-foreground">执行器：</span>{r.executor || "—"}</div>
                              <div><span className="text-muted-foreground">意图来源：</span>{r.origin || "—"}</div>
                              <div><span className="text-muted-foreground">决策时内容版本：</span>{r.content_version}</div>
                              <div><span className="text-muted-foreground">决策时状态：</span>{STATE_LABEL[r.intent_state] ?? (r.intent_state || "—")}</div>
                              <div><span className="text-muted-foreground">当前状态：</span>{STATE_LABEL[r.current_state] ?? (r.current_state || "—")}</div>
                              <div><span className="text-muted-foreground">操作者：</span>{r.reviewer || "—"}</div>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <TablePagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        pageSizeOptions={PAGE_SIZE_OPTIONS}
      />
    </div>
  );
}
