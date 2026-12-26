"use client";

import * as React from "react";

import { useRouter } from "next/navigation";

import {
  ArrowDownWideNarrowIcon,
  ArrowUpNarrowWideIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EraserIcon,
  FilterXIcon,
  Loader2Icon,
  RadioTowerIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { FilteredEmptyState } from "@/components/filtered-empty-state";
import { HttpCodeBlock } from "@/components/http-code-block";
import { LinkTrafficDialog } from "@/components/link-traffic-dialog";
import { RefreshingBar } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { requestFromTraffic } from "@/components/repeater/repeater-http";
import { seedFromEvidence } from "@/components/repeater/repeater-store";
import { SelectAllControl } from "@/components/select-all-control";
import { InlineCopy } from "@/components/copy-button";
import { ResizeHandle, ResizableTh, useTableColumns, type TableColumn } from "@/components/table-columns";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SortableHead } from "@/components/ui/sortable-head";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { usePersistedNumber } from "@/lib/use-persisted-number";
import { useStoredSortPreference } from "@/lib/sort-preference";
import type { TrafficDetail, TrafficExchange, TrafficHost, TrafficResp } from "@/lib/types";
import { cn } from "@/lib/utils";

function fmtTime(ts: string) {
  return new Date(ts).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function fmtBytes(n: number) {
  if (n <= 0) return "0 B";
  // GB matters for the reclaimed-space figure a full purge reports; a capture-heavy
  // instance can hand back several.
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  const v = n / 1024 ** i;
  return `${i === 0 ? v : v.toFixed(1)} ${units[i]}`;
}

function statusTone(status: number) {
  if (status >= 500) return "text-red-500";
  if (status >= 400) return "text-amber-500";
  if (status >= 300) return "text-blue-500";
  if (status >= 200) return "text-emerald-500";
  return "text-muted-foreground";
}

function MethodBadge({ method }: { method: string }) {
  return <Badge className="shrink-0 font-mono">{method}</Badge>;
}

// Body-filter hit excerpt: the server wraps the matched span in \x01…\x02.
// Rendering it as a <mark> shows WHERE the keyword hit without opening the
// exchange — otherwise a body search only says "this row matched", not where.
function SnippetText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: \x01/\x02 是服务端标记命中片段的分隔符，是协议约定不是笔误
  const re = /\x01([^\x02]*)\x02/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(
      <mark key={i++} className="rounded-sm bg-amber-300/60 px-0.5 text-foreground dark:bg-amber-500/40">
        {m[1]}
      </mark>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

// Older captures may predate Host persistence because net/http keeps Host
// outside Request.Header. Fill it for display while newly recorded traffic is
// fixed at the recorder layer as well.
function requestWithHost(raw: string, exchange: TrafficExchange): string {
  if (!raw.trim() || /^host\s*:/im.test(raw)) return raw;
  let host = exchange.host;
  try {
    host = new URL(exchange.url).host || host;
  } catch {
    // Relative or legacy URLs fall back to the indexed host.
  }
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const firstLineEnd = raw.indexOf(newline);
  if (firstLineEnd < 0) return `${raw}${newline}Host: ${host}`;
  return `${raw.slice(0, firstLineEnd + newline.length)}Host: ${host}${newline}${raw.slice(firstLineEnd + newline.length)}`;
}

// Fixed method set (server filters exact-match); avoids deriving options from a
// single page, which would only ever list the methods on that page.
const METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"];
const PAGE_SIZES = [25, 50, 100, 200];
type HostCountSortDirection = "asc" | "desc";

// Server-sortable columns. The list is sent to the backend verbatim as `sort`,
// which whitelists these same names, so keep them in sync with traffic.Page.
const SORT_FIELDS = ["ts", "status", "resp_len"] as const;
type SortField = (typeof SORT_FIELDS)[number];
const SORT_STORAGE_KEY = "traffic-sort";

// Status-class buckets for the filter dropdown; the value is sent as `status`,
// which the backend reads as either an exact code or an "Nxx" class band.
const STATUS_BUCKETS = ["2xx", "3xx", "4xx", "5xx"];

// 流量表列定义（勾选列固定 40px，不参与显隐/拖拽）。
const TRAFFIC_COLUMNS: TableColumn[] = [
  { key: "time", label: "时间", width: 150, min: 120 },
  { key: "host", label: "主机", width: 180, min: 100 },
  { key: "method", label: "方法", width: 90, min: 70 },
  { key: "url", label: "URL", width: 420, min: 180 },
  { key: "status", label: "状态码", width: 90, min: 70 },
  { key: "ctype", label: "内容类型", width: 150, min: 90 },
  { key: "size", label: "响应长度", width: 110, min: 90 },
];
const SELECT_COL_WIDTH = 40;

export function TrafficHistory({ taskId }: { taskId?: string }) {
  const taskScoped = Boolean(taskId);
  const cols = useTableColumns("alkaid_traffic_columns", TRAFFIC_COLUMNS);
  const [selectedFlows, setSelectedFlows] = React.useState<Map<string, TrafficExchange>>(() => new Map());
  const router = useRouter();
  const [importing, setImporting] = React.useState(false);
  const importLock = React.useRef(false);
  const [linking, setLinking] = React.useState(false);
  const [page, setPage] = React.useState(0);
  const [size, setSize] = usePersistedNumber("alkaid_traffic_page_size", 50, PAGE_SIZES);
  const [host, setHost] = React.useState(""); // raw host input
  const [hostQ, setHostQ] = React.useState(""); // debounced → server
  const [query, setQuery] = React.useState(""); // raw free-text input
  const [queryQ, setQueryQ] = React.useState(""); // debounced → server
  const [method, setMethod] = React.useState("all");

  // Advanced filters (issue #177): response-body content, path, status class and
  // response-size range. Text inputs are debounced like host/query; the status
  // select applies immediately.
  const [body, setBody] = React.useState("");
  const [bodyQ, setBodyQ] = React.useState("");
  const [path, setPath] = React.useState("");
  const [pathQ, setPathQ] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [respMin, setRespMin] = React.useState("");
  const [respMinQ, setRespMinQ] = React.useState("");
  const [respMax, setRespMax] = React.useState("");
  const [respMaxQ, setRespMaxQ] = React.useState("");
  const [sort, setSort] = useStoredSortPreference<SortField>(SORT_STORAGE_KEY, SORT_FIELDS, "ts", "desc");

  const [traffic, setTraffic] = React.useState<TrafficResp | null>(null);
  const [selected, setSelected] = React.useState<TrafficExchange | null>(null);
  const [detail, setDetail] = React.useState<TrafficDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);

  // 列表加载状态。首次加载与「切筛选条件后的后台刷新」要分开：首次用
  // 「加载中…」占位，之后表格保留旧数据 + 顶部进度线，避免内容闪烁。
  const [listLoading, setListLoading] = React.useState(false);
  const [listLoaded, setListLoaded] = React.useState(false);

  const [hosts, setHosts] = React.useState<TrafficHost[]>([]); // target picker
  const [selectedHosts, setSelectedHosts] = React.useState<string[]>([]); // checked in picker
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [displayOpen, setDisplayOpen] = React.useState(false);
  const [hostCountSortDirection, setHostCountSortDirection] = React.useState<HostCountSortDirection>("desc");

  const [deleteMode, setDeleteMode] = React.useState<"filter" | "selected" | "all" | null>(null); // null = dialog closed
  const [deleting, setDeleting] = React.useState(false);
  const [reloadTick, setReloadTick] = React.useState(0); // manual refetch trigger

  // Debounce both filters so we don't refetch on every keystroke.
  React.useEffect(() => {
    const t = setTimeout(() => setHostQ(host.trim()), 300);
    return () => clearTimeout(t);
  }, [host]);
  React.useEffect(() => {
    const t = setTimeout(() => setQueryQ(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);
  React.useEffect(() => {
    const t = setTimeout(() => setBodyQ(body.trim()), 300);
    return () => clearTimeout(t);
  }, [body]);
  React.useEffect(() => {
    const t = setTimeout(() => setPathQ(path.trim()), 300);
    return () => clearTimeout(t);
  }, [path]);
  React.useEffect(() => {
    const t = setTimeout(() => setRespMinQ(respMin.trim()), 300);
    return () => clearTimeout(t);
  }, [respMin]);
  React.useEffect(() => {
    const t = setTimeout(() => setRespMaxQ(respMax.trim()), 300);
    return () => clearTimeout(t);
  }, [respMax]);

  const resetAdvancedFilters = () => {
    setBody("");
    setBodyQ("");
    setPath("");
    setPathQ("");
    setStatusFilter("all");
    setRespMin("");
    setRespMinQ("");
    setRespMax("");
    setRespMaxQ("");
    setMethod("all");
  };

  // 空状态里的「清除筛选」要把主机/关键字/方法一并复位 —— 只清高级筛选
  // （resetAdvancedFilters）不够，用户往往是被主机或关键字筛空的。
  const hasAnyFilter =
    Boolean(hostQ || queryQ || bodyQ || pathQ || respMinQ || respMaxQ) || method !== "all" || statusFilter !== "all";
  const resetAllFilters = () => {
    resetAdvancedFilters();
    setHost("");
    setHostQ("");
    setQuery("");
    setQueryQ("");
  };

  // 筛选按钮收起后，用一行可逐项移除的条件回显「现在到底筛了什么」。
  // 只有启用时才出现，默认不占位置。
  const filterChips: { key: string; label: string; value: string; onRemove: () => void }[] = [];
  if (method !== "all") {
    filterChips.push({ key: "method", label: "方法", value: method, onRemove: () => setMethod("all") });
  }
  if (statusFilter !== "all") {
    filterChips.push({
      key: "status",
      label: "状态",
      value: statusFilter,
      onRemove: () => setStatusFilter("all"),
    });
  }
  if (bodyQ) {
    filterChips.push({
      key: "body",
      label: "正文",
      value: bodyQ,
      onRemove: () => {
        setBody("");
        setBodyQ("");
      },
    });
  }
  if (pathQ) {
    filterChips.push({
      key: "path",
      label: "路径",
      value: pathQ,
      onRemove: () => {
        setPath("");
        setPathQ("");
      },
    });
  }
  if (respMinQ || respMaxQ) {
    filterChips.push({
      key: "resp",
      label: "响应长度",
      value: respMinQ && respMaxQ ? `${respMinQ}–${respMaxQ} B` : respMinQ ? `≥ ${respMinQ} B` : `≤ ${respMaxQ} B`,
      onRemove: () => {
        setRespMin("");
        setRespMinQ("");
        setRespMax("");
        setRespMaxQ("");
      },
    });
  }
  const advancedFilterCount = filterChips.length;

  // Any filter/size/sort change resets to the first page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these values intentionally trigger a page reset.
  React.useEffect(() => {
    setPage(0);
  }, [hostQ, queryQ, method, size, bodyQ, pathQ, statusFilter, respMinQ, respMaxQ, sort, taskId]);

  // Load the current page. Auto-refresh only on page 0 (newest) so paging back
  // through history isn't yanked out from under the user.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadTick is an explicit manual-refetch trigger.
  React.useEffect(() => {
    let alive = true;
    // silent=true 用于后台轮询（每 5 秒一次，不该让进度线闪来闪去）；
    // 切筛选条件与翻页触发的刷新才亮进度线。
    const load = (silent = false) => {
      if (!silent) setListLoading(true);
      api
        .traffic(page, size, hostQ, method, queryQ, {
          taskId,
          body: bodyQ,
          path: pathQ,
          status: statusFilter,
          respMin: respMinQ,
          respMax: respMaxQ,
          sort: sort.field,
          order: sort.direction,
        })
        .then((r) => {
          if (alive) setTraffic(r);
        })
        .catch(() => {
          // Keep the last successful snapshot during transient refresh failures.
        })
        .finally(() => {
          if (!alive) return;
          setListLoaded(true);
          if (!silent) setListLoading(false);
        });
      if (!taskScoped) {
        api
          .trafficHosts()
          .then((r) => {
            if (alive) setHosts(r.hosts ?? []);
          })
          .catch(() => {
            // Keep the last successful host list during transient refresh failures.
          });
      } else if (alive) {
        setHosts([]);
      }
    };
    load();
    const t = setInterval(() => {
      if (page !== 0) return; // only auto-refresh the newest page
      load(true);
    }, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [
    page,
    size,
    hostQ,
    method,
    queryQ,
    bodyQ,
    pathQ,
    statusFilter,
    respMinQ,
    respMaxQ,
    sort,
    reloadTick,
    taskId,
    taskScoped,
  ]);

  // 「全选全部筛选结果」：流量列表是服务端分页，表头勾选框只覆盖当前页。
  // 这里拉一次当前筛选命中的全量元数据回填，才能对整个筛选结果做批量操作
  // （关联漏洞 / 送入重发 / 删除）。
  const [selectingAllMatching, setSelectingAllMatching] = React.useState(false);
  const selectAllMatching = React.useCallback(async () => {
    setSelectingAllMatching(true);
    try {
      const { ids } = await api.trafficIds({
        host: hostQ,
        method,
        q: queryQ,
        body: bodyQ,
        path: pathQ,
        status: statusFilter,
        respMin: respMinQ,
        respMax: respMaxQ,
        taskId,
      });
      setSelectedFlows(new Map(ids.map((e) => [e.id, e])));
      toast.success(`已选中全部 ${ids.length} 条流量`);
    } catch (error) {
      toast.error(`全选失败：${(error as Error).message}`);
    } finally {
      setSelectingAllMatching(false);
    }
  }, [bodyQ, hostQ, method, pathQ, queryQ, respMaxQ, respMinQ, statusFilter, taskId]);

  // Delete traffic for the current host filter (substring) or the checked
  // hosts (exact batch), then refetch.
  const allSelected = hosts.length > 0 && hosts.every((h) => selectedHosts.includes(h.host));
  const sortedHosts = React.useMemo(
    () =>
      [...hosts].sort((a, b) => {
        const countOrder = hostCountSortDirection === "asc" ? a.count - b.count : b.count - a.count;
        return countOrder || a.host.localeCompare(b.host);
      }),
    [hosts, hostCountSortDirection],
  );

  // "清空" for the unfiltered purge, "删除" for the host-scoped ones — the dialog's
  // title and its confirm button both follow from which is in play.
  const deleteVerb = deleteMode === "all" ? "清空" : "删除";
  const deleteTitle = deleteMode
    ? {
        all: "清空全部流量记录？",
        selected: `删除选中的 ${selectedHosts.length} 个目标的全部流量？`,
        filter: "删除该目标的全部流量？",
      }[deleteMode]
    : "";

  // `reclaimed` only comes back from the full purge; the host-scoped deletions
  // report the row count alone.
  const requestDelete = (mode: "filter" | "selected" | "all"): Promise<{ deleted: number; reclaimed?: number }> => {
    if (mode === "all") return api.trafficDeleteAll();
    if (mode === "selected") return api.trafficDeleteHosts(selectedHosts);
    return api.trafficDeleteHost(hostQ);
  };

  const confirmDelete = () => {
    if (!deleteMode) return;
    setDeleting(true);
    const mode = deleteMode;
    requestDelete(mode)
      .then((r) => {
        setDeleteMode(null);
        setSelected(null);
        setDetail(null);
        if (mode !== "filter") {
          setSelectedHosts([]);
          setPickerOpen(false);
        }
        // 每种模式都要给反馈：删除不可逆，用户点了却看不到任何提示就无从判断
        // 删没删掉、删了多少条。只有「清空全部」额外值得提释放空间。
        if (mode === "all") {
          // Reclaimed space is the whole point of compacting an emptied index, so say so.
          const reclaimed = r.reclaimed ?? 0;
          const freed = reclaimed > 0 ? `，释放 ${fmtBytes(reclaimed)} 存储` : "";
          toast.success(`已清空 ${r.deleted} 条流量${freed}`);
        } else {
          toast.success(`已删除 ${r.deleted} 条流量`);
        }
        setPage(0);
        setReloadTick((t) => t + 1);
      })
      .catch((e) => {
        // Keep the confirmation open so the user can retry a failed deletion.
        // 失败必须让用户看见：静默失败会让人以为已经删掉了。
        const verb = mode === "all" ? "清空" : "删除";
        toast.error(`${verb}失败：${(e as Error).message}`);
      })
      .finally(() => setDeleting(false));
  };

  // Lazy-load the raw request/response for the selected exchange.
  React.useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let alive = true;
    setDetailLoading(true);
    setDetail(null);
    api
      .trafficExchange(selected.id)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch(() => {
        if (alive) setDetail({ req: "（无法加载报文）", resp: "" });
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selected]);

  async function openRepeater(flows: TrafficExchange[]) {
    if (!flows.length || importLock.current) return;
    importLock.current = true;
    setImporting(true);
    let imported = 0;
    try {
      // Sequential loading limits pressure when a whole page is selected. A bad
      // capture does not discard drafts imported successfully before it.
      for (const flow of flows) {
        try {
          const raw = await api.trafficExchange(flow.id);
          seedFromEvidence(
            requestFromTraffic(raw.req, flow),
            { label: `流量 ${flow.id}` },
            { title: `${flow.method} ${flow.host}` },
          );
          imported += 1;
        } catch (error) {
          toast.error(`${flow.host}：${(error as Error).message}`);
        }
      }
      if (imported) {
        toast.success(`已送入 ${imported} 条请求，可编辑后发送`);
        setSelected(null);
        router.push("/function/repeater");
      }
    } finally {
      importLock.current = false;
      setImporting(false);
    }
  }

  // Toggle direction when re-clicking the active column, else sort the new column
  // newest/largest-first.
  const toggleSort = (field: SortField) =>
    setSort((prev) =>
      prev.field === field
        ? { field, direction: prev.direction === "asc" ? "desc" : "asc" }
        : { field, direction: "desc" },
    );

  const exchanges = React.useMemo(() => traffic?.exchanges ?? [], [traffic]);
  const total = traffic?.total ?? exchanges.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const rangeStart = total === 0 ? 0 : page * size + 1;
  const rangeEnd = page * size + exchanges.length;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-4">
      <PageHeader
        title="流量"
        description={
          <>
            {taskScoped ? "当前任务资产范围内的 HTTP 往来" : "全局录制代理 · 所有 HTTP 往来"}
            {taskScoped && traffic && !traffic.enabled ? (
              <span className="text-amber-600 ml-2 text-xs dark:text-amber-400">录像已关闭，历史记录仍可查看</span>
            ) : null}
          </>
        }
        actions={
          <div className="flex items-center gap-3 text-sm">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium",
                traffic?.enabled
                  ? "border-emerald-500/20 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  : "border-transparent bg-muted text-muted-foreground",
              )}
            >
              <RadioTowerIcon className="size-3.5" />
              {traffic?.enabled ? "录制中" : "已停用"}
            </span>
            {traffic?.proxy && <span className="font-mono text-xs text-muted-foreground">{traffic.proxy}</span>}
            <span className="text-xs text-muted-foreground">
              共 <span className="tabular-nums">{traffic?.count ?? 0}</span> 条
            </span>
            {!taskScoped && (
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground">
                    <EraserIcon className="size-3.5" />
                    数据清理
                    {selectedHosts.length > 0 ? (
                      <span className="ml-0.5 text-[10px] tabular-nums">{selectedHosts.length}</span>
                    ) : null}
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-[calc(100vw-2rem)] p-0 data-open:animate-none data-closed:animate-none sm:w-[22rem]"
                  align="end"
                  collisionPadding={16}
                >
                  <div className="border-b px-3 py-2">
                    <div className="text-sm font-medium">数据清理</div>
                    <div className="text-muted-foreground mt-0.5 text-[11px]">永久删除流量记录，不可撤销</div>
                  </div>

                  {hostQ ? (
                    <div className="border-b p-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 w-full justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={deleting}
                        title="删除 host 包含当前主机过滤值的全部流量"
                        onClick={() => {
                          setPickerOpen(false);
                          setDeleteMode("filter");
                        }}
                      >
                        <Trash2Icon className="size-3.5" />
                        删除 host 包含「{hostQ}」的流量
                      </Button>
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between px-3 py-2">
                    <span className="text-muted-foreground text-[11px]">按目标批量删除</span>
                    <div className="flex items-center gap-1">
                      {hosts.length > 0 && (
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => setHostCountSortDirection((current) => (current === "desc" ? "asc" : "desc"))}
                          aria-label={
                            hostCountSortDirection === "desc"
                              ? "数据包数量当前倒序，点击切换为正序"
                              : "数据包数量当前正序，点击切换为倒序"
                          }
                          title={`按数据包数量${hostCountSortDirection === "desc" ? "倒序" : "正序"}`}
                        >
                          {hostCountSortDirection === "desc" ? (
                            <ArrowDownWideNarrowIcon />
                          ) : (
                            <ArrowUpNarrowWideIcon />
                          )}
                        </Button>
                      )}
                      {hosts.length > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => setSelectedHosts(allSelected ? [] : hosts.map((h) => h.host))}
                        >
                          {allSelected ? "取消全选" : "全选"}
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-48 overflow-y-auto pb-1">
                    {hosts.length === 0 ? (
                      <div className="px-3 py-6 text-center text-xs text-muted-foreground">暂无流量记录</div>
                    ) : (
                      sortedHosts.map((h, index) => (
                        <label
                          key={h.host}
                          htmlFor={`traffic-host-${index}`}
                          className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-accent"
                        >
                          <Checkbox
                            id={`traffic-host-${index}`}
                            checked={selectedHosts.includes(h.host)}
                            onCheckedChange={() =>
                              setSelectedHosts((prev) =>
                                prev.includes(h.host) ? prev.filter((x) => x !== h.host) : [...prev, h.host],
                              )
                            }
                          />
                          <span className="truncate font-mono">{h.host}</span>
                          <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{h.count}</span>
                        </label>
                      ))
                    )}
                  </div>
                  <div className="border-t p-2">
                    <Button
                      variant="destructive"
                      size="sm"
                      className="w-full"
                      disabled={selectedHosts.length === 0}
                      onClick={() => {
                        setDeleteMode("selected");
                        setPickerOpen(false);
                      }}
                    >
                      删除选中（{selectedHosts.length}）
                    </Button>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t px-3 py-2">
                    <span className="text-muted-foreground text-[11px]">忽略当前筛选</span>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={!traffic?.count || deleting}
                      title={traffic?.count ? "删除全部流量并压实存储" : "当前没有流量记录"}
                      onClick={() => {
                        setPickerOpen(false);
                        setDeleteMode("all");
                      }}
                    >
                      <EraserIcon className="size-3.5" />
                      清空全部
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            )}
          </div>
        }
      />

      {/* Main toolbar: search + host + 高级筛选 + 显示. Advanced filters, display settings
          and destructive actions live behind these two popovers / the header cleanup menu. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 max-w-xl flex-1">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            placeholder="搜索 URL / 方法 / 类型 / 状态码…"
            aria-label="搜索流量"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 pl-8"
          />
        </div>
        <div className="relative w-44">
          <Input
            placeholder="主机包含…"
            aria-label="按主机过滤"
            title="只显示 host 包含这段文字的流量"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            className="h-8"
          />
        </div>

        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              aria-label={advancedFilterCount > 0 ? `高级筛选，已启用 ${advancedFilterCount} 项` : "高级筛选"}
            >
              <SlidersHorizontalIcon className="size-3.5" />
              高级筛选
              {advancedFilterCount > 0 ? (
                <span className="text-muted-foreground text-[10px] tabular-nums">{advancedFilterCount}</span>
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
                <span className="text-muted-foreground text-[11px]">请求方法</span>
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue placeholder="方法" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部方法</SelectItem>
                    {METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-muted-foreground text-[11px]">状态码</span>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue placeholder="状态码" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部状态码</SelectItem>
                    {STATUS_BUCKETS.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="col-span-2 flex flex-col gap-1.5">
                <span className="text-muted-foreground text-[11px]">请求路径</span>
                <Input
                  placeholder="/api/user/…"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  className="h-8"
                />
              </label>
              <label className="col-span-2 flex flex-col gap-1.5">
                <span className="text-muted-foreground text-[11px]">响应正文关键词</span>
                <Input
                  placeholder="至少 3 个字"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="h-8"
                />
              </label>
              <div className="col-span-2 flex flex-col gap-1.5">
                <span className="text-muted-foreground text-[11px]">响应长度（字节）</span>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    placeholder="最小"
                    aria-label="最小响应长度"
                    value={respMin}
                    onChange={(e) => setRespMin(e.target.value)}
                    className="h-8"
                  />
                  <span className="text-muted-foreground text-xs">–</span>
                  <Input
                    type="number"
                    min={0}
                    placeholder="最大"
                    aria-label="最大响应长度"
                    value={respMax}
                    onChange={(e) => setRespMax(e.target.value)}
                    className="h-8"
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between border-t px-2 py-2">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                disabled={advancedFilterCount === 0}
                onClick={resetAdvancedFilters}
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
                onClick={cols.reset}
              >
                <RotateCcwIcon className="size-3" />
                恢复默认
              </button>
            </div>
            <div className="flex flex-col gap-3 px-3 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs">每页条数</span>
                <div className="flex rounded-md border p-0.5">
                  {PAGE_SIZES.map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={size === n}
                      onClick={() => setSize(n)}
                      className={cn(
                        "rounded-sm px-2 py-0.5 text-[11px] tabular-nums transition-colors",
                        size === n
                          ? "bg-muted text-foreground font-medium"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-muted-foreground text-xs">显示列</span>
                  <span className="text-muted-foreground text-[11px] tabular-nums">
                    {TRAFFIC_COLUMNS.length - cols.hidden.size}/{TRAFFIC_COLUMNS.length}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                  {TRAFFIC_COLUMNS.map((c) => (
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

      {filterChips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">筛选</span>
          {filterChips.map((chip) => (
            <Badge key={chip.key} variant="secondary" className="max-w-64 gap-1 font-normal">
              <span className="truncate" title={`${chip.label}：${chip.value}`}>
                {chip.label}：{chip.value}
              </span>
              <button
                type="button"
                aria-label={`移除${chip.label}筛选`}
                title={`移除${chip.label}筛选`}
                onClick={chip.onRemove}
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={resetAllFilters}>
            清除全部筛选
          </Button>
        </div>
      ) : null}

      {selectedFlows.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/70 bg-muted/20 px-3 py-1.5">
          <span className="text-sm font-medium tabular-nums">已选 {selectedFlows.size} 条流量</span>
          <Button variant="outline" size="sm" onClick={() => setLinking(true)}>
            关联到漏洞
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={importing}
            onClick={() => void openRepeater([...selectedFlows.values()])}
          >
            {importing ? "转入中…" : "送入请求重发"}
          </Button>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setSelectedFlows(new Map())}>
            取消选择
          </Button>
        </div>
      ) : null}

      {/* History table */}
      <div className="flex min-h-0 flex-1 flex-col">
        <Card className="relative flex min-h-0 flex-1 flex-col overflow-hidden py-0">
          {/* 切筛选条件时的后台刷新指示：表格保持可见（不闪成「加载中…」），
              顶部一条进度线告诉用户「在更新」。 */}
          <RefreshingBar active={listLoading && listLoaded} />
          <div className="min-h-0 flex-1 overflow-auto">
            <Table style={{ tableLayout: "fixed", minWidth: SELECT_COL_WIDTH + cols.totalWidth }}>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead className="w-10" style={{ width: SELECT_COL_WIDTH }}>
                    <SelectAllControl
                      pageIds={exchanges.map((e) => e.id)}
                      selectedIds={new Set(selectedFlows.keys())}
                      onToggleSelectedPage={(ids, checked) =>
                        setSelectedFlows((previous) => {
                          const next = new Map(previous);
                          for (const e of exchanges) {
                            if (!ids.includes(e.id)) continue;
                            if (checked) next.set(e.id, e);
                            else next.delete(e.id);
                          }
                          return next;
                        })
                      }
                      onSelectAllMatching={selectAllMatching}
                      selectingAllMatching={selectingAllMatching}
                      onClearSelection={() => setSelectedFlows(new Map())}
                      selectAllLabel="选择本页流量"
                    />
                  </TableHead>
                  {cols.visible.map((c) => {
                    const width = cols.widths[c.key];
                    const handle = <ResizeHandle column={c} onResizeStart={cols.startResize(c.key)} />;
                    if (c.key === "time") {
                      return (
                        <SortableHead
                          key={c.key}
                          field="ts"
                          label={c.label}
                          activeField={sort.field}
                          direction={sort.direction}
                          onSort={toggleSort}
                          style={{ width }}
                          resizeHandle={handle}
                        />
                      );
                    }
                    if (c.key === "status") {
                      return (
                        <SortableHead
                          key={c.key}
                          field="status"
                          label={c.label}
                          activeField={sort.field}
                          direction={sort.direction}
                          onSort={toggleSort}
                          style={{ width }}
                          resizeHandle={handle}
                        />
                      );
                    }
                    if (c.key === "size") {
                      return (
                        <SortableHead
                          key={c.key}
                          field="resp_len"
                          label={c.label}
                          activeField={sort.field}
                          direction={sort.direction}
                          onSort={toggleSort}
                          align="right"
                          className="text-right"
                          style={{ width }}
                          resizeHandle={handle}
                        />
                      );
                    }
                    return (
                      <ResizableTh key={c.key} column={c} width={width} onResizeStart={cols.startResize(c.key)}>
                        {c.label}
                      </ResizableTh>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {exchanges.map((e) => (
                  <React.Fragment key={e.id}>
                    <TableRow
                      className={cn("cursor-pointer", selected?.id === e.id && "bg-accent hover:bg-accent")}
                      onClick={() => setSelected(e)}
                    >
                      <TableCell>
                        <Checkbox
                          aria-label={`选择流量 ${e.id}`}
                          checked={selectedFlows.has(e.id)}
                          onClick={(event) => event.stopPropagation()}
                          onCheckedChange={(checked) =>
                            setSelectedFlows((previous) => {
                              const next = new Map(previous);
                              if (checked === true) next.set(e.id, e);
                              else next.delete(e.id);
                              return next;
                            })
                          }
                        />
                      </TableCell>
                      {!cols.hidden.has("time") && (
                        <TableCell className="text-muted-foreground overflow-hidden text-xs tabular-nums">
                          {fmtTime(e.ts)}
                        </TableCell>
                      )}
                      {!cols.hidden.has("host") && (
                        <TableCell className="overflow-hidden font-mono text-xs">
                          <span className="block truncate" title={e.host}>
                            {e.host}
                          </span>
                        </TableCell>
                      )}
                      {!cols.hidden.has("method") && (
                        <TableCell>
                          <MethodBadge method={e.method} />
                        </TableCell>
                      )}
                      {!cols.hidden.has("url") && (
                        <TableCell className="overflow-hidden">
                          <span className="group flex min-w-0 items-center gap-1">
                            <span className="truncate font-mono text-xs" title={e.url}>
                              {e.url}
                            </span>
                            <InlineCopy text={e.url} label="复制 URL" />
                          </span>
                        </TableCell>
                      )}
                      {!cols.hidden.has("status") && (
                        <TableCell>
                          <span className={cn("font-mono text-xs font-semibold tabular-nums", statusTone(e.status))}>
                            {e.status}
                          </span>
                        </TableCell>
                      )}
                      {!cols.hidden.has("ctype") && (
                        <TableCell className="text-muted-foreground overflow-hidden text-xs">
                          <span className="block truncate" title={e.content_type}>
                            {e.content_type}
                          </span>
                        </TableCell>
                      )}
                      {!cols.hidden.has("size") && (
                        <TableCell className="text-right text-xs tabular-nums">{fmtBytes(e.resp_len)}</TableCell>
                      )}
                    </TableRow>
                    {e.match_snippet && (
                      <TableRow
                        className={cn("cursor-pointer", selected?.id === e.id && "bg-accent hover:bg-accent")}
                        onClick={() => setSelected(e)}
                      >
                        <TableCell />
                        <TableCell colSpan={cols.visible.length} className="pt-0 pb-2">
                          <SnippetText text={e.match_snippet} />
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                ))}
                {exchanges.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={cols.visible.length + 1} className="p-0">
                      {traffic === null ? (
                        <div className="py-12 text-center text-sm text-muted-foreground">加载中…</div>
                      ) : (
                        <FilteredEmptyState
                          title="没有匹配的流量"
                          description="当前筛选条件下没有捕获到流量记录，可以清除筛选条件后重新浏览。"
                          total={traffic?.total}
                          hasFilters={hasAnyFilter}
                          onClearFilters={resetAllFilters}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-3 py-2 text-xs text-muted-foreground">
            <span className="tabular-nums">
              第 {rangeStart}–{rangeEnd} 条 · 共 {total} 条 · 每页 {size} 条
            </span>
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                className="size-7"
                disabled={page <= 0}
                aria-label="上一页"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="tabular-nums">
                {page + 1} / {pageCount}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="size-7"
                disabled={page + 1 >= pageCount}
                aria-label="下一页"
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          </div>
        </Card>
      </div>

      {linking ? (
        <LinkTrafficDialog
          trafficIds={[...selectedFlows.keys()]}
          onClose={() => setLinking(false)}
          onBound={() => setSelectedFlows(new Map())}
        />
      ) : null}
      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent className="w-full! max-w-none! gap-0 p-0 sm:w-[72rem]! sm:max-w-[72rem]!">
          {selected && (
            <>
              <SheetHeader className="border-b px-5 py-4">
                <div className="flex items-center gap-2 pr-8">
                  <MethodBadge method={selected.method} />
                  <Badge variant="secondary" className={cn("font-mono tabular-nums", statusTone(selected.status))}>
                    {selected.status}
                  </Badge>
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">{fmtTime(selected.ts)}</span>
                </div>
                <SheetTitle className="break-all font-mono">{selected.host}</SheetTitle>
                <SheetDescription className="break-all font-mono">{selected.url}</SheetDescription>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2 w-fit"
                  disabled={importing}
                  onClick={() => void openRepeater([selected])}
                >
                  {importing ? "转入中…" : "送入请求重发"}
                </Button>
              </SheetHeader>
              <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-hidden p-2 sm:grid-cols-2">
                {[
                  ["request", "请求 Request", requestWithHost(detail?.req ?? "", selected)],
                  ["response", "响应 Response", detail?.resp ?? ""],
                ].map(([key, label, raw]) => (
                  <div key={key} className="flex min-h-0 min-w-0 flex-col gap-1 overflow-hidden">
                    <span className="px-1 text-xs font-medium text-muted-foreground">{label}</span>
                    {detailLoading ? (
                      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 rounded-md border bg-muted/10 text-xs text-muted-foreground">
                        <Loader2Icon className="size-3.5 animate-spin" />
                        加载报文…
                      </div>
                    ) : (
                      <HttpCodeBlock
                        raw={raw}
                        className="mx-0 my-0 h-[50vh]"
                        heightClass="max-h-none"
                      />
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={deleteMode !== null}
        onOpenChange={(o) => {
          if (!o) setDeleteMode(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteMode === "all" && (
                <>
                  将永久删除全部 <span className="font-semibold tabular-nums">{traffic?.count ?? 0}</span>{" "}
                  条流量记录（含请求/响应原文），忽略当前的筛选条件，此操作不可撤销。已绑定到漏洞的流量证据保存在独立的证据库中，不受影响。
                  <br />
                  <span className="text-muted-foreground">
                    清空后会顺带压实存储，把索引占用的磁盘空间还给系统；这期间流量录制会短暂暂停。
                  </span>
                </>
              )}
              {deleteMode === "selected" && (
                <>
                  将永久删除 <span className="font-semibold tabular-nums">{selectedHosts.length}</span> 个目标（
                  <span className="font-mono">
                    {selectedHosts.slice(0, 3).join("、")}
                    {selectedHosts.length > 3 ? "…" : ""}
                  </span>
                  ）的所有流量记录（含请求/响应原文），此操作不可撤销。
                </>
              )}
              {deleteMode === "filter" && (
                <>
                  将永久删除 host 包含 <span className="font-mono font-semibold">{hostQ}</span>{" "}
                  的所有流量记录（含请求/响应原文），此操作不可撤销。
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                confirmDelete();
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? `${deleteVerb}中…` : `确认${deleteVerb}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
