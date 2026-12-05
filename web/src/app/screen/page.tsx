/**
 * page.tsx：实时攻击态势大屏（/screen/）。
 *
 * 主角是两样真实存在的东西：
 *   1. 正在执行的意图（PolicyView.intents）
 *   2. 实时播报（exploration nodes：意图/事实/漏洞/提示/压缩）
 * 把它们做成「意图作战墙 + 播报流」，而不是装饰性的雷达。
 *
 * 视觉约束：透出系统 Abyss 深空画布，玻璃面板 + 细描边，语义色只有
 * 蓝/绿/琥珀/玫红；脉冲只表示「刚刚有事件」，不做无意义的满屏动画。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { ArrowLeftIcon, RadioIcon, SparklesIcon } from "lucide-react";

import { DistributionBar, GradientStat, type VizTone } from "@/components/biz-viz";
import { api } from "@/lib/api";
import { auth } from "@/lib/auth";
import { cleanFindingText } from "@/lib/finding-text";
import type { ExplorationNodePage, Finding, PolicyView, PolicyViewIntent, Severity, Task, TaskNode } from "@/lib/types";
import { cn } from "@/lib/utils";

const SEV_TONE: Record<Severity, VizTone> = {
  critical: "rose",
  high: "red",
  medium: "amber",
  low: "slate",
};
const SEV_LABEL: Record<Severity, string> = { critical: "严重", high: "高危", medium: "中危", low: "低危" };

const KIND_META: Record<string, { label: string; chip: string }> = {
  intent: { label: "意图", chip: "bg-sky-500/15 text-sky-300 border-sky-400/25" },
  fact: { label: "事实", chip: "bg-emerald-500/15 text-emerald-300 border-emerald-400/25" },
  finding: { label: "漏洞", chip: "bg-rose-500/15 text-rose-300 border-rose-400/25" },
  hint: { label: "提示", chip: "bg-violet-500/15 text-violet-300 border-violet-400/25" },
  digest: { label: "压缩", chip: "bg-teal-500/15 text-teal-300 border-teal-400/25" },
  goal: { label: "目标", chip: "bg-amber-500/15 text-amber-300 border-amber-400/25" },
  begin: { label: "起点", chip: "bg-slate-500/15 text-slate-300 border-slate-400/25" },
};

const STATE_LABEL: Record<string, string> = {
  running: "执行中",
  open: "待领",
  paused: "已暂停",
  done: "已完成",
  blocked: "执行出错",
  exhausted: "预算耗尽",
  stopped: "已停止",
  deleted: "已删除",
};

function tsOf(v: string): number {
  return Number.isNaN(Date.parse(v)) ? 0 : Date.parse(v);
}

function fmtRel(ts: number, now: number): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return `${s}s 前`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m 前`;
  return `${Math.floor(m / 60)}h 前`;
}

function fmtElapsed(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

function nodeSummary(n: TaskNode): string {
  try {
    const p = JSON.parse(n.payload || "{}") as { summary?: string; text?: string; name?: string };
    return (p.summary || p.text || p.name || "").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

function taskLabel(t: Task): string {
  return (t.name?.trim() || t.description?.trim() || `任务 #${t.id}`).slice(0, 32);
}

type TaskBundle = { task: Task; policy: PolicyView | null; broadcast: TaskNode[] };

type IntentCard = {
  key: string;
  task: Task;
  intent: PolicyViewIntent;
  lastNode: TaskNode | null;
  yields: number;
};

export default function ScreenPage() {
  const [ready, setReady] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [bundles, setBundles] = React.useState<TaskBundle[]>([]);

  React.useEffect(() => {
    if (!auth.getToken()) {
      window.location.replace("/login");
      return;
    }
    setReady(true);
  }, []);

  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const liveTasks = React.useMemo(
    () => tasks.filter((t) => t.status === "running" || t.status === "paused").slice(0, 4),
    [tasks],
  );
  const liveKey = liveTasks.map((t) => t.id).join(",");

  React.useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const [tasksResp, findingsResp] = await Promise.all([
        api.tasks().catch(() => ({ tasks: [] as Task[] })),
        api.findings().catch(() => [] as Finding[]),
      ]);
      if (!alive) return;
      setTasks(tasksResp.tasks ?? []);
      setFindings(findingsResp ?? []);
    };
    void load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ready]);

  // 每个在管任务：意图视图 + 最近播报。最多 4 个任务，6s 一轮。
  React.useEffect(() => {
    if (!ready || !liveKey) {
      setBundles([]);
      return;
    }
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const rows = await Promise.all(
        liveTasks.map(async (task) => {
          const [policy, page] = await Promise.all([
            api.policyView(task.id).catch(() => null),
            api
              .explorationNodes(task.id, { page: 1, size: 60, order: "desc" })
              .catch(() => ({ items: [] as TaskNode[] }) as ExplorationNodePage),
          ]);
          return { task, policy, broadcast: page.items ?? [] } as TaskBundle;
        }),
      );
      if (!alive) return;
      setBundles(rows);
    };
    void load();
    const t = setInterval(load, 6000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ready, liveKey, liveTasks]);

  const intentCards: IntentCard[] = React.useMemo(() => {
    const cards: IntentCard[] = [];
    for (const b of bundles) {
      const intents = (b.policy?.intents ?? []).filter((i) => i.state === "running" || i.state === "paused");
      const pool = intents.length > 0 ? intents : (b.policy?.intents ?? []).slice(0, 2);
      for (const intent of pool) {
        cards.push({
          key: `${b.task.id}:${intent.id}`,
          task: b.task,
          intent,
          lastNode: b.broadcast.find((n) => nodeSummary(n).length > 0) ?? null,
          yields: intent.yields?.length ?? 0,
        });
      }
    }
    const rank = (c: IntentCard) => (c.intent.state === "running" ? 0 : c.intent.state === "paused" ? 1 : 2);
    return cards.sort((a, b) => rank(a) - rank(b) || tsOf(b.intent.ts) - tsOf(a.intent.ts)).slice(0, 6);
  }, [bundles]);

  const allBroadcast = React.useMemo(() => {
    const rows = bundles.flatMap((b) =>
      b.broadcast
        .filter((n) => nodeSummary(n).length > 0)
        .map((n) => ({ node: n, task: b.task })),
    );
    return rows.sort((a, b) => tsOf(b.node.ts) - tsOf(a.node.ts)).slice(0, 40);
  }, [bundles]);

  const runningIntents = intentCards.filter((c) => c.intent.state === "running").length;
  const broadcast5m = allBroadcast.filter((r) => now - tsOf(r.node.ts) < 5 * 60_000).length;
  const yieldsTotal = intentCards.reduce((n, c) => n + c.yields, 0);
  const critical = findings.filter((f) => f.severity === "critical").length;
  const high = findings.filter((f) => f.severity === "high").length;

  const sevSegments = (["critical", "high", "medium", "low"] as Severity[]).map((s) => ({
    label: SEV_LABEL[s],
    value: findings.filter((f) => f.severity === s).length,
    tone: SEV_TONE[s],
  }));

  // 播报构成：比"节奏柱"更能说明这条流里在产出什么。
  const kindSegments = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of allBroadcast) counts.set(r.node.type, (counts.get(r.node.type) ?? 0) + 1);
    const tone: Record<string, VizTone> = {
      intent: "blue",
      fact: "emerald",
      finding: "rose",
      hint: "violet",
      digest: "teal",
      goal: "amber",
      begin: "slate",
    };
    return [...counts.entries()].map(([k, v]) => ({
      label: KIND_META[k]?.label ?? k,
      value: v,
      tone: tone[k] ?? "slate",
    }));
  }, [allBroadcast]);

  const clock = new Date(now).toLocaleTimeString("zh-CN", { hour12: false });
  const date = new Date(now).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" });

  if (!ready) return null;

  return (
    <div className="text-foreground fixed inset-0 flex flex-col overflow-hidden">
      <header className="relative flex h-14 shrink-0 items-center gap-4 border-b border-white/[0.08] px-5">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="ALKAID" width={28} height={28} className="rounded-lg" />
          <div>
            <div className="text-sm font-semibold tracking-[0.18em]">ALKAID</div>
            <div className="text-muted-foreground text-[10px] tracking-[0.22em]">实时攻击态势</div>
          </div>
        </div>
        <div className="ml-2 flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1">
          <span className="size-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
          <span className="text-[10px] font-medium text-emerald-300">LIVE</span>
        </div>
        <div className="text-muted-foreground ml-auto flex items-center gap-5 text-xs tabular-nums">
          <span>{date}</span>
          <span className="text-foreground text-lg font-medium">{clock}</span>
          <Link
            href="/dashboard/"
            className="hover:bg-muted/50 flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors"
          >
            <ArrowLeftIcon className="size-3.5" />
            退出大屏
          </Link>
        </div>
      </header>

      <main className="relative grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section className="flex min-h-0 flex-col gap-3">
          <div className="grid shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-4">
            <GradientStat label="作战意图" value={intentCards.length} hint={`执行中 ${runningIntents} 条`} tone="blue" />
            <GradientStat label="播报事件" value={allBroadcast.length} hint={`最近 5 分钟 ${broadcast5m} 条`} tone="emerald" />
            <GradientStat label="意图产出" value={yieldsTotal} hint="事实 / 漏洞 / 提示" tone="violet" />
            <GradientStat label="严重发现" value={critical} hint={`高危 ${high} 条`} tone="rose" />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <SparklesIcon className="size-3.5 text-sky-400" /> 意图作战墙
              </span>
              <span className="text-muted-foreground">
                {liveTasks.length > 0 ? `${liveTasks.length} 个在管任务` : "当前没有在管任务"}
              </span>
            </div>
            <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-2.5 overflow-auto lg:grid-cols-2">
              {intentCards.length === 0 ? (
                <div className="text-muted-foreground col-span-full flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-16 text-sm">
                  <RadioIcon className="size-6 opacity-50" />
                  等待任务进入执行
                </div>
              ) : (
                intentCards.map((c) => {
                  const running = c.intent.state === "running";
                  const lastTs = c.lastNode ? tsOf(c.lastNode.ts) : 0;
                  const fresh = lastTs > 0 && now - lastTs < 10_000;
                  return (
                    <div
                      key={c.key}
                      className={cn(
                        "group relative flex flex-col overflow-hidden rounded-xl border bg-card/50 p-3 backdrop-blur transition-colors",
                        running ? "border-sky-400/25" : "border-amber-400/20",
                        fresh && "shadow-[0_0_24px_-6px_rgba(56,189,248,0.55)]",
                      )}
                    >
                      <div
                        aria-hidden
                        className="pointer-events-none absolute -top-16 -right-12 size-40 rounded-full opacity-[0.12] blur-3xl"
                        style={{ background: running ? "#38bdf8" : "#f59e0b" }}
                      />
                      <div className="text-muted-foreground relative flex items-center gap-2 text-[10px]">
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            running ? "animate-pulse bg-emerald-400" : "bg-amber-400",
                          )}
                        />
                        <span className="text-foreground text-xs font-semibold">意图 #{c.intent.id}</span>
                        <span
                          className={cn(
                            "rounded border px-1 py-0.5 font-medium",
                            running
                              ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                              : "border-amber-400/25 bg-amber-500/10 text-amber-300",
                          )}
                        >
                          {STATE_LABEL[c.intent.state] ?? c.intent.state}
                        </span>
                        <span className="truncate" title={taskLabel(c.task)}>
                          {taskLabel(c.task)}
                        </span>
                        <span className="ml-auto shrink-0 tabular-nums" title="意图创建于">
                          {fmtElapsed(now - tsOf(c.intent.ts))}
                        </span>
                      </div>

                      <p className="relative mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed" title={c.intent.summary}>
                        {cleanFindingText(c.intent.summary) || "（无摘要）"}
                      </p>

                      <div className="relative mt-auto grid grid-cols-3 gap-1.5 pt-2 text-[10px]">
                        <div className="rounded-md border border-white/[0.05] bg-white/[0.02] px-1.5 py-1">
                          <div className="text-muted-foreground">产出</div>
                          <div className="text-sm font-semibold tabular-nums text-emerald-300">{c.yields}</div>
                        </div>
                        <div className="rounded-md border border-white/[0.05] bg-white/[0.02] px-1.5 py-1">
                          <div className="text-muted-foreground">关联资产</div>
                          <div className="text-sm font-semibold tabular-nums text-sky-300">{c.intent.asset_ids.length}</div>
                        </div>
                        <div className="rounded-md border border-white/[0.05] bg-white/[0.02] px-1.5 py-1">
                          <div className="text-muted-foreground">空转</div>
                          <div className={cn("text-sm font-semibold", c.intent.dry_run ? "text-amber-300" : "text-muted-foreground")}>
                            {c.intent.dry_run ? "是" : "否"}
                          </div>
                        </div>
                      </div>

                      {c.lastNode ? (
                        <div className="text-muted-foreground/80 relative mt-2 flex items-center gap-1.5 truncate text-[10px]">
                          <span className="shrink-0 rounded border border-white/10 px-1">
                            {KIND_META[c.lastNode.type]?.label ?? c.lastNode.type}
                          </span>
                          <span className="truncate" title={nodeSummary(c.lastNode)}>
                            {nodeSummary(c.lastNode) || "—"}
                          </span>
                          <span className="ml-auto shrink-0 tabular-nums">{fmtRel(lastTs, now)}</span>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="shrink-0 rounded-xl border border-white/[0.08] bg-card/45 px-3 py-2.5 backdrop-blur-sm">
            <DistributionBar segments={kindSegments} title="播报构成" compact />
          </div>
        </section>

        <section className="flex min-h-0 flex-col gap-3">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-card/55 backdrop-blur">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <span className="size-1.5 animate-pulse rounded-full bg-sky-400" /> 实时播报
              </span>
              <span className="text-muted-foreground tabular-nums">{allBroadcast.length}</span>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-white/[0.05] overflow-auto">
              {allBroadcast.length === 0 ? (
                <div className="text-muted-foreground py-12 text-center text-xs">暂无播报</div>
              ) : (
                allBroadcast.map(({ node, task }) => {
                  const meta = KIND_META[node.type] ?? { label: node.type, chip: "border-white/10 text-muted-foreground" };
                  const age = now - tsOf(node.ts);
                  return (
                    <div key={`${task.id}:${node.id}`} className="px-3 py-1.5 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className={cn("rounded border px-1 py-0.5 text-[9px] font-medium", meta.chip)}>{meta.label}</span>
                        <span className="text-muted-foreground min-w-0 flex-1 truncate text-[10px]" title={taskLabel(task)}>
                          {taskLabel(task)}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 text-[10px] tabular-nums",
                            age < 10_000 ? "text-emerald-300" : "text-muted-foreground/70",
                          )}
                        >
                          {fmtRel(tsOf(node.ts), now)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 leading-relaxed">{nodeSummary(node) || "—"}</p>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="shrink-0 rounded-xl border border-white/[0.08] bg-card/55 p-3 backdrop-blur">
            <DistributionBar segments={sevSegments} title="漏洞严重度构成" compact />
            <div className="text-muted-foreground mt-2 flex items-center justify-between text-[10px]">
              <span>独立漏洞 {findings.length}</span>
              <span>
                严重 <span className="text-rose-300">{critical}</span> · 高危 <span className="text-orange-300">{high}</span>
              </span>
            </div>
          </div>
        </section>
      </main>

      <footer className="text-muted-foreground relative flex h-10 shrink-0 items-center gap-4 border-t border-white/[0.08] px-5 text-[10px]">
        <span className="tracking-[0.2em]">ALKAID · 实时攻击态势</span>
        <span className="tabular-nums">
          在管任务 {liveTasks.length} · 作战意图 {intentCards.length} · 播报 {allBroadcast.length}
        </span>
        <span className="ml-auto">
          {findings.length} 个独立漏洞 · {critical} 严重
        </span>
      </footer>
    </div>
  );
}
