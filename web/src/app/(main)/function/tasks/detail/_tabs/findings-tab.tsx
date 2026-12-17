/**
 * findings-tab.tsx：任务发现面板，分页列出漏洞发现并支持状态流转与排序偏好记忆。
 * 主要函数/类型：
 *   - FindingsTab：发现列表主组件（加载、排序、分页）。
 *   - Row：单条发现行，状态操作与详情展开。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { ArrowDownIcon, ArrowUpIcon, ArrowUpRightIcon, ChevronRightIcon, DownloadIcon, Loader2Icon, SearchIcon } from "lucide-react";
import { toast } from "sonner";

import { FindingCaseList } from "@/components/finding-case-list";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { type FindingSortField, filterAndSortFindings } from "@/lib/finding-severity";
import { useStoredSortPreference } from "@/lib/sort-preference";
import { SEVERITY_FILTER_OPTIONS, statusMeta } from "@/lib/status";
import type { Finding, FindingStatus, Severity } from "@/lib/types";
import { cleanFindingTitle } from "@/lib/finding-text";
import { cn } from "@/lib/utils";
import { vulnClassLabel } from "@/lib/vulnclass";

const FINDING_SORT_FIELDS: readonly FindingSortField[] = ["time", "severity"];
const FINDING_SORT_PREFERENCE_KEY = "alkaid_task_findings_sort";

function findingLabel(finding: Finding): string {
  const name = cleanFindingTitle(finding.name);
  if (name) return name;
  if (finding.vulnclass?.trim()) return vulnClassLabel(finding.vulnclass);
  return "未分类";
}

const FINDING_STATUSES: FindingStatus[] = [
  "pending",
  "in_progress",
  "confirmed",
  "resolved",
  "fixed",
  "false_positive",
  "ignored",
  "duplicate",
  "risk_accepted",
];

function Row({
  f,
  contextTaskId,
  onStatus,
}: {
  f: Finding;
  contextTaskId: string;
  onStatus: (f: Finding, next: FindingStatus) => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="border-b last:border-b-0">
      <div className="flex w-full items-center gap-3 px-4 py-3 text-sm hover:bg-accent/40">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <ChevronRightIcon
            className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
          />
          <StatusBadge domain="severity" value={f.severity} dot />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{findingLabel(f)}</span>
              {f.inherited && f.source_task_id && (
                <Badge variant="outline" className="shrink-0">
                  来源 #{f.source_task_id} · 只读
                </Badge>
              )}
            </div>
            <span className="truncate text-xs text-muted-foreground" title={f.summary}>
              {f.summary}
            </span>
            {f.remark ? (
              <span
                className="inline-flex min-w-0 items-center gap-1 truncate text-amber-700 text-xs dark:text-amber-400"
                title={f.remark}
              >
                <span className="truncate">备注：{f.remark}</span>
              </span>
            ) : null}
          </div>
        </button>
        <Badge variant="outline">流量证据 {f.traffic_count ?? 0} 条</Badge>
        {f.assets && f.assets.length > 0 && (
          <div className="hidden shrink-0 flex-wrap justify-end gap-1 sm:flex">
            {f.assets.slice(0, 2).map((a) => (
              <code
                key={a.id}
                className="max-w-[10rem] truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
                title={`${a.type} · ${a.label}`}
              >
                {a.label}
              </code>
            ))}
            {f.assets.length > 2 && <span className="text-xs text-muted-foreground">+{f.assets.length - 2}</span>}
          </div>
        )}
        {f.finding_id && !f.inherited ? (
          <Select value={f.status} onValueChange={(v) => onStatus(f, v as FindingStatus)}>
            <SelectTrigger size="sm" className="h-7 w-28 shrink-0 border-none px-1 shadow-none focus-visible:ring-0">
              <StatusBadge domain="finding" value={f.status} dot />
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              <SelectGroup>
                {FINDING_STATUSES.map((st) => (
                  <SelectItem key={st} value={st}>
                    {statusMeta("finding", st).label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : (
          <StatusBadge domain="finding" value={f.status} dot />
        )}
        <span className="hidden shrink-0 text-xs text-muted-foreground md:block">
          {new Date(f.ts).toLocaleString("zh-CN")}
        </span>
        {f.finding_id && (
          <Link
            href={`/function/findings/detail?id=${f.finding_id}&context_task=${contextTaskId}`}
            className="text-muted-foreground hover:text-link inline-flex shrink-0 items-center gap-0.5 text-xs"
            title="查看漏洞详情"
          >
            详情
            <ArrowUpRightIcon className="size-3" />
          </Link>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-3 bg-muted/30 px-4 pb-4 pl-11">
          {/* 展开先给「人话」元信息：类别用中文标签，不再把 vulnclass 原码怼到界面上。 */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-3 text-xs">
            <span className="text-muted-foreground">
              类别{" "}
              <span className="text-foreground">
                {f.vulnclass ? vulnClassLabel(f.vulnclass) : "未分类"}
              </span>
            </span>
            <span className="text-muted-foreground">
              严重度 <span className="text-foreground">{statusMeta("severity", f.severity).label}</span>
            </span>
            <span className="text-muted-foreground">
              状态 <span className="text-foreground">{statusMeta("finding", f.status).label}</span>
            </span>
            <span className="text-muted-foreground">
              上报时间 <span className="text-foreground">{new Date(f.ts).toLocaleString("zh-CN")}</span>
            </span>
          </div>
          <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">证据 / PoC</div>
          <pre className="overflow-auto rounded-md border bg-background p-3 font-mono text-xs whitespace-pre-wrap">
            {f.evidence}
          </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function FindingsTab({ taskId }: { taskId: string }) {
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [severity, setSeverity] = React.useState<"all" | Severity>("all");
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [sortPreference, setSortPreference] = useStoredSortPreference(
    FINDING_SORT_PREFERENCE_KEY,
    FINDING_SORT_FIELDS,
    "time",
    "desc",
  );
  // 导出：与交付中心发现页对齐（范围 × 格式），但任务固定为本任务。
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportScope, setExportScope] = React.useState<"filtered" | "all">("filtered");
  const [exportFormat, setExportFormat] = React.useState<"md-single" | "md-zip" | "csv" | "json">("md-single");
  const [exporting, setExporting] = React.useState(false);

  const doExport = React.useCallback(async () => {
    setExporting(true);
    try {
      await api.exportFindings({
        format: exportFormat,
        scope: exportScope,
        // task 固定为本任务：这是任务内视图，不该导出别的任务的数据。
        filters: {
          task: taskId,
          severity: severity === "all" ? undefined : severity,
          query: query || undefined,
          sort: sortPreference.field,
        },
        includeOriginals: false,
      });
      setExportOpen(false);
      toast.success("已开始下载导出文件");
    } catch (e) {
      toast.error(`导出失败：${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  }, [exportFormat, exportScope, taskId, severity, query, sortPreference.field]);

  React.useEffect(() => {
    let active = true;
    const load = () => {
      api
        .findings(taskId)
        .then((fs) => {
          if (active) setFindings(fs);
        })
        .catch(() => {
          // Keep the last successful snapshot during transient refresh failures.
        });
    };
    load();
    const t = setInterval(load, 3000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [taskId]);

  const onStatus = React.useCallback(async (f: Finding, next: FindingStatus) => {
    if (f.inherited || !f.finding_id || next === f.status) return;
    const prev = f.status;
    setFindings((cur) => cur.map((x) => (x.id === f.id ? { ...x, status: next } : x)));
    try {
      await api.setFindingStatus(f.finding_id, next);
      toast.success(`已标记为「${statusMeta("finding", next).label}」`);
    } catch (e) {
      setFindings((cur) => cur.map((x) => (x.id === f.id ? { ...x, status: prev } : x)));
      toast.error("更新失败：" + (e as Error).message);
    }
  }, []);

  // Discover inherited sources before filtering; finding-cases owns folder matching.
  const taskFindings = findings.filter((f) => f.task_id === taskId || f.inherited);
  const items = filterAndSortFindings(taskFindings, severity, sortPreference, query);
  // 排序不是筛选，只有等级与搜索算生效中的筛选条件。
  const hasFilters = severity !== "all" || query.trim() !== "";
  const clearFilters = React.useCallback(() => {
    setSeverity("all");
    setSearch("");
    setQuery("");
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <ToggleGroup
          type="single"
          value={severity}
          onValueChange={(value) => value && setSeverity(value as "all" | Severity)}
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
        <Select
          value={sortPreference.field}
          onValueChange={(field) => {
            if (field === "time" || field === "severity") {
              setSortPreference((current) => ({ ...current, field }));
            }
          }}
        >
          <SelectTrigger size="sm" className="w-36" aria-label="漏洞排序方式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="time">按时间排序</SelectItem>
            <SelectItem value="severity">按严重度排序</SelectItem>
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`${sortPreference.field === "severity" ? "同严重度" : "全部"}漏洞时间当前${sortPreference.direction === "asc" ? "正序" : "倒序"}，点击切换排序方向`}
          onClick={() =>
            setSortPreference((current) => ({
              ...current,
              direction: current.direction === "asc" ? "desc" : "asc",
            }))
          }
        >
          {sortPreference.direction === "asc" ? (
            <ArrowUpIcon aria-hidden="true" />
          ) : (
            <ArrowDownIcon aria-hidden="true" />
          )}
          {sortPreference.field === "severity" ? "同严重度：" : ""}
          {sortPreference.direction === "asc" ? "最早优先" : "最新优先"}
        </Button>
        <form
          className="flex w-full items-center gap-2 sm:w-auto"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(search.trim());
          }}
        >
          <InputGroup className="flex-1 sm:w-72">
            <InputGroupInput
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="检索漏洞内容"
              aria-label="检索漏洞内容"
            />
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
          </InputGroup>
          <Button type="submit" size="sm" aria-label="搜索">
            搜索
          </Button>
        </form>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => setExportOpen(true)}
          aria-label="导出本任务的漏洞"
        >
          <DownloadIcon aria-hidden="true" />
          导出
        </Button>
      </div>

      {/* 导出弹窗：范围 × 格式。任务固定，所以范围只有「当前筛选 / 全部」。 */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>导出漏洞</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3 text-sm">
            <div>
              <p className="text-muted-foreground mb-1.5 text-xs">范围</p>
              <div className="flex gap-2">
                {(
                  [
                    { v: "filtered", label: "当前筛选" },
                    { v: "all", label: "本任务全部" },
                  ] as const
                ).map((o) => (
                  <Button
                    key={o.v}
                    type="button"
                    size="sm"
                    variant={exportScope === o.v ? "default" : "outline"}
                    onClick={() => setExportScope(o.v)}
                  >
                    {o.label}
                  </Button>
                ))}
              </div>
              {exportScope === "filtered" && (
                <p className="text-muted-foreground mt-1 text-xs">
                  将应用当前的严重度筛选与搜索条件。
                </p>
              )}
            </div>
            <div>
              <p className="text-muted-foreground mb-1.5 text-xs">格式</p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { v: "md-single", label: "Markdown（单文件）" },
                    { v: "md-zip", label: "Markdown（分文件 zip）" },
                    { v: "csv", label: "CSV" },
                    { v: "json", label: "JSON" },
                  ] as const
                ).map((o) => (
                  <Button
                    key={o.v}
                    type="button"
                    size="sm"
                    variant={exportFormat === o.v ? "default" : "outline"}
                    onClick={() => setExportFormat(o.v)}
                  >
                    {o.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setExportOpen(false)} disabled={exporting}>
                取消
              </Button>
              <Button size="sm" onClick={doExport} disabled={exporting}>
                {exporting && <Loader2Icon className="size-3.5 animate-spin" />}
                开始导出
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <FindingCaseList
        query={{
          task: taskId,
          severity: severity === "all" ? undefined : severity,
          query: query || undefined,
          sort: sortPreference.field,
          timeDirection: sortPreference.direction,
        }}
        contextTask={taskId}
        hasFilters={hasFilters}
        onClearFilters={clearFilters}
      />
      {[
        ...new Set(
          taskFindings
            .filter((f) => f.inherited)
            .map((f) => f.source_task_id)
            .filter((id): id is string => !!id),
        ),
      ].map((source) => (
        <div key={source}>
          <p className="mb-2 text-sm text-muted-foreground">继承任务 #{source} · 只读</p>
          <FindingCaseList
            query={{
              task: source,
              severity: severity === "all" ? undefined : severity,
              query: query || undefined,
              sort: sortPreference.field,
              timeDirection: sortPreference.direction,
            }}
            contextTask={taskId}
            readOnly
            hasFilters={hasFilters}
            onClearFilters={clearFilters}
          />
        </div>
      ))}
      <details>
        <summary className="cursor-pointer text-sm text-muted-foreground">查看原始上报列表</summary>
        <Card className="overflow-hidden py-0">
          <CardContent className="px-0">
            <div className="flex items-center border-b px-4 py-2 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1">
                漏洞（{sortPreference.field === "severity" ? "按严重度排序" : "按时间排序"}）
              </span>
              <span className="inline-flex items-center gap-1">
                <span>{sortPreference.field === "severity" ? "同严重度漏洞时间" : "漏洞时间"}</span>
                {sortPreference.direction === "asc" ? (
                  <ArrowUpIcon className="size-3.5" />
                ) : (
                  <ArrowDownIcon className="size-3.5" />
                )}
              </span>
            </div>
            {items.map((f) => (
              <Row key={f.id} f={f} contextTaskId={taskId} onStatus={onStatus} />
            ))}
            {items.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                {severity !== "all" || query
                  ? "当前筛选与搜索条件下暂无原始上报。"
                  : "本任务及直接关联任务暂无确认漏洞。"}
              </p>
            )}
          </CardContent>
        </Card>
      </details>
    </div>
  );
}
