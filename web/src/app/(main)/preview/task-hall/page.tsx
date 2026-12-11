/**
 * page.tsx：任务大厅 · 五种改版方案预览（仅用于选型，不接后端）。
 *
 * 背景：现有任务大厅是「筛选条 + 表格 + 行内操作」，与上游 artex 视觉高度一致。
 * 这次要的是"看不出是 artex"—— 所以五个方案在**信息结构**上就彼此不同，
 * 而不是只换配色：
 *   A 指挥卡：卡片矩阵 + 进度环，适合"一眼看哪几个任务在烧资源"；
 *   B 泳道看板：按状态分列，适合"排队多不多、卡在哪一列"；
 *   C 时间轴：每行一条泳道，用刻度表达意图推进节奏；
 *   D 数据台账：极密表格 + 客户分组，适合"几十个任务一起管"；
 *   E 作战大屏：深色面板 + 实时流，适合投屏/值班。
 *
 * 数据是硬编码的样例（真实字段名与 Task DTO 对齐，便于后续接线）。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowUpRightIcon,
  BotIcon,
  ClockIcon,
  CrosshairIcon,
  GaugeIcon,
  HistoryIcon,
  LayersIcon,
  PauseIcon,
  PlayIcon,
  RadarIcon,
  ShieldCheckIcon,
  TimerIcon,
  UsersIcon,
  ZapIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import TasksPageLive from "@/app/(main)/function/tasks/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

// ───────────────────────── 样例数据（字段对齐 Task DTO）─────────────────────────

type Sample = {
  id: string;
  name: string;
  company: string;
  status: "running" | "queued" | "paused" | "done";
  progress: number; // 0-100
  intentsDone: number;
  intentsTotal: number;
  findings: { critical: number; high: number; medium: number; low: number };
  workers: number;
  runMin: number; // 已运行分钟
  owner: string;
  updated: string;
};

const SAMPLES: Sample[] = [
  {
    id: "30",
    name: "无锡市太湖新城资产经营管理有限公司",
    company: "太湖新城",
    status: "done",
    progress: 100,
    intentsDone: 118,
    intentsTotal: 118,
    findings: { critical: 2, high: 5, medium: 9, low: 6 },
    workers: 3,
    runMin: 412,
    owner: "ALKAID",
    updated: "2 小时前",
  },
  {
    id: "31",
    name: "江苏某三甲医院互联网医院平台",
    company: "汇华强盛",
    status: "running",
    progress: 62,
    intentsDone: 74,
    intentsTotal: 120,
    findings: { critical: 3, high: 8, medium: 12, low: 4 },
    workers: 3,
    runMin: 186,
    owner: "ALKAID",
    updated: "刚刚",
  },
  {
    id: "32",
    name: "汇华强盛药品供应链管理系统",
    company: "汇华强盛",
    status: "running",
    progress: 41,
    intentsDone: 39,
    intentsTotal: 96,
    findings: { critical: 1, high: 6, medium: 7, low: 9 },
    workers: 2,
    runMin: 92,
    owner: "ALKAID",
    updated: "12 秒前",
  },
  {
    id: "33",
    name: "无锡市行政审批局政务门户（复测）",
    company: "政务云",
    status: "queued",
    progress: 0,
    intentsDone: 0,
    intentsTotal: 48,
    findings: { critical: 0, high: 0, medium: 0, low: 0 },
    workers: 0,
    runMin: 0,
    owner: "ALKAID",
    updated: "排队 6 分钟",
  },
  {
    id: "29",
    name: "某园区物联网平台 InfluxDB 与 Nacos",
    company: "物联网",
    status: "paused",
    progress: 55,
    intentsDone: 41,
    intentsTotal: 74,
    findings: { critical: 1, high: 3, medium: 5, low: 3 },
    workers: 1,
    runMin: 233,
    owner: "ARTEX",
    updated: "暂停 21 分钟",
  },
  {
    id: "28",
    name: "某集团 ERP 与泛微 OA 联合边界",
    company: "集团总部",
    status: "done",
    progress: 100,
    intentsDone: 156,
    intentsTotal: 156,
    findings: { critical: 4, high: 11, medium: 14, low: 8 },
    workers: 4,
    runMin: 601,
    owner: "ALKAID",
    updated: "昨天",
  },
];

const statusMeta: Record<Sample["status"], { label: string; ring: string; text: string; bar: string; dot: string }> = {
  running: { label: "执行中", ring: "ring-emerald-500/30", text: "text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500", dot: "bg-emerald-500" },
  queued: { label: "排队中", ring: "ring-amber-500/30", text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500", dot: "bg-amber-500" },
  paused: { label: "已暂停", ring: "ring-slate-400/30", text: "text-slate-500 dark:text-slate-400", bar: "bg-slate-400", dot: "bg-slate-400" },
  done: { label: "已交付", ring: "ring-sky-500/25", text: "text-sky-600 dark:text-sky-400", bar: "bg-sky-500", dot: "bg-sky-500" },
};

const totalFindings = (f: Sample["findings"]) => f.critical + f.high + f.medium + f.low;

// ───────────────────────── 方案 A：指挥卡 ─────────────────────────

function SchemeA() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { k: "在办任务", v: "24", s: "执行中 3 · 排队 2", tone: "text-foreground" },
          { k: "本周新增漏洞", v: "137", s: "严重 9 · 高危 33", tone: "text-rose-600 dark:text-rose-400" },
          { k: "引擎占用", v: "6/12", s: "worker 槽位", tone: "text-emerald-600 dark:text-emerald-400" },
          { k: "平均闭环", v: "6.4h", s: "较上周 -18%", tone: "text-sky-600 dark:text-sky-400" },
        ].map((x) => (
          <div key={x.k} className="rounded-xl border bg-card px-4 py-3">
            <p className="text-[11px] tracking-wide text-muted-foreground">{x.k}</p>
            <p className={cn("mt-0.5 text-2xl font-semibold tabular-nums", x.tone)}>{x.v}</p>
            <p className="text-[11px] text-muted-foreground">{x.s}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {SAMPLES.map((t) => {
          const m = statusMeta[t.status];
          return (
            <Card key={t.id} className="group relative gap-0 overflow-hidden py-0">
              <span className={cn("absolute inset-y-0 left-0 w-1", m.bar)} aria-hidden />
              <CardContent className="flex flex-col gap-3 py-4 pl-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={t.name}>
                      {t.name}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {t.company} · #{t.id} · {t.owner}
                    </p>
                  </div>
                  <Badge variant="outline" className={cn("shrink-0 gap-1 border-transparent bg-muted", m.text)}>
                    <span className={cn("size-1.5 rounded-full", m.dot, t.status === "running" && "animate-pulse")} />
                    {m.label}
                  </Badge>
                </div>

                <div className="flex items-center gap-3">
                  <div className="relative size-14 shrink-0">
                    <svg viewBox="0 0 36 36" className="size-14 -rotate-90">
                      <circle cx="18" cy="18" r="15.5" fill="none" strokeWidth="3" className="stroke-muted" />
                      <circle
                        cx="18"
                        cy="18"
                        r="15.5"
                        fill="none"
                        strokeWidth="3"
                        strokeLinecap="round"
                        className={cn("transition-all", t.status === "running" ? "stroke-emerald-500" : t.status === "done" ? "stroke-sky-500" : t.status === "paused" ? "stroke-slate-400" : "stroke-amber-500")}
                        strokeDasharray={`${(t.progress / 100) * 97.4} 97.4`}
                      />
                    </svg>
                    <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold tabular-nums">
                      {t.progress}%
                    </span>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>意图推进</span>
                      <span className="tabular-nums text-foreground">
                        {t.intentsDone}/{t.intentsTotal}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>漏洞</span>
                      <span className="flex items-center gap-1.5 tabular-nums text-foreground">
                        <span className="text-rose-600 dark:text-rose-400">{t.findings.critical}</span>
                        <span className="text-orange-600 dark:text-orange-400">{t.findings.high}</span>
                        <span className="text-amber-600 dark:text-amber-400">{t.findings.medium}</span>
                        <span className="text-sky-600 dark:text-sky-400">{t.findings.low}</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>资源</span>
                      <span className="tabular-nums text-foreground">
                        {t.workers} worker · {Math.floor(t.runMin / 60)}h{t.runMin % 60}m
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t pt-2.5">
                  <span className="text-[11px] text-muted-foreground">{t.updated}</span>
                  <div className="flex gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]">
                      <PauseIcon className="size-3" />
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" asChild>
                      <Link href={`/function/tasks/detail?id=${t.id}`}>打开</Link>
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────── 方案 B：泳道看板 ─────────────────────────

function SchemeB() {
  const cols: { key: Sample["status"]; title: string; hint: string }[] = [
    { key: "queued", title: "排队", hint: "等待 worker 槽位" },
    { key: "running", title: "执行中", hint: "占用引擎资源" },
    { key: "paused", title: "受阻 / 暂停", hint: "需人工介入" },
    { key: "done", title: "已交付", hint: "报告已出" },
  ];
  return (
    <div className="grid gap-3 lg:grid-cols-4">
      {cols.map((c) => {
        const rows = SAMPLES.filter((t) => t.status === c.key);
        const m = statusMeta[c.key];
        return (
          <div key={c.key} className="flex flex-col gap-2 rounded-xl border bg-muted/30 p-2">
            <div className="flex items-center justify-between px-1.5 py-1">
              <div className="flex items-center gap-1.5">
                <span className={cn("size-1.5 rounded-full", m.dot)} />
                <span className="text-xs font-semibold">{c.title}</span>
                <span className="rounded bg-background px-1.5 text-[10px] tabular-nums text-muted-foreground">
                  {rows.length}
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground">{c.hint}</span>
            </div>
            {rows.map((t) => (
              <Card key={t.id} className="gap-0 py-0 shadow-none">
                <CardContent className="space-y-2 py-2.5">
                  <p className="line-clamp-2 text-xs leading-snug" title={t.name}>
                    {t.name}
                  </p>
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>{t.company}</span>
                    <span className="tabular-nums">{t.intentsDone}/{t.intentsTotal} 意图</span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-muted">
                    <div className={cn("h-full", m.bar)} style={{ width: `${t.progress}%` }} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      <UsersIcon className="size-3" />
                      {t.workers}
                    </span>
                    <span className="flex items-center gap-1.5 text-[10px] tabular-nums">
                      <span className="text-rose-600 dark:text-rose-400">{t.findings.critical}</span>
                      <span className="text-orange-600 dark:text-orange-400">{t.findings.high}</span>
                      <span className="text-amber-600 dark:text-amber-400">{t.findings.medium}</span>
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
            {rows.length === 0 ? (
              <div className="rounded-lg border border-dashed py-6 text-center text-[10px] text-muted-foreground">
                空
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────── 方案 C：意图时间轴 ─────────────────────────

function SchemeC() {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-3 border-b bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
        <span className="w-[44%]">任务 / 客户</span>
        <span className="flex-1">意图推进节奏（每一格 = 5 个意图）</span>
        <span className="w-24 text-right">结论</span>
      </div>
      {SAMPLES.map((t) => {
        const m = statusMeta[t.status];
        const cells = Math.ceil(t.intentsTotal / 5);
        const doneCells = Math.floor(t.intentsDone / 5);
        return (
          <div key={t.id} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0 hover:bg-muted/30">
            <div className="flex w-[44%] min-w-0 items-center gap-2.5">
              <span className={cn("h-9 w-1 shrink-0 rounded-full", m.bar)} />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium" title={t.name}>
                  {t.name}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {t.company} · #{t.id} · {m.label} · {t.updated}
                </p>
              </div>
            </div>
            <div className="flex min-w-0 flex-1 items-center gap-0.5">
              {Array.from({ length: Math.min(cells, 40) }).map((_, i) => (
                <span
                  key={i}
                  className={cn(
                    "h-2.5 flex-1 rounded-[1px]",
                    i < doneCells ? m.bar : t.status === "running" && i === doneCells ? cn(m.bar, "animate-pulse opacity-60") : "bg-muted",
                  )}
                />
              ))}
              <span className="ml-2 shrink-0 text-[10px] tabular-nums text-muted-foreground">
                {t.progress}%
              </span>
            </div>
            <div className="flex w-24 shrink-0 items-center justify-end gap-1.5 text-[11px] tabular-nums">
              <span className="text-rose-600 dark:text-rose-400">{t.findings.critical}</span>
              <span className="text-orange-600 dark:text-orange-400">{t.findings.high}</span>
              <span className="text-amber-600 dark:text-amber-400">{t.findings.medium}</span>
              <Button size="sm" variant="ghost" className="h-6 px-1.5" asChild>
                <Link href={`/function/tasks/detail?id=${t.id}`}>
                  <ArrowUpRightIcon className="size-3" />
                </Link>
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────── 方案 D：客户分组台账 ─────────────────────────

function SchemeD() {
  const groups = React.useMemo(() => {
    const g = new Map<string, Sample[]>();
    for (const t of SAMPLES) {
      const arr = g.get(t.company) ?? [];
      arr.push(t);
      g.set(t.company, arr);
    }
    return [...g.entries()];
  }, []);
  return (
    <div className="overflow-hidden rounded-lg border bg-card text-xs">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-muted/60 text-[10px] uppercase tracking-wide text-muted-foreground backdrop-blur">
          <tr>
            <th className="px-3 py-2 text-left font-medium">任务</th>
            <th className="px-2 py-2 text-left font-medium">状态</th>
            <th className="px-2 py-2 text-right font-medium">意图</th>
            <th className="px-2 py-2 text-left font-medium">进度</th>
            <th className="px-2 py-2 text-right font-medium">严重</th>
            <th className="px-2 py-2 text-right font-medium">高</th>
            <th className="px-2 py-2 text-right font-medium">中</th>
            <th className="px-2 py-2 text-right font-medium">低</th>
            <th className="px-2 py-2 text-right font-medium">worker</th>
            <th className="px-2 py-2 text-right font-medium">时长</th>
            <th className="px-3 py-2 text-right font-medium">更新</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(([company, rows]) => (
            <React.Fragment key={company}>
              <tr className="bg-muted/25">
                <td colSpan={11} className="px-3 py-1.5 text-[11px] font-semibold">
                  {company}
                  <span className="ml-2 font-normal text-muted-foreground">{rows.length} 个任务</span>
                </td>
              </tr>
              {rows.map((t) => {
                const m = statusMeta[t.status];
                return (
                  <tr key={t.id} className="group border-t border-border/60 hover:bg-sky-500/5">
                    <td className="max-w-[22rem] px-3 py-1.5">
                      <Link href={`/function/tasks/detail?id=${t.id}`} className="block truncate hover:text-primary" title={t.name}>
                        {t.name}
                      </Link>
                    </td>
                    <td className="px-2 py-1.5">
                      <span className={cn("inline-flex items-center gap-1 text-[11px]", m.text)}>
                        <span className={cn("size-1.5 rounded-full", m.dot)} />
                        {m.label}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                      {t.intentsDone}/{t.intentsTotal}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <div className="h-1 w-16 overflow-hidden rounded-full bg-muted">
                          <div className={cn("h-full", m.bar)} style={{ width: `${t.progress}%` }} />
                        </div>
                        <span className="w-7 text-right tabular-nums text-[10px] text-muted-foreground">{t.progress}%</span>
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-rose-600 dark:text-rose-400">{t.findings.critical || "–"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-orange-600 dark:text-orange-400">{t.findings.high || "–"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-amber-600 dark:text-amber-400">{t.findings.medium || "–"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{t.findings.low || "–"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{t.workers}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                      {t.runMin ? `${Math.floor(t.runMin / 60)}h${t.runMin % 60}m` : "–"}
                    </td>
                    <td className="px-3 py-1.5 text-right text-[10px] text-muted-foreground">{t.updated}</td>
                  </tr>
                );
              })}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────── 方案 E：作战大屏（深色）─────────────────────────

function SchemeE() {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#070b14] p-4 text-slate-200 shadow-2xl">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <RadarIcon className="size-4 text-cyan-400" />
          <span className="text-sm font-semibold tracking-wide">任务作战态势</span>
          <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
            <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
            实时
          </span>
        </div>
        <div className="flex gap-4 text-[10px] text-slate-400">
          <span>引擎槽位 6/12</span>
          <span>今日意图 412</span>
          <span>漏洞 137</span>
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-[1.15fr_1fr]">
        <div className="space-y-1.5">
          {SAMPLES.slice(0, 5).map((t) => {
            const m = statusMeta[t.status];
            return (
              <div
                key={t.id}
                className="flex items-center gap-3 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 transition-colors hover:border-cyan-400/30 hover:bg-cyan-400/[0.06]"
              >
                <span className={cn("h-8 w-0.5 rounded-full", m.bar)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-slate-100">{t.name}</p>
                  <p className="text-[10px] text-slate-500">
                    {t.company} · {m.label} · {t.workers} worker
                  </p>
                </div>
                <div className="w-24 shrink-0">
                  <div className="h-1 overflow-hidden rounded-full bg-white/10">
                    <div className={cn("h-full", m.bar)} style={{ width: `${t.progress}%` }} />
                  </div>
                </div>
                <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-cyan-300">{t.progress}%</span>
              </div>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { k: "严重", v: 11, c: "text-rose-400", b: "from-rose-500/20" },
            { k: "高危", v: 33, c: "text-orange-400", b: "from-orange-500/20" },
            { k: "中危", v: 47, c: "text-amber-300", b: "from-amber-500/20" },
            { k: "低危", v: 46, c: "text-sky-300", b: "from-sky-500/20" },
          ].map((x) => (
            <div key={x.k} className={cn("rounded-lg border border-white/5 bg-gradient-to-br to-transparent p-3", x.b)}>
              <p className="text-[10px] text-slate-400">{x.k}</p>
              <p className={cn("text-xl font-semibold tabular-nums", x.c)}>{x.v}</p>
            </div>
          ))}
          <div className="col-span-2 space-y-1 rounded-lg border border-white/5 bg-white/[0.03] p-3">
            <p className="text-[10px] text-slate-400">最近事件</p>
            {[
              ["12s", "任务 32 · 意图已放行 4 条", "text-emerald-300"],
              ["41s", "任务 31 · 新增高危漏洞：未授权 API", "text-orange-300"],
              ["2m", "任务 33 · 排队中（等待槽位）", "text-amber-300"],
            ].map(([t, msg, c]) => (
              <p key={t} className="flex gap-2 text-[10px] text-slate-400">
                <span className="w-7 shrink-0 tabular-nums text-slate-600">{t}</span>
                <span className={cn("truncate", c)}>{msg}</span>
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── 页面：方案切换 ─────────────────────────

const SCHEMES = [
  {
    id: "now",
    title: "现状（当前版）",
    note: "当前线上任务大厅：筛选条 + 表格 + 行内操作；作为比对基线（就是现在 /function/tasks 的真实页面）",
    icon: <HistoryIcon className="size-3.5" />,
  },
  { id: "A", title: "指挥卡", note: "卡片矩阵 + 进度环；扫一眼就知道哪几个任务在烧资源、产出了多少", icon: <GaugeIcon className="size-3.5" /> },
  { id: "B", title: "泳道看板", note: "按状态分列；排队积压与卡点一眼可见，适合每天开工先看", icon: <LayersIcon className="size-3.5" /> },
  { id: "C", title: "意图时间轴", note: "每行一条泳道，格子表达意图推进节奏；适合复盘节奏与停滞", icon: <ActivityIcon className="size-3.5" /> },
  { id: "D", title: "客户台账", note: "极密表格 + 客户分组；几十个任务同时管时的信息密度最优", icon: <CrosshairIcon className="size-3.5" /> },
  { id: "E", title: "作战大屏", note: "深色面板 + 实时事件流；投屏/值班室场景，最不像上游", icon: <RadarIcon className="size-3.5" /> },
] as const;

export default function TaskHallPreviewPage() {
  const [cur, setCur] = React.useState<string>("A");
  const meta = SCHEMES.find((s) => s.id === cur)!;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <ZapIcon className="size-4 text-amber-500" />
            任务大厅 · 改版方案预览
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            五种信息结构（不是换色）：当前 {meta.id} · {meta.title} — {meta.note}
          </p>
        </div>
        <Tabs value={cur} onValueChange={setCur}>
          <TabsList>
            {SCHEMES.map((s) => (
              <TabsTrigger key={s.id} value={s.id} className="gap-1.5">
                {s.icon}
                {s.id} · {s.title}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {/* 统一筛选条：五种方案共用，说明"筛选区不重做、只重做主体" */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
        <span className="rounded bg-background px-2 py-1">全部状态</span>
        <span className="rounded bg-background px-2 py-1">全部客户</span>
        <span className="rounded bg-background px-2 py-1">全部分类</span>
        <span className="rounded bg-background px-2 py-1">按最近活动</span>
        <span className="ml-auto flex items-center gap-3">
          <span className="flex items-center gap-1">
            <TimerIcon className="size-3" /> 24 个任务
          </span>
          <span className="flex items-center gap-1">
            <BotIcon className="size-3" /> 3 执行中
          </span>
        </span>
      </div>

      {/* 现状：直接渲染线上任务大厅的真实组件（不是重画的近似版），
          这样"改版前后"比对的是同一份筛选/操作逻辑，只是版式不同。 */}
      {cur === "now" ? (
        <div className="min-h-0 min-w-0 flex-1 overflow-auto rounded-lg border bg-background">
          <TasksPageLive />
        </div>
      ) : null}

      {cur === "A" ? <SchemeA /> : null}
      {cur === "B" ? <SchemeB /> : null}
      {cur === "C" ? <SchemeC /> : null}
      {cur === "D" ? <SchemeD /> : null}
      {cur === "E" ? <SchemeE /> : null}

      <div className="rounded-lg border border-dashed px-3 py-2 text-[11px] text-muted-foreground">
        说明：本页仅为选型预览（数据为样例，不接后端）。选定方案后我再把它接上真实数据、筛选与操作，并替换现有任务大厅。
      </div>
    </div>
  );
}
