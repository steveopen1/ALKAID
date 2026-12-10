/**
 * page.tsx：交付中心「复测」页 —— 全局复测工作台。
 *
 * 原来复测是任务详情里的一个 tab，只能看单个任务；复测本质上跨任务的
 * 交付动作（哪些漏洞复测过了、哪些还没复测），所以提到交付中心，并按
 * 任务 / 公司 / 风险等级 / 关键词筛选。
 *
 * 主要函数/类型：
 *   - RetestsPage：主组件（筛选器 + 漏洞列表 + 复测面板）
 *   - findingLabel：漏洞显示名兜底
 */
"use client";

import * as React from "react";

import Link from "next/link";

import {
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  ShieldCheckIcon,
  TargetIcon,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { FindingRetestPanel } from "@/components/finding-retest-panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { SEVERITY_FILTER_OPTIONS } from "@/lib/status";
import type { Finding, FindingStats, FindingsPage, Severity } from "@/lib/types";

const PAGE_SIZE = 20;
// 与后端 db.FindingUnassignedTask 对齐：该值是「未关联 / 任务已删除」的哨兵。
const UNASSIGNED_TASK = "__unassigned__";

function findingLabel(finding: Finding) {
  return finding.name?.trim() || finding.vulnclass.trim() || "未分类";
}

export default function RetestsPage() {
  const [page, setPage] = React.useState(1);
  const [severity, setSeverity] = React.useState<"all" | Severity>("all");
  const [task, setTask] = React.useState<string>("all");
  const [company, setCompany] = React.useState<string>("all");
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [stats, setStats] = React.useState<FindingStats | null>(null);
  const [data, setData] = React.useState<FindingsPage | null>(null);
  const [selectedId, setSelectedId] = React.useState("");
  const [error, setError] = React.useState("");
  const [refreshVersion, setRefreshVersion] = React.useState(0);
  const refresh = React.useCallback(() => setRefreshVersion((v) => v + 1), []);

  // 筛选条件变化 → 回到第一页，否则会停在超出范围的页码上显示空列表。
  React.useEffect(() => {
    setPage(1);
  }, [severity, query, task, company]);

  // 下拉选项：有漏洞的任务 / 公司（带条数），只在挂载与刷新时拉一次。
  React.useEffect(() => {
    let disposed = false;
    void api
      .findingStats()
      .then((s) => {
        if (!disposed) setStats(s);
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [refreshVersion]);

  React.useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await api.findingsPage({
          page,
          pageSize: PAGE_SIZE,
          severity: severity === "all" ? undefined : severity,
          task: task === "all" ? undefined : task,
          company: company === "all" ? undefined : company,
          query: query || undefined,
          sort: "severity",
        });
        if (disposed) return;
        const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setData(result);
        setSelectedId((current) =>
          result.items.some((f) => f.id === current) ? current : (result.items[0]?.id ?? ""),
        );
        setError("");
      } catch (e) {
        if (!disposed) setError((e as Error).message);
      } finally {
        if (!disposed) timer = setTimeout(() => void load(), 5000);
      }
    }
    void refreshVersion;
    void load();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [page, refreshVersion, severity, query, task, company]);

  const loaded = data?.page === page;
  const findings = loaded ? (data?.items ?? []) : [];
  const selected = findings.find((f) => f.id === selectedId);
  const hasFilters = severity !== "all" || !!query || task !== "all" || company !== "all";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={<ShieldCheckIcon />}
        title="复测"
        description="跨任务查看漏洞复测情况：按任务、公司、风险等级筛选，选中漏洞后可直接发起复测并查看历史记录。"
      />

      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-center gap-2 py-3 text-sm text-destructive">
            {error}
            <Button variant="outline" size="sm" onClick={refresh}>
              重试
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-64 shrink-0">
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
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setQuery(search.trim())}
          aria-label="搜索"
        >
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
          <SelectTrigger size="sm" className="w-44 shrink-0">
            <SelectValue placeholder="公司" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部公司</SelectItem>
            {(stats?.companies ?? []).map((c) => (
              <SelectItem key={String(c.id)} value={String(c.id)}>
                <span className="flex w-full items-center gap-2">
                  <span className="max-w-[12rem] truncate" title={c.name}>
                    {c.name}
                  </span>
                  <span className="text-muted-foreground tabular-nums">{c.count}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={task} onValueChange={setTask}>
          <SelectTrigger size="sm" className="w-56 shrink-0">
            <SelectValue placeholder="任务" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部任务</SelectItem>
            <SelectItem value={UNASSIGNED_TASK}>未关联 / 任务已删除</SelectItem>
            {(stats?.tasks ?? []).map((t) => {
              const id = String(t.id);
              const label = t.name || t.description || `任务 #${id}（已删除）`;
              return (
                <SelectItem key={id} value={id}>
                  <span className="flex w-full items-center gap-2">
                    <span className="max-w-[14rem] truncate" title={label}>
                      {label}
                    </span>
                    <span className="text-muted-foreground tabular-nums">{t.count}</span>
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>

        {hasFilters ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setSeverity("all");
              setTask("all");
              setCompany("all");
              setSearch("");
              setQuery("");
            }}
          >
            清除筛选
          </Button>
        ) : null}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>选择漏洞{loaded ? ` · ${data?.total ?? 0}` : ""}</CardTitle>
            <CardDescription>选中后可在右侧发起复测、查看历史结论与证据。</CardDescription>
          </CardHeader>
          <CardContent className="flex max-h-[32rem] flex-col overflow-y-auto">
            {!loaded && !error ? <Skeleton className="h-24 w-full" /> : null}
            {findings.map((finding, index) => {
              return (
                <React.Fragment key={finding.id}>
                  {index > 0 ? <Separator className="my-1" /> : null}
                  <Button
                    variant={finding.id === selectedId ? "secondary" : "ghost"}
                    className="h-auto w-full shrink-0 flex-col items-start gap-2 whitespace-normal py-3 text-left"
                    aria-label={`选择漏洞：${findingLabel(finding)}`}
                    aria-pressed={finding.id === selectedId}
                    onClick={() => setSelectedId(finding.id)}
                  >
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">{findingLabel(finding)}</span>
                    <span className="flex flex-wrap items-center gap-2 text-[11px]">
                      <StatusBadge domain="severity" value={finding.severity} dot />
                      <StatusBadge domain="finding" value={finding.status} dot />
                      {finding.task_description ? (
                        <span className="max-w-[10rem] truncate text-muted-foreground" title={finding.task_description}>
                          <TargetIcon className="mr-1 inline size-3" aria-hidden="true" />
                          {finding.task_description}
                        </span>
                      ) : null}
                    </span>
                  </Button>
                </React.Fragment>
              );
            })}
            {loaded && findings.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{hasFilters ? "当前筛选暂无漏洞" : "暂无漏洞"}</EmptyTitle>
                  <EmptyDescription>
                    {hasFilters ? "请调整任务、公司、风险等级或搜索关键词。" : "任务里确认漏洞后，这里就能发起复测。"}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
          </CardContent>
          {loaded && (data?.total ?? 0) > PAGE_SIZE ? (
            <CardFooter className="justify-between gap-2">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="上一页漏洞"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="text-muted-foreground text-xs">
                第 {page} / {Math.ceil((data?.total ?? 0) / PAGE_SIZE)} 页
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="下一页漏洞"
                disabled={page * PAGE_SIZE >= (data?.total ?? 0)}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </CardFooter>
          ) : null}
        </Card>

        {selected ? (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="min-w-0 flex-1 break-words font-medium">{findingLabel(selected)}</h2>
                <div className="flex shrink-0 items-center gap-1">
                  {selected.task_id ? (
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`/function/tasks/detail?id=${selected.task_id}`}>
                        <TargetIcon /> {selected.task_description || `任务 #${selected.task_id}`}
                      </Link>
                    </Button>
                  ) : null}
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/function/findings/detail?id=${selected.finding_id || selected.id}`}>
                      漏洞详情 <ArrowUpRightIcon data-icon="inline-end" />
                    </Link>
                  </Button>
                </div>
              </div>
              <p className="line-clamp-3 text-muted-foreground text-sm [overflow-wrap:anywhere]">{selected.summary}</p>
            </div>
            <FindingRetestPanel
              key={selected.id}
              findingId={selected.finding_id || selected.id}
              findingName={findingLabel(selected)}
              onCompleted={refresh}
            />
          </div>
        ) : (
          <Card>
            <CardContent className="text-muted-foreground py-16 text-center text-sm">
              从左侧选择一条漏洞，即可发起复测并查看历史记录。
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
