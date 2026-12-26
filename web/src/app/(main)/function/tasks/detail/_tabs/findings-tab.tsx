/**
 * findings-tab.tsx：任务发现面板，分页列出漏洞发现并支持状态流转与排序偏好记忆。
 * 主要函数/类型：
 *   - FindingsTab：发现列表主组件（加载、排序、分页）。
 */
"use client";

import * as React from "react";

import { ArrowDownIcon, ArrowUpIcon, DownloadIcon, Loader2Icon, SearchIcon } from "lucide-react";
import { toast } from "sonner";

import { FindingCaseList } from "@/components/finding-case-list";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import type { FindingSortField } from "@/lib/finding-severity";
import { useStoredSortPreference } from "@/lib/sort-preference";
import { SEVERITY_FILTER_OPTIONS } from "@/lib/status";
import type { Finding, Severity } from "@/lib/types";

const FINDING_SORT_FIELDS: readonly FindingSortField[] = ["time", "severity"];
const FINDING_SORT_PREFERENCE_KEY = "alkaid_task_findings_sort";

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

  // Discover inherited sources before filtering; finding-cases owns folder matching.
  const taskFindings = findings.filter((f) => f.task_id === taskId || f.inherited);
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

    </div>
  );
}
