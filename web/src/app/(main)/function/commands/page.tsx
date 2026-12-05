/**
 * page.tsx：命令执行记录页，分页展示工具调用命令，支持任务/关键字筛选与各工具调用次数统计。
 * 主要函数/类型：
 *   - CommandsPage：页面主体，拉取 api.commands 列表与 api.commandStats 统计
 *   - toolInput / truncate：提取裸命令与单行截断的展示辅助
 */
"use client";

import * as React from "react";

import { BarChart3Icon, Loader2Icon, SearchIcon, TerminalIcon } from "lucide-react";

import { FilteredEmptyState } from "@/components/filtered-empty-state";
import { PageHeader } from "@/components/page-header";
import { RankBars, type VizTone } from "@/components/biz-viz";
import { RefreshingBar } from "@/components/loading-indicator";
import { TablePagination } from "@/components/table-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { InlineCopy } from "@/components/copy-button";
import { ColumnPicker, ResizableTh, useTableColumns, type TableColumn } from "@/components/table-columns";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { usePersistedNumber } from "@/lib/use-persisted-number";
import type { CommandRecord, ToolStat } from "@/lib/types";
import { cn, fmtTime } from "@/lib/utils";

// toolInput renders a tool's raw input for display. Bash's {"command":"..."} is
// unwrapped to the bare command; other tools show their pretty-printed JSON args.
function toolInput(raw: string): string {
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj.command === "string") return obj.command;
    return JSON.stringify(obj, null, 2);
  } catch {
    /* not JSON */
  }
  return raw;
}

// truncate clips a string to maxLen characters.
function truncate(s: string, maxLen: number): string {
  const first = s.split("\n")[0]; // single-line preview
  if (first.length <= maxLen) return first;
  return first.slice(0, maxLen) + "…";
}

const PAGE_SIZES = [25, 50, 100];
const CMD_MAX_LEN = 80;

// 工具执行表列定义：输入列给足宽度（命令行是这一页的核心信息）。
const CMD_COLUMNS: TableColumn[] = [
  { key: "time", label: "时间", width: 130, min: 110 },
  { key: "task", label: "任务", width: 70, min: 56 },
  { key: "worker", label: "工作节点", width: 110, min: 80 },
  { key: "tool", label: "工具", width: 120, min: 80 },
  { key: "input", label: "输入", width: 420, min: 160 },
  { key: "status", label: "状态", width: 80, min: 60 },
];

export default function CommandsPage() {
  const [page, setPage] = React.useState(0);
  const [size, setSize] = usePersistedNumber("alkaid_cmd_page_size", 50, PAGE_SIZES);
  const [query, setQuery] = React.useState("");
  const [queryQ, setQueryQ] = React.useState("");
  const [taskFilter, setTaskFilter] = React.useState("");
  const cols = useTableColumns("alkaid_command_columns", CMD_COLUMNS);

  const [commands, setCommands] = React.useState<CommandRecord[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  // loaded：是否已成功加载过一次。用来区分「首次加载」（显示 Spinner）和
  // 「后台刷新」（保留旧内容 + 顶部进度线）。没有它，切筛选条件时列表会
  // 一直替换成 Spinner，用户以为筛选没生效。
  const [loaded, setLoaded] = React.useState(false);

  // 各工具调用次数。弹窗打开时才拉取（多一次聚合查询，不必每次翻页都付）。
  const [statsOpen, setStatsOpen] = React.useState(false);
  const [stats, setStats] = React.useState<ToolStat[]>([]);
  const [statsLoading, setStatsLoading] = React.useState(false);

  // Selected execution is rendered in a right-side detail sheet.
  const [selected, setSelected] = React.useState<CommandRecord | null>(null);

  // Debounce search input.
  React.useEffect(() => {
    const t = setTimeout(() => setQueryQ(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  // Reset page on filter change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every filter change intentionally resets pagination.
  React.useEffect(() => {
    setPage(0);
  }, [queryQ, taskFilter, size]);

  // 生效中的筛选条件：关键字搜索 / 任务 ID。每页条数是分页设置，不算筛选。
  const hasFilters = queryQ.trim() !== "" || taskFilter.trim() !== "";
  const clearFilters = React.useCallback(() => {
    setQuery("");
    setQueryQ("");
    setTaskFilter("");
  }, []);

  // Load data.
  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .commands({ task: taskFilter || undefined, q: queryQ || undefined, page, size })
      .then((r) => {
        if (!alive) return;
        setCommands(r.commands ?? []);
        setTotal(r.total ?? 0);
        setLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setCommands([]);
        setTotal(0);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [page, size, queryQ, taskFilter]);

  // 统计跟随筛选条件走，和表格描述的是同一批记录（但不分页）。
  React.useEffect(() => {
    // 统计常驻加载：它现在是页面顶部的固定可视化，不再是按需弹窗。
    let alive = true;
    setStatsLoading(true);
    api
      .commandStats({ task: taskFilter || undefined, q: queryQ || undefined })
      .then((r) => alive && setStats(r.stats ?? []))
      .catch(() => alive && setStats([]))
      .finally(() => alive && setStatsLoading(false));
    return () => {
      alive = false;
    };
  }, [queryQ, taskFilter]);

  const statsTotal = stats.reduce((n, s) => n + s.total, 0);
  const statsErrors = stats.reduce((n, s) => n + s.errors, 0);
  const statsMax = stats.reduce((n, s) => Math.max(n, s.total), 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageHeader
        icon={<TerminalIcon />}
        title={
          <span className="flex items-center gap-2">
            工具执行
            <Badge variant="secondary">{total}</Badge>
          </span>
        }
        description="Agent 实际执行的工具调用记录，以及各工具的健康度。"
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-sm flex-1">
          <SearchIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="搜索工具 / 参数..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 pl-8"
          />
        </div>
        <Input
          placeholder="任务 ID"
          className="h-8 w-28"
          value={taskFilter}
          onChange={(e) => setTaskFilter(e.target.value.replace(/\D/g, ""))}
        />
        <Button variant="outline" size="sm" className="h-8" onClick={() => setStatsOpen(true)}>
          <BarChart3Icon className="size-4" />
          统计
        </Button>
        <ColumnPicker columns={CMD_COLUMNS} hidden={cols.hidden} onToggle={cols.toggle} onReset={cols.reset} />
      </div>

      {/* 工具执行画像：调用量 Top + 错误率。
          数据来自已有 commandStats（按工具聚合，与列表同筛选口径）。
          表格回答「每次调了什么」，这两块回答「主要在用什么工具、哪些不稳定」
          —— 后者是判断工具链是否健康、是否需要换实现的直接依据。 */}
      {stats.length > 0 && (
        <div className="grid shrink-0 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card className="py-3">
            <CardContent className="px-4">
              <RankBars
                rows={stats.map((st) => ({
                  label: st.tool,
                  value: st.total,
                  // 错误率 > 10% 的工具标红：这类是「不稳定」而不是「用得少」。
                  tone: (st.errors / Math.max(1, st.total) > 0.1 ? "red" : "blue") as VizTone,
                }))}
                title="调用量 Top 8"
                limit={8}
                valueSuffix=" 次"
                // 下钻：点工具 → 列表按该工具过滤（搜索框同步），从「谁最多」直接到「具体哪几次」。
                onSelect={(label) => {
                  setQuery(label);
                  setPage(0);
                }}
              />
            </CardContent>
          </Card>
          <Card className="py-3">
            <CardContent className="px-4">
              <RankBars
                rows={stats
                  .filter((st) => st.errors > 0)
                  .map((st) => ({
                    label: st.tool,
                    value: Math.round((st.errors / Math.max(1, st.total)) * 100),
                    tone: "red" as VizTone,
                  }))}
                title="错误率 Top 6（%）"
                limit={6}
                valueSuffix="%"
                onSelect={(label) => {
                  setQuery(label);
                  setPage(0);
                }}
              />
              <p className="text-muted-foreground mt-2 text-[10px]">
                总计 {statsTotal} 次调用，其中 {statsErrors} 次出错
                （{statsTotal > 0 ? Math.round((statsErrors / statsTotal) * 100) : 0}%）
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* History table */}
      <div className="flex h-[calc(100vh-17rem)] min-h-0 flex-col">
        <Card className="relative flex min-h-0 flex-1 flex-col overflow-hidden py-0">
          {/* 后台刷新指示：保留旧内容 + 顶部进度线，不闪成 Spinner。 */}
          <RefreshingBar active={loading && loaded} />
          <div className="min-h-0 flex-1 overflow-auto">
            <Table style={{ tableLayout: "fixed", minWidth: cols.totalWidth }}>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  {cols.visible.map((c) => (
                    <ResizableTh
                      key={c.key}
                      column={c}
                      width={cols.widths[c.key]}
                      onResizeStart={cols.startResize(c.key)}
                    >
                      {c.label}
                    </ResizableTh>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !loaded ? (
                  <TableRow>
                    <TableCell colSpan={cols.visible.length} className="py-12 text-center">
                      <Loader2Icon className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                    </TableCell>
                  </TableRow>
                ) : commands.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={cols.visible.length} className="p-0">
                      <FilteredEmptyState
                        title="没有匹配的工具执行记录"
                        description="当前筛选条件下没有工具执行记录，可以清除筛选条件后重新浏览。"
                        total={total}
                        hasFilters={hasFilters}
                        onClearFilters={clearFilters}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  commands.map((cmd) => (
                    <TableRow
                      key={cmd.id}
                      className={cn("cursor-pointer", selected?.id === cmd.id && "bg-accent hover:bg-accent")}
                      onClick={() => setSelected(cmd)}
                    >
                      {!cols.hidden.has("time") && (
                        <TableCell className="text-muted-foreground overflow-hidden text-xs tabular-nums">
                          {fmtTime(cmd.created_at)}
                        </TableCell>
                      )}
                      {!cols.hidden.has("task") && (
                        <TableCell className="text-muted-foreground overflow-hidden font-mono text-xs">
                          #{cmd.exploration_id}
                        </TableCell>
                      )}
                      {!cols.hidden.has("worker") && (
                        <TableCell className="overflow-hidden">
                          <Badge variant="outline" className="max-w-full truncate font-mono text-xs">
                            {cmd.worker || "-"}
                          </Badge>
                        </TableCell>
                      )}
                      {!cols.hidden.has("tool") && (
                        <TableCell className="overflow-hidden">
                          <Badge variant="secondary" className="max-w-full truncate font-mono text-xs">
                            {cmd.tool || "-"}
                          </Badge>
                        </TableCell>
                      )}
                      {!cols.hidden.has("input") && (
                        <TableCell className="overflow-hidden">
                          <span className="group flex min-w-0 items-center gap-1">
                            <code className="truncate font-mono text-xs">
                              {truncate(toolInput(cmd.command), CMD_MAX_LEN)}
                            </code>
                            <InlineCopy text={toolInput(cmd.command)} label="复制工具输入" />
                          </span>
                        </TableCell>
                      )}
                      {!cols.hidden.has("status") && (
                        <TableCell>
                          {cmd.is_error ? (
                            <Badge variant="destructive" className="text-xs">
                              失败
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs text-emerald-600">
                              成功
                            </Badge>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          {/* 列表分页：后端 /commands 用 0-based page，这里用 pageBase={0} 对齐。 */}
          <TablePagination
            page={page}
            pageSize={size}
            total={total}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setSize(nextSize);
              setPage(0);
            }}
            pageSizeOptions={PAGE_SIZES}
            pageBase={0}
          />
        </Card>
      </div>

      {/* 工具调用统计：与表格同一批记录（同筛选、不分页） */}
      <Dialog open={statsOpen} onOpenChange={setStatsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>工具调用统计</DialogTitle>
            <DialogDescription>
              {taskFilter || queryQ ? "当前筛选条件下的全部记录" : "全部工具执行记录"}
              {stats.length > 0 && (
                <>
                  {" · "}
                  <span className="tabular-nums">{stats.length}</span> 个工具 ·{" "}
                  <span className="tabular-nums">{statsTotal}</span> 次调用
                  {statsErrors > 0 && (
                    <>
                      {" · 失败 "}
                      <span className="tabular-nums text-red-600 dark:text-red-400">{statsErrors}</span>
                    </>
                  )}
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {statsLoading && stats.length === 0 ? (
            <div className="py-10 text-center">
              <Loader2Icon className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : stats.length === 0 ? (
            <FilteredEmptyState
              title="没有匹配的工具统计数据"
              description="当前筛选条件下没有工具调用统计，可以清除筛选条件后重新浏览。"
              hasFilters={hasFilters}
              onClearFilters={clearFilters}
            />
          ) : (
            <div className="-mr-2 max-h-[55vh] space-y-1 overflow-auto pr-2">
              {stats.map((s) => (
                <div key={s.tool} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-md p-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-xs font-medium">{s.tool}</span>
                      {s.errors > 0 && (
                        <span className="text-xs tabular-nums text-red-600 dark:text-red-400">失败 {s.errors}</span>
                      )}
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${statsMax > 0 ? (s.total / statsMax) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold tabular-nums">{s.total}</div>
                    <div className="text-xs tabular-nums text-muted-foreground">
                      {statsTotal > 0 ? ((s.total / statsTotal) * 100).toFixed(1) : "0.0"}%
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent className="w-full! max-w-none! gap-0 p-0 sm:w-[46rem]! sm:max-w-[46rem]!">
          {selected && (
            <>
              <SheetHeader className="border-b px-5 py-4">
                <SheetTitle className="pr-8">工具执行详情</SheetTitle>
                <SheetDescription>{fmtTime(selected.created_at)}</SheetDescription>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <Badge variant="outline" className="text-xs font-mono">
                    #{selected.exploration_id}
                  </Badge>
                  <Badge variant="outline" className="text-xs font-mono">
                    {selected.worker || "-"}
                  </Badge>
                  <Badge variant="secondary" className="text-xs font-mono">
                    {selected.tool || "-"}
                  </Badge>
                  {selected.is_error ? (
                    <Badge variant="destructive" className="text-xs">
                      失败
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="text-xs text-emerald-600">
                      成功
                    </Badge>
                  )}
                </div>
              </SheetHeader>
              <div className="grid min-h-0 flex-1 grid-rows-2 divide-y">
                <div className="flex min-h-0 min-w-0 flex-col">
                  <div className="border-b px-5 py-2 text-xs font-medium text-muted-foreground">输入 Input</div>
                  <div className="min-h-0 flex-1 overflow-auto">
                    <pre className="p-5 font-mono text-xs break-all whitespace-pre-wrap">
                      {toolInput(selected.command)}
                    </pre>
                  </div>
                </div>
                <div className="flex min-h-0 min-w-0 flex-col">
                  <div className="border-b px-5 py-2 text-xs font-medium text-muted-foreground">输出 Output</div>
                  <div className="min-h-0 flex-1 overflow-auto">
                    <pre
                      className={cn(
                        "p-5 font-mono text-xs break-all whitespace-pre-wrap",
                        selected.is_error && "text-red-600 dark:text-red-400",
                      )}
                    >
                      {selected.output || "（空）"}
                    </pre>
                  </div>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
