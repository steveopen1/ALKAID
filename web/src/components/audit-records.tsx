/**
 * audit-records.tsx：审计日志列表——登录/平台操作留痕，支持分类/动作/结果筛选与分页。
 * 主要函数/类型：
 *   - AuditRecords：审计日志表格组件（筛选、分页、结果徽标）
 *   - fmtTime：时间戳格式化
 *   - resultBadge：结果（success/fail）对应的徽标样式
 */
"use client";

import * as React from "react";

import { Skeleton } from "@/components/ui/skeleton";
import {
  FilterXIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";

import { FilteredEmptyState } from "@/components/filtered-empty-state";
import { SavedViews, useTableDensity } from "@/components/table-views";
import { InlineCopy } from "@/components/copy-button";
import { ResizableTh, useTableColumns, type TableColumn } from "@/components/table-columns";
import { TablePagination } from "@/components/table-pagination";
import { MiniTrend, RankBars, type VizTone } from "@/components/biz-viz";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { usePersistedNumber } from "@/lib/use-persisted-number";
import type { AuditLog } from "@/lib/types";


// 已知动作的中文名。图表下钻可能带出不在固定下拉里的动作，统一用这里兜底展示。
const ACTION_LABELS: Record<string, string> = {
  login: "登录",
  login_failed: "登录失败",
  login_locked: "锁定",
  init: "初始化密码",
  change_password: "修改密码",
};
const BASE_ACTIONS = Object.keys(ACTION_LABELS);

// 审计表列定义：宽度是默认值，用户拖拽后按表名持久化。
const AUDIT_COLUMNS: TableColumn[] = [
  { key: "time", label: "时间", width: 170, min: 140 },
  { key: "category", label: "分类", width: 110, min: 80 },
  { key: "action", label: "动作", width: 150, min: 100 },
  { key: "result", label: "结果", width: 90, min: 70 },
  { key: "ip", label: "来源 IP", width: 150, min: 110 },
  { key: "message", label: "说明", width: 420, min: 200 },
];

function fmtTime(value: string) {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function resultBadge(result: string) {
  if (result === "fail") {
    return (
      <Badge variant="destructive" className="text-[10px]">
        失败
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="text-[10px]">
      成功
    </Badge>
  );
}

export function AuditRecords() {
  const [logs, setLogs] = React.useState<AuditLog[]>([]);
  // 可视化聚合：按动作 / 按天。与列表同筛选口径（后端一起返回）。
  const [viz, setViz] = React.useState<{
    byAction: { action: string; count: number; failed: number }[];
    daily: { day: string; count: number }[];
    prevDaily: { day: string; count: number }[];
  }>({ byAction: [], daily: [], prevDaily: [] });
  // 动作下拉的选项：固定基础动作 + 图表里出现过的动作（累积，不因筛选而丢选项）。
  const [actionCatalog, setActionCatalog] = React.useState<string[]>(BASE_ACTIONS);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [size, setSize] = usePersistedNumber("alkaid_audit_page_size", 50, [25, 50, 100, 200]);
  const [loading, setLoading] = React.useState(false);
  // 后端不可用时日志列表会变空 —— 不给错误提示的话，用户会以为「本来就没有
  // 审计日志」，而不是「读取失败」。这会把故障伪装成空数据。
  const [error, setError] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [action, setAction] = React.useState("all");
  const [result, setResult] = React.useState("all");
  const [q, setQ] = React.useState("");
  const [qApplied, setQApplied] = React.useState("");
  const [reloadTick, setReloadTick] = React.useState(0);
  const [dense, toggleDense, rowClass] = useTableDensity();
  const cols = useTableColumns("alkaid_audit_columns", AUDIT_COLUMNS);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [displayOpen, setDisplayOpen] = React.useState(false);

  React.useEffect(() => {
    const t = setTimeout(() => setQApplied(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .auditLogs({ category, action, result, q: qApplied, page, limit: size })
      .then((r) => {
        if (!alive) return;
        setLogs(r.logs ?? []);
        setViz({ byAction: r.by_action ?? [], daily: r.daily ?? [], prevDaily: r.prev_daily ?? [] });
        // 图表里出现但固定下拉里没有的动作，补进选项；否则点图例下钻后
        // Select 找不到匹配项会显示空白，用户不知道当前筛了什么。
        setActionCatalog((prev) => {
          const seen = new Set(prev);
          const next = [...prev];
          for (const a of r.by_action ?? []) {
            if (a.action && !seen.has(a.action)) {
              seen.add(a.action);
              next.push(a.action);
            }
          }
          return next.length === prev.length ? prev : next;
        });
        setTotal(r.total ?? 0);
        setError("");
      })
      .catch((e) => {
        if (!alive) return;
        setLogs([]);
        setTotal(0);
        setError((e as Error)?.message ?? "未知错误");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [category, action, result, qApplied, page, size, reloadTick]);

  // 筛选条件变化后回到第一页，否则可能停在一个已不存在的页码上（看到空列表）。
  React.useEffect(() => {
    setPage(1);
  }, [category, action, result, qApplied]);

  // 生效中的筛选条件：分类 / 动作 / 结果任一非「全部」，或搜索框有内容。
  const hasFilters = category !== "all" || action !== "all" || result !== "all" || qApplied.trim() !== "";
  const clearFilters = React.useCallback(() => {
    setCategory("all");
    setAction("all");
    setResult("all");
    setQ("");
    setQApplied("");
  }, []);
  const panelFilterCount =
    Number(category !== "all") + Number(action !== "all") + Number(result !== "all");
  const clearPanelFilters = () => {
    setCategory("all");
    setAction("all");
    setResult("all");
  };

  // 空单元格：加载中 / 出错 / 无匹配，三种状态互斥。出错时不能显示
  // 「没有匹配的记录」——那会把故障说成空数据，用户以为本来就没日志。
  let emptyCell: React.ReactNode;
  if (loading) {
    // 骨架行而不是「加载中…」文字：表格里文字态加载是一整块空格 + 一行灰字，
    // 骨架能保持列结构，加载完不跳。
    emptyCell = (
      <div className="flex flex-col gap-2 p-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            {[14, 22, 30, 18, 12].map((w, c) => (
              <Skeleton key={c} className="h-3.5" style={{ width: `${w}%` }} />
            ))}
          </div>
        ))}
      </div>
    );
  } else if (error) {
    emptyCell = <div className="py-10 text-center text-muted-foreground text-sm">日志读取失败，请刷新重试。</div>;
  } else {
    emptyCell = (
      <FilteredEmptyState
        title="没有匹配的审计记录"
        description="当前筛选条件下没有审计记录，可以清除筛选条件后重新浏览。"
        total={total}
        hasFilters={hasFilters}
        onClearFilters={clearFilters}
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 max-w-md flex-1">
              <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索消息或 IP"
                aria-label="搜索审计日志"
                className="h-8 pl-8"
              />
            </div>

            <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  aria-label={panelFilterCount > 0 ? `高级筛选，已启用 ${panelFilterCount} 项` : "高级筛选"}
                >
                  <SlidersHorizontalIcon className="size-3.5" />
                  高级筛选
                  {panelFilterCount > 0 ? (
                    <span className="text-muted-foreground text-[10px] tabular-nums">{panelFilterCount}</span>
                  ) : null}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[22rem] p-0">
                <PopoverHeader className="border-b px-3 py-2">
                  <PopoverTitle className="text-sm">高级筛选</PopoverTitle>
                  <PopoverDescription className="text-[11px]">修改后自动生效，关闭不会清空条件。</PopoverDescription>
                </PopoverHeader>
                <div className="grid grid-cols-2 gap-3 px-3 py-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-[11px]">分类</span>
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue placeholder="分类" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">全部分类</SelectItem>
                        <SelectItem value="auth">登录认证</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-[11px]">结果</span>
                    <Select value={result} onValueChange={setResult}>
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue placeholder="结果" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">全部结果</SelectItem>
                        <SelectItem value="success">成功</SelectItem>
                        <SelectItem value="fail">失败</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-2 flex flex-col gap-1.5">
                    <span className="text-muted-foreground text-[11px]">动作</span>
                    <Select value={action} onValueChange={setAction}>
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue placeholder="动作" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">全部动作</SelectItem>
                        {actionCatalog.map((a) => (
                          <SelectItem key={a} value={a}>
                            {ACTION_LABELS[a] ?? a}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex items-center justify-between border-t px-2 py-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={panelFilterCount === 0}
                    onClick={clearPanelFilters}
                  >
                    <FilterXIcon className="size-3.5" />
                    清除筛选
                  </Button>
                  <Button size="sm" className="h-7" onClick={() => setFiltersOpen(false)}>
                    完成
                  </Button>
                </div>
              </PopoverContent>
            </Popover>

            <Button
              variant="outline"
              size="sm"
              className="h-8"
              onClick={() => setReloadTick((n) => n + 1)}
              disabled={loading}
            >
              {loading ? <Loader2Icon className="size-3.5 animate-spin" /> : <RefreshCwIcon className="size-3.5" />}
              刷新
            </Button>
            {/* 常用筛选存成视图：安全团队每天看的是同一组条件，不必每次重配。 */}
            <SavedViews
              storageKey="alkaid_audit_views"
              current={{ category, action, result, q: qApplied }}
              onApply={(v) => {
                setCategory(v.category || "all");
                setAction(v.action || "all");
                setResult(v.result || "all");
                setQ(v.q ?? "");
                setQApplied(v.q ?? "");
              }}
            />

            <Popover open={displayOpen} onOpenChange={setDisplayOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-8">
                  <Settings2Icon className="size-3.5" />
                  显示
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-64 p-0">
                <div className="flex items-center justify-between border-b px-3 py-2">
                  <span className="text-sm font-medium">显示设置</span>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[11px]"
                    onClick={() => {
                      cols.reset();
                      if (dense) toggleDense();
                    }}
                  >
                    恢复默认
                  </button>
                </div>
                <div className="flex flex-col gap-3 px-3 py-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <Checkbox checked={dense} onCheckedChange={() => toggleDense()} />
                    紧凑行距
                  </label>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-muted-foreground text-xs">显示列</span>
                      <span className="text-muted-foreground text-[11px] tabular-nums">
                        {cols.visible.length}/{AUDIT_COLUMNS.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                      {AUDIT_COLUMNS.map((c) => (
                        <label
                          key={c.key}
                          className="hover:bg-muted/50 flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1 text-xs"
                        >
                          <Checkbox
                            checked={!cols.hidden.has(c.key)}
                            onCheckedChange={() => cols.toggle(c.key)}
                          />
                          {c.label}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex justify-end border-t px-3 py-2">
                  <Button size="sm" className="h-7" onClick={() => setDisplayOpen(false)}>
                    完成
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          {panelFilterCount > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground text-xs">筛选</span>
              {category !== "all" ? (
                <Badge variant="secondary" className="gap-1 font-normal">
                  分类：{category === "auth" ? "登录认证" : category}
                  <button type="button" aria-label="移除分类筛选" title="移除分类筛选" onClick={() => setCategory("all")}>
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              ) : null}
              {action !== "all" ? (
                <Badge variant="secondary" className="gap-1 font-normal">
                  动作：{ACTION_LABELS[action] ?? action}
                  <button type="button" aria-label="移除动作筛选" title="移除动作筛选" onClick={() => setAction("all")}>
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              ) : null}
              {result !== "all" ? (
                <Badge variant="secondary" className="gap-1 font-normal">
                  结果：{result === "success" ? "成功" : "失败"}
                  <button type="button" aria-label="移除结果筛选" title="移除结果筛选" onClick={() => setResult("all")}>
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              ) : null}
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={clearFilters}>
                清除全部筛选
              </Button>
            </div>
          ) : null}

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>审计日志加载失败：{error}。请点击刷新重试。</AlertDescription>
            </Alert>
          ) : null}

          {/* 审计画像：动作类型分布 + 审计量趋势。
              列表回答「谁在什么时候做了什么」，这两块回答「主要是哪类操作」
              和「审计量有没有异常波动」（比如某天登录暴增 = 可能在爆破）。 */}
          {(viz.byAction.length > 0 || viz.daily.length > 0) && (
            <div className="grid gap-3 lg:grid-cols-2">
              <Card className="py-3">
                <CardContent className="px-4">
                  <RankBars
                    rows={viz.byAction.map((a) => ({
                      label: a.action,
                      value: a.count,
                      tone: a.failed > 0 ? ("red" as VizTone) : ("blue" as VizTone),
                    }))}
                    title="操作类型 Top 8"
                    limit={8}
                    valueSuffix=" 次"
                    // 下钻：点某个动作 → 列表只剩该动作，且下拉同步选中。
                    onSelect={(label) => {
                      setAction(label);
                      setPage(1);
                    }}
                  />
                </CardContent>
              </Card>
              <Card className="py-3">
                <CardContent className="px-4">
                  <MiniTrend
                    points={viz.daily.map((d) => ({ label: d.day, value: d.count }))}
                    compare={viz.prevDaily.length > 0 ? viz.prevDaily.map((d) => ({ label: d.day, value: d.count })) : undefined}
                    compareLabel="上期"
                    title="近 14 天审计量"
                    tone="violet"
                    height={44}
                    valueSuffix=" 条"
                  />
                </CardContent>
              </Card>
            </div>
          )}

          <div className="rounded-md border">
            <Table style={{ tableLayout: "fixed", minWidth: cols.totalWidth }}>
              <TableHeader>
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
                {logs.map((l) => (
                  <TableRow key={l.id} className={rowClass}>
                    {!cols.hidden.has("time") && (
                      <TableCell className="text-muted-foreground overflow-hidden text-xs tabular-nums">
                        {fmtTime(l.created_at)}
                      </TableCell>
                    )}
                    {!cols.hidden.has("category") && (
                      <TableCell className="overflow-hidden text-xs">{l.category || "—"}</TableCell>
                    )}
                    {!cols.hidden.has("action") && (
                      <TableCell className="overflow-hidden font-mono text-xs">{l.action || "—"}</TableCell>
                    )}
                    {!cols.hidden.has("result") && <TableCell>{resultBadge(l.result)}</TableCell>}
                    {!cols.hidden.has("ip") && (
                      <TableCell className="text-muted-foreground overflow-hidden font-mono text-xs">
                        <span className="group flex items-center gap-1">
                          <span className="truncate">{l.ip || "—"}</span>
                          <InlineCopy text={l.ip} label="复制来源 IP" />
                        </span>
                      </TableCell>
                    )}
                    {!cols.hidden.has("message") && (
                      <TableCell className="overflow-hidden text-xs">
                        <span className="block truncate" title={l.message}>
                          {l.message || "—"}
                        </span>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {logs.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={cols.visible.length} className="p-0">
                      {emptyCell}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>

          <TablePagination
            page={page}
            pageSize={size}
            total={total}
            onPageChange={setPage}
            onPageSizeChange={(next) => {
              setSize(next);
              setPage(1);
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
