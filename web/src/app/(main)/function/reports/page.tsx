/**
 * page.tsx：报告管理页（/function/reports）。
 *
 * 为什么需要这一页：
 *   报告是在各任务详情里生成的，但生成之后散落在各任务里——想找"上周给客户
 *   的那份"就得逐个任务翻。这里把平台上所有已生成的报告集中成一页：
 *   可按任务/客户/文件名搜索，按时间或大小排序，直接下载、复制交付链接、删除。
 *
 * 与任务详情里的报告 tab 的分工：
 *   那个 tab 面向「这个任务要出一份报告」，重点在生成参数与章节裁剪；
 *   这一页面向「已经出过哪些报告」，重点在检索、下载与交付。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import {
  DownloadIcon,
  FileTextIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  Share2Icon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";

import { FilteredEmptyState } from "@/components/filtered-empty-state";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton } from "@/components/page-state";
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
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePoll } from "@/hooks/use-poll";
import { api } from "@/lib/api";
import type { ReportRecord } from "@/lib/types";
import { cn, copyText } from "@/lib/utils";

type SortKey = "time" | "size" | "name";

function fmtSize(bytes: number): string {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fmtTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 格式 → 徽标配色。集中一处，避免在 JSX 里叠三元。 */
const KIND_TONE: Record<"docx" | "md" | "other", string> = {
  docx: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  md: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  other: "bg-muted text-muted-foreground",
};

/** 从文件名推断格式：docx / md / 其他。用于列表上区分图标与颜色。 */
function fmtKind(name: string): "docx" | "md" | "other" {
  const lower = name.toLowerCase();
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "md";
  return "other";
}

export default function ReportsPage() {
  const [rows, setRows] = React.useState<ReportRecord[] | null>(null);
  const [error, setError] = React.useState("");
  const [q, setQ] = React.useState("");
  const [sort, setSort] = React.useState<SortKey>("time");
  const [deleting, setDeleting] = React.useState<ReportRecord | null>(null);
  const [busyId, setBusyId] = React.useState<number | null>(null);

  const load = React.useCallback(() => {
    return api
      .reports()
      .then((list) => {
        setRows(list);
        setError("");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "读取报告列表失败"));
  }, []);

  // 首轮 + 轮询：报告可能在别的标签页里刚生成完，静默刷新能自动出现。
  const runPoll = usePoll({ intervalMs: 15000 });
  React.useEffect(() => {
    runPoll(load);
    return () => runPoll(null);
  }, [runPoll, load]);

  const filtered = React.useMemo(() => {
    const list = rows ?? [];
    const kw = q.trim().toLowerCase();
    const matched = kw
      ? list.filter((r) =>
          [r.filename, r.task_desc, r.company, String(r.task_id ?? "")].join(" ").toLowerCase().includes(kw),
        )
      : list;
    return [...matched].sort((a, b) => {
      if (sort === "size") return b.size - a.size;
      if (sort === "name") return a.filename.localeCompare(b.filename);
      return a.created_at < b.created_at ? 1 : -1; // time：最新在前
    });
  }, [rows, q, sort]);

  const totalSize = React.useMemo(() => (rows ?? []).reduce((n, r) => n + (r.size || 0), 0), [rows]);

  const remove = async (rec: ReportRecord) => {
    setBusyId(rec.id);
    try {
      await api.deleteReport(rec.id);
      toast.success("已删除");
      setDeleting(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "删除失败");
    } finally {
      setBusyId(null);
    }
  };

  const share = async (rec: ReportRecord) => {
    setBusyId(rec.id);
    try {
      const r = await api.reportShare(rec.id);
      const full = `${window.location.origin}${r.url}`;
      const ok = await copyText(full);
      if (ok) toast.success(`交付链接已复制，${r.days} 天内有效`);
      else toast.error("复制失败，请手动复制");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "创建交付链接失败");
    } finally {
      setBusyId(null);
    }
  };

  const download = (rec: ReportRecord) => {
    const a = document.createElement("a");
    a.href = api.reportRecordDownloadUrl(rec.id);
    a.click();
  };

  if (error && !rows) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-destructive/30 p-4 text-destructive text-sm">
        <TriangleAlertIcon className="size-4 shrink-0" />
        {error}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        icon={<FileTextIcon />}
        title="报告管理"
        description="平台上已生成的全部报告：检索、下载、复制交付链接。"
        actions={
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCwIcon className="size-3.5" />
            刷新
          </Button>
        }
      />

      {/* 概览：报告数量与占用空间。数字来自真实文件大小，不做估算。 */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile label="报告总数" value={(rows ?? []).length} />
        <StatTile label="占用空间" value={fmtSize(totalSize)} />
        <StatTile label="Word" value={(rows ?? []).filter((r) => fmtKind(r.filename) === "docx").length} />
        <StatTile label="Markdown" value={(rows ?? []).filter((r) => fmtKind(r.filename) === "md").length} />
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
            <div className="relative min-w-[200px] flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索文件名 / 任务 / 客户"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-1 rounded-md border p-0.5">
              {(
                [
                  { key: "time", label: "时间" },
                  { key: "size", label: "大小" },
                  { key: "name", label: "名称" },
                ] as { key: SortKey; label: string }[]
              ).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSort(s.key)}
                  className={cn(
                    "rounded px-2 py-1 text-[11px] transition-colors",
                    sort === s.key ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {q && (
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {filtered.length} / {(rows ?? []).length}
              </span>
            )}
          </div>

          {rows === null ? (
            <PageSkeleton rows={5} />
          ) : filtered.length === 0 ? (
            <FilteredEmptyState
              hasFilters={Boolean(q)}
              total={rows.length}
              title={q ? "没有匹配的报告" : "还没有生成过报告"}
              description={q ? "换个关键词试试，或清除筛选。" : "进入任意任务的「报告」标签页即可生成第一份报告。"}
              onClearFilters={() => setQ("")}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[38%]">文件</TableHead>
                  <TableHead>所属任务</TableHead>
                  <TableHead className="w-20 text-right">大小</TableHead>
                  <TableHead className="w-40">生成时间</TableHead>
                  <TableHead className="w-32 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => {
                  const kind = fmtKind(r.filename);
                  const busy = busyId === r.id;
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={cn("shrink-0 rounded px-1 py-0.5 font-medium text-[9px]", KIND_TONE[kind])}>
                            {kind === "other" ? "文件" : kind.toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-xs" title={r.filename}>
                            {r.filename}
                          </span>
                        </div>
                        {r.company && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{r.company}</p>}
                      </TableCell>
                      <TableCell className="max-w-[240px]">
                        {r.task_id ? (
                          <Link
                            href={`/function/tasks/detail/?id=${r.task_id}&tab=report`}
                            className="block truncate text-xs hover:text-primary hover:underline"
                            title={r.task_desc}
                          >
                            {r.task_desc || `任务 #${r.task_id}`}
                          </Link>
                        ) : (
                          <span className="truncate text-muted-foreground text-xs">{r.task_desc || "—"}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground text-xs tabular-nums">
                        {fmtSize(r.size)}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs tabular-nums">
                        {fmtTime(r.created_at)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-0.5">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="下载"
                            aria-label="下载"
                            onClick={() => download(r)}
                          >
                            <DownloadIcon className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="复制交付链接"
                            aria-label="复制交付链接"
                            disabled={busy}
                            onClick={() => void share(r)}
                          >
                            {busy ? (
                              <Loader2Icon className="size-3.5 animate-spin" />
                            ) : (
                              <Share2Icon className="size-3.5" />
                            )}
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="删除"
                            aria-label="删除"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setDeleting(r)}
                          >
                            <Trash2Icon className="size-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 删除确认：报告是不可逆产物（文件同时被删），必须二次确认 */}
      <Dialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除报告</DialogTitle>
            <DialogDescription>
              将同时删除数据库记录与磁盘文件，无法恢复。
              {deleting && (
                <>
                  <br />
                  <span className="font-medium text-foreground">{deleting.filename}</span>
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button variant="destructive" disabled={busyId !== null} onClick={() => deleting && void remove(deleting)}>
              {busyId !== null && <Loader2Icon className="size-3.5 animate-spin" />}
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** 概览小卡：与 biz-viz 的 GradientStat 相比更克制——这一页数据量小，不需要强视觉。 */
function StatTile({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card/40 px-3 py-2">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 font-semibold text-lg tabular-nums">{value}</div>
    </div>
  );
}
