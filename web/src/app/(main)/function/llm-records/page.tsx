/**
 * page.tsx：LLM 请求记录页，分页浏览模型调用记录，支持归一化/原文双视图、录制开关与按任务清理。
 * 主要函数/类型：
 *   - LLMRecordsPage：页面主体，拉取 api.llmRecords / llmRecordDetail / llmTasks
 *   - fmtLatency / fmtTokens / tryFormatJSON：时延、token 数与 JSON 美化辅助
 *   - CopyButton：复制当前框文本的小按钮
 */
"use client";

import * as React from "react";

import {
  CheckIcon,
  CopyIcon,
  FilterXIcon,
  Loader2Icon,
  RadioIcon,
  SearchIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { FilteredEmptyState } from "@/components/filtered-empty-state";
import { HttpPacketSyntax } from "@/components/http-code-block";
import { RefreshingBar } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { TablePagination } from "@/components/table-pagination";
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
import { WorkerBadge } from "@/components/worker-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import type { LLMRecordDetail, LLMRecordItem, LLMTask } from "@/lib/types";
import { cn, copyText, fmtBytes, fmtTime, fmtTokens } from "@/lib/utils";

function fmtLatency(ms: number) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function tryFormatJSON(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

// 复制当前框内文本的小按钮。复制成功后短暂显示对勾。text 为空/仅占位符时禁用。
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const disabled = !text;
  // copyText 内置 navigator.clipboard → execCommand 降级；本按钮保持无 toast、仅对勾
  // 反馈的语义（区别于 components/copy-button.tsx 的文案按钮）。
  const copy = async () => {
    if (disabled) return;
    await copyText(text);
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-5 shrink-0"
      disabled={disabled}
      title={copied ? "已复制" : "复制内容"}
      onClick={copy}
    >
      {copied ? <CheckIcon className="size-3 text-emerald-600" /> : <CopyIcon className="size-3" />}
    </Button>
  );
}

const PAGE_SIZES = [25, 50, 100];

export default function LLMRecordsPage() {
  const [page, setPage] = React.useState(0);
  const [size, setSize] = React.useState(50);
  const [session, setSession] = React.useState("");
  const [sessionQ, setSessionQ] = React.useState("");
  const [model, setModel] = React.useState("");

  const [records, setRecords] = React.useState<LLMRecordItem[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  // 首次加载与「切筛选条件后的后台刷新」要分开：首次用转圈占位，
  // 之后表格保留旧数据 + 顶部进度线，避免内容闪烁。
  const [loaded, setLoaded] = React.useState(false);

  // Recording on/off toggle (settings.llm_record; default on). When off the
  // backend records nothing.
  const [recEnabled, setRecEnabled] = React.useState(true);
  const [recBusy, setRecBusy] = React.useState(false);

  // 保留策略：录制开着时表会一直涨（生产库实测单行 190KB、任务跑一天涨
  // 400–700MB），所以要能看到「现在占了多少」并能调保留天数。
  const [retention, setRetention] = React.useState<{
    retention_days: number;
    count: number;
    size_bytes: number;
  } | null>(null);
  const [retentionBusy, setRetentionBusy] = React.useState(false);
  const [cleanupOpen, setCleanupOpen] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [cleaning, setCleaning] = React.useState(false);

  const loadRetention = React.useCallback(() => {
    api
      .llmRecordRetention()
      .then(setRetention)
      .catch((e) => toast.error(`读取保留策略失败：${(e as Error)?.message ?? e}`));
  }, []);

  // Inline detail panel (Burp-style split, not a dialog)
  const [selected, setSelected] = React.useState<LLMRecordItem | null>(null);
  const [detail, setDetail] = React.useState<LLMRecordDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  // 归一化视图 / HTTP 原文视图。原文是排查 provider 侧问题的唯一依据：归一化视图
  // 不含工具 schema，响应里也没有 tool_use 块。
  const [rawView, setRawView] = React.useState(false);

  const hasRaw = !!(detail?.raw_request || detail?.raw_response);
  // 开关保持用户选择，但切到一条无原文的旧记录时自动落回解析视图，而不是显示空白。
  const showRaw = rawView && hasRaw;
  // 原文请求体是 JSON，pretty-print 只改排版不改语义，便于阅读；原文响应是 SSE
  // 帧，tryFormatJSON 解析失败会原样返回，故两边共用一个函数即可。
  const reqText = showRaw
    ? detail?.raw_request && tryFormatJSON(detail.raw_request)
    : detail?.request_body && tryFormatJSON(detail.request_body);
  const respText = showRaw ? detail?.raw_response : detail?.response_body && tryFormatJSON(detail.response_body);

  // Per-task delete (task picker + confirm dialog)
  const [tasks, setTasks] = React.useState<LLMTask[]>([]);
  const [pickedTask, setPickedTask] = React.useState("");
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [reloadTick, setReloadTick] = React.useState(0); // manual refetch trigger
  // Internal task IDs are only keys. The records page has no task names, so use
  // a stable ordinal within this picker instead of exposing "#56" to the user.
  const taskDisplayLabel = (taskID: string) => {
    const index = tasks.findIndex((task) => task.task_id === taskID);
    return index >= 0 ? `任务 ${index + 1}` : "该任务";
  };

  // Load recording toggle state on mount.
  React.useEffect(() => {
    let alive = true;
    api
      .settings()
      .then((s) => {
        if (alive) setRecEnabled(s.llm_record !== false);
      })
      .catch((e) => {
        // 静默失败会让用户以为「录制没开」，实际是读取失败。
        if (alive) toast.error(`读取录制设置失败：${(e as Error)?.message ?? e}`);
      });
    return () => {
      alive = false;
    };
  }, []);

  // 保留天数与表体积。录制开着时这张表会一直涨，得让用户随时看到占多少。
  React.useEffect(() => {
    loadRetention();
  }, [loadRetention]);

  const toggleRecording = async (on: boolean) => {
    setRecBusy(true);
    setRecEnabled(on); // optimistic
    try {
      const s = await api.setSettings({ llm_record: on });
      setRecEnabled(s.llm_record !== false);
    } catch {
      setRecEnabled(!on); // revert on failure
    } finally {
      setRecBusy(false);
    }
  };

  const changeRetention = async (days: number) => {
    setRetentionBusy(true);
    try {
      await api.setSettings({ llm_record_retention_days: days });
      await loadRetention();
      toast.success(days === 0 ? "已设为永久保留" : `保留天数已设为 ${days} 天，超期记录将被自动清理`);
    } catch (e) {
      toast.error(`设置保留天数失败：${(e as Error)?.message ?? e}`);
    } finally {
      setRetentionBusy(false);
    }
  };

  const runCleanup = async () => {
    setCleaning(true);
    try {
      const r = await api.llmRecordsCleanup();
      toast.success(`已清理 ${r.deleted} 条超期记录`);
      setCleanupOpen(false);
      loadRetention();
      setReloadTick((t) => t + 1);
    } catch (e) {
      toast.error(`清理失败：${(e as Error)?.message ?? e}`);
    } finally {
      setCleaning(false);
    }
  };

  // Debounce session filter.
  React.useEffect(() => {
    const t = setTimeout(() => setSessionQ(session.trim()), 300);
    return () => clearTimeout(t);
  }, [session]);

  // Reset page on filter change.
  React.useEffect(() => {
    setPage(0);
  }, [sessionQ, model, size, pickedTask]);

  // 生效中的筛选条件：Session 搜索 / Model / 任务下拉。每页条数是分页设置，不算筛选。
  const hasFilters = sessionQ.trim() !== "" || model.trim() !== "" || pickedTask !== "";
  const clearFilters = React.useCallback(() => {
    setSession("");
    setSessionQ("");
    setModel("");
    setPickedTask("");
  }, []);
  const activeFilterCount = Number(model.trim() !== "") + Number(pickedTask !== "");
  const clearFacetFilters = () => {
    setModel("");
    setPickedTask("");
  };
  const settingsNeedsAttention =
    !recEnabled || Boolean(retention && retention.retention_days === 0 && retention.size_bytes > 1024 * 1024 * 1024);

  // Load list.
  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .llmRecords({
        model: model || undefined,
        session: sessionQ || undefined,
        task: pickedTask || undefined,
        page,
        size,
      })
      .then((r) => {
        if (!alive) return;
        setRecords(r.records ?? []);
        setTotal(r.total ?? 0);
      })
      .catch((e) => {
        // 加载失败要让用户知道，否则空列表会被误读成「没有调用记录」。
        if (!alive) return;
        setRecords([]);
        setTotal(0);
        toast.error(`加载 LLM 记录失败：${(e as Error)?.message ?? e}`);
      })
      .finally(() => {
        if (!alive) return;
        setLoading(false);
        setLoaded(true);
      });
    api
      .llmTasks()
      .then((r) => {
        if (alive) setTasks(r.tasks ?? []);
      })
      .catch((e) => {
        if (alive) toast.error(`加载任务列表失败：${(e as Error)?.message ?? e}`);
      });
    return () => {
      alive = false;
    };
  }, [page, size, sessionQ, model, pickedTask, reloadTick]);

  // Delete every LLM record for the picked task, then refetch.
  const confirmDelete = () => {
    setDeleting(true);
    api
      .llmRecordsDeleteTask(pickedTask)
      .then(() => {
        setDeleteOpen(false);
        setSelected(null);
        setDetail(null);
        setPickedTask("");
        setPage(0);
        setReloadTick((t) => t + 1);
      })
      .catch((e) => {
        // 删除不可逆，失败必须让用户知道 —— 静默失败会让人以为已经删掉了。
        toast.error(`删除失败：${(e as Error)?.message ?? e}`);
      })
      .finally(() => setDeleting(false));
  };

  // Lazy-load full request/response when a row is selected.
  React.useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let alive = true;
    setDetailLoading(true);
    setDetail(null);
    api
      .llmRecordDetail(selected.id)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch((e) => {
        if (alive) toast.error(`加载对话详情失败：${(e as Error)?.message ?? e}`);
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selected]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-4">
      <PageHeader
        icon={<RadioIcon />}
        title={
          <span className="flex items-center gap-2">
            模型调用
            <Badge variant="secondary">{total}</Badge>
          </span>
        }
        description="LLM 请求与响应的原始录制，用于排查模型行为与复盘。"
      />

      {/* Main toolbar: search is primary; model/task filters and recording/retention live in popovers. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 max-w-md flex-1">
          <SearchIcon className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            placeholder="搜索 Session ID..."
            aria-label="搜索 Session ID"
            value={session}
            onChange={(e) => setSession(e.target.value)}
            className="h-8 pl-8"
          />
        </div>

        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              aria-label={activeFilterCount > 0 ? `筛选，已启用 ${activeFilterCount} 项` : "筛选"}
            >
              <SlidersHorizontalIcon className="size-3.5" />
              筛选
              {activeFilterCount > 0 ? (
                <span className="text-muted-foreground text-[10px] tabular-nums">{activeFilterCount}</span>
              ) : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[22rem] p-0">
            <PopoverHeader className="border-b px-3 py-2">
              <PopoverTitle className="text-sm">筛选</PopoverTitle>
              <PopoverDescription className="text-[11px]">修改后自动生效，关闭不会清空条件。</PopoverDescription>
            </PopoverHeader>
            <div className="flex flex-col gap-3 px-3 py-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-muted-foreground text-[11px]">模型</span>
                <Input
                  placeholder="模型名，如 deepseek-v4.1-flash"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="h-8"
                />
              </label>
              <div className="flex flex-col gap-1.5">
                <span className="text-muted-foreground text-[11px]">任务</span>
                <Select value={pickedTask || "__all__"} onValueChange={(value) => setPickedTask(value === "__all__" ? "" : value)}>
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue placeholder="全部任务" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">全部任务</SelectItem>
                    {tasks.length === 0 ? (
                      <SelectItem value="__none__" disabled>
                        暂无任务记录
                      </SelectItem>
                    ) : (
                      tasks.map((t, index) => (
                        <SelectItem key={t.task_id} value={t.task_id}>
                          <span>任务 {index + 1}</span>
                          <span className="ml-2 text-muted-foreground">（{t.count}）</span>
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center justify-between border-t px-2 py-2">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                disabled={activeFilterCount === 0}
                onClick={clearFacetFilters}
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

        <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              aria-label={settingsNeedsAttention ? "设置，需要关注" : "设置"}
              title={settingsNeedsAttention ? "录制已关闭或有存储风险" : "录制与保留设置"}
            >
              <Settings2Icon className="size-3.5" />
              设置
              {settingsNeedsAttention ? <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" /> : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[22rem] p-0">
            <PopoverHeader className="border-b px-3 py-2">
              <PopoverTitle className="text-sm">录制与保留</PopoverTitle>
              <PopoverDescription className="text-[11px]">只影响新录制与过期记录的自动清理。</PopoverDescription>
            </PopoverHeader>
            <div className="flex flex-col gap-3 px-3 py-3">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="llm-rec-toggle" className="cursor-pointer">
                  <span className="block text-xs font-medium">录制 LLM 调用</span>
                  <span className="text-muted-foreground block text-[11px]">关闭后不再写入新记录</span>
                </label>
                <Switch
                  id="llm-rec-toggle"
                  size="sm"
                  checked={recEnabled}
                  onCheckedChange={toggleRecording}
                  disabled={recBusy}
                />
              </div>

              <div className="border-t pt-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium">保留策略</div>
                    <div className="text-muted-foreground text-[11px]">超期记录自动清理</div>
                  </div>
                  <Select
                    value={String(retention?.retention_days ?? 0)}
                    onValueChange={(v) => void changeRetention(Number(v))}
                    disabled={retentionBusy}
                  >
                    <SelectTrigger size="sm" className="h-7 w-[96px] text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">永久保留</SelectItem>
                      <SelectItem value="1">1 天</SelectItem>
                      <SelectItem value="3">3 天</SelectItem>
                      <SelectItem value="7">7 天</SelectItem>
                      <SelectItem value="14">14 天</SelectItem>
                      <SelectItem value="30">30 天</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {retention ? (
                  <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                    <span className="tabular-nums">
                      {retention.count} 条 · {fmtBytes(retention.size_bytes)}
                    </span>
                    {retention.retention_days === 0 ? (
                      <span
                        className={cn(
                          retention.size_bytes > 1024 * 1024 * 1024
                            ? "font-medium text-amber-600 dark:text-amber-400"
                            : "text-muted-foreground",
                        )}
                        title={
                          retention.size_bytes > 1024 * 1024 * 1024
                            ? "录制记录已超过 1GB 且不会自动清理，建议设置保留天数并清理一次。"
                            : "录制记录会一直累积，不会自动清理。任务跑一天可能增加数百 MB。"
                        }
                      >
                        {retention.size_bytes > 1024 * 1024 * 1024
                          ? "永久保留，记录会持续增长 · 建议设置保留天数"
                          : "永久保留，不会自动清理"}
                      </span>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto h-6 px-2 text-xs"
                        onClick={() => {
                          setSettingsOpen(false);
                          setCleanupOpen(true);
                        }}
                      >
                        立即清理
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>

              <div className="border-t pt-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium">删除任务对话</div>
                    <div className="text-muted-foreground text-[11px]">先在「筛选」中选择任务</div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={!pickedTask || deleting}
                    title={pickedTask ? undefined : "先在筛选里选择任务"}
                    onClick={() => {
                      setSettingsOpen(false);
                      setDeleteOpen(true);
                    }}
                  >
                    <Trash2Icon className="size-3.5" />
                    删除…
                  </Button>
                </div>
              </div>
            </div>
            <div className="flex justify-end border-t px-3 py-2">
              <Button size="sm" className="h-7" onClick={() => setSettingsOpen(false)}>
                完成
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {activeFilterCount > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">筛选</span>
          {model.trim() ? (
            <Badge variant="secondary" className="max-w-64 gap-1 font-normal">
              <span className="truncate" title={`模型：${model.trim()}`}>
                模型：{model.trim()}
              </span>
              <button type="button" aria-label="移除模型筛选" title="移除模型筛选" onClick={() => setModel("")}>
                <XIcon className="size-3" />
              </button>
            </Badge>
          ) : null}
          {pickedTask ? (
            <Badge variant="secondary" className="gap-1 font-normal">
              {taskDisplayLabel(pickedTask)}
              <button
                type="button"
                aria-label="移除任务筛选"
                title="移除任务筛选"
                onClick={() => setPickedTask("")}
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ) : null}
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={clearFilters}>
            清除全部筛选
          </Button>
        </div>
      ) : null}

      {/* History table + inline detail (Burp-style split) */}
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <Card className="relative flex min-h-0 flex-1 flex-col overflow-hidden py-0">
          {/* 切筛选条件时的后台刷新指示：内容保持可见（不闪成转圈占位），
              顶部一条进度线告诉用户「在更新」。 */}
          <RefreshingBar active={loading && loaded} />
          <div className="min-h-0 flex-1 overflow-auto">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead className="w-[130px]">时间</TableHead>
                  <TableHead className="w-[60px]">任务</TableHead>
                  <TableHead className="w-[90px]">执行者</TableHead>
                  <TableHead className="w-[100px]">模型配置</TableHead>
                  <TableHead className="w-[140px]">模型</TableHead>
                  <TableHead className="w-[70px]">延迟</TableHead>
                  <TableHead className="w-[90px]">令牌数</TableHead>
                  <TableHead className="w-[60px]">状态</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !loaded ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-12 text-center">
                      <Loader2Icon className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                    </TableCell>
                  </TableRow>
                ) : records.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="p-0">
                      <FilteredEmptyState
                        title="没有匹配的 LLM 调用记录"
                        description="当前筛选条件下没有 LLM 调用记录，可以清除筛选条件后重新浏览。"
                        total={total}
                        hasFilters={hasFilters}
                        onClearFilters={clearFilters}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  records.map((rec) => (
                    <TableRow
                      key={rec.id}
                      className={cn("cursor-pointer", selected?.id === rec.id && "bg-accent hover:bg-accent")}
                      onClick={() => setSelected(rec)}
                    >
                      <TableCell className="text-xs text-muted-foreground tabular-nums">{fmtTime(rec.ts)}</TableCell>
                      <TableCell className="text-xs font-mono text-muted-foreground">
                        {rec.task_id ? taskDisplayLabel(rec.task_id) : "-"}
                      </TableCell>
                      <TableCell>
                        <WorkerBadge worker={rec.worker} />
                      </TableCell>
                      <TableCell>
                        <span className="text-xs">{rec.profile_name || "-"}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-xs font-mono">{rec.model || "-"}</span>
                      </TableCell>
                      <TableCell>
                        <span className={cn("text-xs", rec.latency_ms > 30000 && "text-amber-500")}>
                          {fmtLatency(rec.latency_ms)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="text-xs">
                          {fmtTokens(rec.input_tokens)} / {fmtTokens(rec.output_tokens)}
                        </span>
                      </TableCell>
                      <TableCell>
                        {rec.status === "ok" ? (
                          <Badge variant="secondary" className="text-xs text-emerald-600">
                            OK
                          </Badge>
                        ) : (
                          <Badge variant="destructive" className="text-xs">
                            Error
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          {/* 列表分页：后端 /llm/records 用 0-based page，这里用 pageBase={0} 对齐。 */}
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

        {/* Inline detail panel */}
        {selected && (
          <Card className="flex h-[42%] min-h-0 flex-col overflow-hidden py-0">
            {/* Detail header */}
            <div className="flex items-center gap-2 border-b px-3 py-2">
              <Badge variant="outline" className="text-xs font-mono">
                #{selected.id}
              </Badge>
              <Badge variant="outline" className="text-xs font-mono">
                {selected.profile_name || "-"}
              </Badge>
              <Badge variant="outline" className="text-xs font-mono">
                {selected.model || "-"}
              </Badge>
              {selected.task_id && (
                <Badge variant="outline" className="text-xs font-mono">
                  任务 #{selected.task_id}
                </Badge>
              )}
              <span className="text-xs text-muted-foreground">{fmtTime(selected.ts)}</span>
              <span className={cn("text-xs", selected.latency_ms > 30000 && "text-amber-500")}>
                {fmtLatency(selected.latency_ms)}
              </span>
              {selected.status === "ok" ? (
                <Badge variant="secondary" className="text-xs text-emerald-600">
                  OK
                </Badge>
              ) : (
                <Badge variant="destructive" className="text-xs">
                  Error
                </Badge>
              )}
              {/* 原文视图开关。旧记录没有原文，此时禁用而非静默回退，避免看着像
                  「原文与解析一致」。 */}
              <Button
                variant={showRaw ? "secondary" : "ghost"}
                size="sm"
                className="ml-auto h-7 shrink-0 text-xs"
                disabled={!hasRaw}
                title={hasRaw ? "查看与 provider 实际收发的 HTTP 原文" : "该记录录制于此功能上线前，无原文"}
                onClick={() => setRawView((v) => !v)}
              >
                原文
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                onClick={() => setSelected(null)}
                aria-label="关闭详情"
              >
                <XIcon />
              </Button>
            </div>
            {/* Request / Response split */}
            <div className="grid min-h-0 flex-1 grid-cols-2 divide-x">
              <div className="flex min-h-0 min-w-0 flex-col">
                <div className="flex items-center gap-2 border-b py-0.5 pr-1.5 pl-3 text-xs font-medium text-muted-foreground">
                  <span>Request{showRaw && " · 原文"}</span>
                  <CopyButton text={reqText || ""} />
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                  {detailLoading ? (
                    <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                      <Loader2Icon className="size-3.5 animate-spin" />
                      加载…
                    </div>
                  ) : (
                    <pre className="p-3 font-mono text-xs break-all whitespace-pre-wrap">
                      <HttpPacketSyntax raw={reqText || ""} lineNumbers={false} emptyFallback="（空）" />
                    </pre>
                  )}
                </div>
              </div>
              <div className="flex min-h-0 min-w-0 flex-col">
                <div className="flex items-center gap-2 border-b py-0.5 pr-1.5 pl-3 text-xs font-medium text-muted-foreground">
                  <span>Response{showRaw && " · 原文（SSE）"}</span>
                  <CopyButton text={respText || ""} />
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                  {detailLoading ? (
                    <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                      <Loader2Icon className="size-3.5 animate-spin" />
                      加载…
                    </div>
                  ) : (
                    <pre
                      className={cn(
                        "p-3 font-mono text-xs break-all whitespace-pre-wrap",
                        selected.status !== "ok" && "text-red-600 dark:text-red-400",
                      )}
                    >
                      <HttpPacketSyntax raw={respText || ""} lineNumbers={false} emptyFallback="（空）" />
                    </pre>
                  )}
                </div>
              </div>
            </div>
          </Card>
        )}
      </div>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除「{taskDisplayLabel(pickedTask)}」的全部 LLM 对话？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除该任务的所有 LLM 调用记录（含请求/响应原文），此操作不可撤销。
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
              {deleting ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 立即清理超期记录 */}
      <AlertDialog open={cleanupOpen} onOpenChange={setCleanupOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>立即清理超期的 LLM 调用记录？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除 {retention?.retention_days ?? 0}
              天之前的全部调用记录（含请求/响应原文），保留期内的记录不受影响。后台每小时也会自动清理一次。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cleaning}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void runCleanup();
              }}
              disabled={cleaning}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {cleaning ? "清理中…" : "确认清理"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
