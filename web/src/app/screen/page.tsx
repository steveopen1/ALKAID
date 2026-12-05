/**
 * page.tsx：实时攻击态势大屏（/screen/）。
 *
 * 定位：给汇报/值守场景用的「作战大屏」——全屏、无侧栏、自动刷新。
 * 数据全部来自现有接口（tasks / activity / findings / stats / intents），
 * 不为了好看编造指标；雷达上的脉冲点由真实事件驱动。
 *
 * 炫酷但不花哨的取舍：
 *   - 深色底 + 极淡网格/光晕，不加满屏粒子
 *   - 只用蓝/绿/琥珀三个语义色，脉冲只表示「刚刚有事件」
 *   - 大字号只给关键数字，其余保持 10–12px 的仪表密度
 */
"use client";

import * as React from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { ArrowLeftIcon, CrosshairIcon, RadarIcon, ShieldAlertIcon } from "lucide-react";

import { DistributionBar, GradientStat, ProgressRing, type VizTone } from "@/components/biz-viz";
import { auth } from "@/lib/auth";
import { api } from "@/lib/api";
import { cleanFindingText, cleanFindingTitle } from "@/lib/finding-text";
import type { Activity, Finding, Severity, Stats, Task, TaskNode } from "@/lib/types";
import { cn } from "@/lib/utils";

const SEV_TONE: Record<Severity, VizTone> = {
  critical: "rose",
  high: "red",
  medium: "amber",
  low: "slate",
};

const SEV_LABEL: Record<Severity, string> = {
  critical: "严重",
  high: "高危",
  medium: "中危",
  low: "低危",
};

function tsOf(v: string): number {
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

function fmtRel(ts: number, now: number): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return `${s}s 前`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m 前`;
  const h = Math.floor(m / 60);
  return `${h}h 前`;
}

function workerLabel(w: string): string {
  if (w === "planner") return "规划器";
  if (w === "mainagent") return "主控";
  if (w.startsWith("work#")) return `执行器 ${w.replace(/^work#/, "")}`;
  if (w.startsWith("worker")) return `执行器 ${w.replace(/^worker#?/, "")}`;
  return w;
}

function nodeSummary(n: TaskNode): string {
  try {
    const p = JSON.parse(n.payload || "{}") as { summary?: string; text?: string };
    return (p.summary || p.text || "").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

function taskLabel(t: Task): string {
  return (t.name?.trim() || t.description?.trim() || `任务 #${t.id}`).slice(0, 48);
}

type TaskRow = {
  task: Task;
  progress: number;
  intent: string;
  running: boolean;
};

export default function ScreenPage() {
  const router = useRouter();
  const [ready, setReady] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [activity, setActivity] = React.useState<Activity[]>([]);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [stats, setStats] = React.useState<Stats | null>(null);
  const [intentsByTask, setIntentsByTask] = React.useState<Record<string, TaskNode[]>>({});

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

  // 主数据：4s 一轮；页签隐藏时暂停，避免投屏机空闲时白跑。
  React.useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const [tasksResp, actResp, findingsResp, statsResp] = await Promise.all([
        api.tasks().catch(() => ({ tasks: [] as Task[] })),
        api.activity(undefined, { limit: 60 }).catch(() => ({ items: [] as Activity[] })),
        api.findings().catch(() => [] as Finding[]),
        api.stats().catch(() => null),
      ]);
      if (!alive) return;
      setTasks(tasksResp.tasks ?? []);
      setActivity(actResp.items ?? []);
      setFindings(findingsResp ?? []);
      if (statsResp) setStats(statsResp);
    };
    void load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ready]);

  const liveTasks = React.useMemo(
    () => tasks.filter((t) => t.status === "running" || t.status === "paused").slice(0, 8),
    [tasks],
  );

  // 运行中任务的目标/意图文本（每 12s 拉一次，最多 4 个任务）。
  React.useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = async () => {
      const ids = liveTasks.filter((t) => t.status === "running").slice(0, 4).map((t) => t.id);
      if (ids.length === 0) return;
      const pairs = await Promise.all(
        ids.map(async (id) => [id, await api.intents(id).catch(() => [] as TaskNode[])] as const),
      );
      if (!alive) return;
      setIntentsByTask(Object.fromEntries(pairs));
    };
    void load();
    const t = setInterval(load, 12000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ready, liveTasks]);

  const rows: TaskRow[] = liveTasks.map((task) => {
    const intents = intentsByTask[task.id] ?? [];
    const current = intents.find((i) => i.state === "running") ?? intents.find((i) => i.state === "open");
    const total = task.goals_total ?? 0;
    return {
      task,
      progress: total > 0 ? Math.round(((task.goals_met ?? 0) / total) * 100) : 0,
      intent: current ? nodeSummary(current) || "（无摘要）" : "等待调度",
      running: task.status === "running",
    };
  });

  const runningCount = tasks.filter((t) => t.status === "running").length;
  const runningIntentCount = Object.values(intentsByTask).flat().filter((i) => i.state === "running").length;
  const critical = findings.filter((f) => f.severity === "critical").length;
  const high = findings.filter((f) => f.severity === "high").length;

  const sevSegments = (["critical", "high", "medium", "low"] as Severity[]).map((s) => ({
    label: SEV_LABEL[s],
    value: findings.filter((f) => f.severity === s).length,
    tone: SEV_TONE[s],
  }));

  // 雷达脉冲：最近 24 条事件按固定黄金角分布，越新越亮。纯 CSS 定位，不引图表库。
  const blips = React.useMemo(() => {
    return activity.slice(0, 24).map((a, i) => {
      const age = Math.max(0, now - tsOf(a.ts));
      const angle = (i * 137.5 * Math.PI) / 180;
      const radius = 26 + (i % 5) * 7; // 26%–54%
      const opacity = age < 20_000 ? 0.95 : age < 120_000 ? 0.55 : 0.22;
      return {
        key: a.seq,
        x: 50 + Math.cos(angle) * radius,
        y: 50 + Math.sin(angle) * radius,
        opacity,
        tone: a.is_error ? "bg-rose-400" : a.kind === "tool_use" ? "bg-sky-300" : "bg-emerald-300",
      };
    });
  }, [activity, now]);

  const clock = new Date(now).toLocaleTimeString("zh-CN", { hour12: false });
  const date = new Date(now).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" });

  if (!ready) return null;

  return (
    <div className="bg-background text-foreground fixed inset-0 flex flex-col overflow-hidden">
      {/* 背景：极淡网格 + 两团柔光，避免纯黑显得廉价 */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.5]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(148,163,184,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.05) 1px, transparent 1px)",
          backgroundSize: "44px 44px",
        }}
      />
      <div aria-hidden className="pointer-events-none absolute -top-40 left-1/3 size-[36rem] rounded-full bg-blue-500/10 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-48 right-0 size-[32rem] rounded-full bg-emerald-500/10 blur-3xl" />

      <header className="relative flex h-16 shrink-0 items-center gap-4 border-b border-white/[0.08] px-5">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="ALKAID" width={30} height={30} className="rounded-lg" />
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

      <main className="relative grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-[minmax(280px,1fr)_minmax(0,1.6fr)_minmax(300px,1fr)]">
        {/* 左：任务矩阵 */}
        <section className="flex min-h-0 flex-col gap-3 overflow-hidden rounded-xl border border-white/[0.08] bg-card/60 p-3 backdrop-blur">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium">
              <CrosshairIcon className="size-3.5 text-sky-400" /> 任务矩阵
            </span>
            <span className="text-muted-foreground tabular-nums">
              运行 {runningCount} / 在管 {liveTasks.length}
            </span>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-auto pr-0.5">
            {rows.length === 0 ? (
              <div className="text-muted-foreground py-10 text-center text-xs">当前没有运行中的任务</div>
            ) : (
              rows.map(({ task, progress, intent, running }) => (
                <div
                  key={task.id}
                  className={cn(
                    "rounded-lg border px-3 py-2.5 transition-colors",
                    running ? "border-emerald-500/20 bg-emerald-500/[0.04]" : "border-white/[0.06] bg-white/[0.02]",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        running ? "animate-pulse bg-emerald-400" : "bg-amber-400",
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium" title={taskLabel(task)}>
                      {taskLabel(task)}
                    </span>
                    <span className="text-muted-foreground shrink-0 font-mono text-[10px]">#{task.id}</span>
                  </div>
                  <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-relaxed" title={intent}>
                    {intent}
                  </p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="bg-muted h-1 flex-1 overflow-hidden rounded-full">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400"
                        style={{ width: `${Math.max(2, progress)}%` }}
                      />
                    </div>
                    <span className="text-muted-foreground text-[10px] tabular-nums">{progress}%</span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <GradientStat label="确认发现" value={findings.length} tone="rose" />
            <GradientStat label="资产节点" value={stats?.assets ?? 0} tone="blue" />
          </div>
        </section>

        {/* 中：雷达 + 指标 */}
        <section className="flex min-h-0 flex-col gap-3">
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-white/[0.08] bg-card/50 backdrop-blur">
            <div className="relative aspect-square w-full max-w-[min(58vh,720px)]">
              {/* 同心圆 */}
              {[100, 76, 52, 28].map((pct) => (
                <div
                  key={pct}
                  className="absolute rounded-full border border-sky-400/10"
                  style={{
                    inset: `${(100 - pct) / 2}%`,
                  }}
                />
              ))}
              {/* 扫描扇 */}
              <div
                aria-hidden
                className="absolute inset-0 animate-[spin_14s_linear_infinite] rounded-full motion-reduce:animate-none"
                style={{
                  background:
                    "conic-gradient(from 0deg, transparent 0deg 300deg, rgba(56,189,248,0.20) 344deg, rgba(56,189,248,0.42) 359deg, transparent 360deg)",
                  maskImage: "radial-gradient(circle, black 68%, transparent 71%)",
                  WebkitMaskImage: "radial-gradient(circle, black 68%, transparent 71%)",
                }}
              />
              {/* 中心 */}
              <div className="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
                <span className="relative flex size-24 items-center justify-center rounded-full border border-sky-400/30 bg-sky-500/10">
                  <span className="absolute inset-0 animate-ping rounded-full border border-sky-400/20 motion-reduce:animate-none" />
                  <RadarIcon className="size-9 text-sky-300" />
                </span>
                <span className="mt-3 text-xs tracking-[0.2em] text-sky-200/80">ALKAID CORE</span>
                <span className="text-muted-foreground mt-1 text-[10px] tabular-nums">
                  {runningIntentCount} 个意图执行中
                </span>
              </div>
              {/* 事件脉冲 */}
              {blips.map((b) => (
                <span
                  key={b.key}
                  className={cn("absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full", b.tone)}
                  style={{ left: `${b.x}%`, top: `${b.y}%`, opacity: b.opacity }}
                />
              ))}
              <div className="text-muted-foreground/60 absolute right-3 bottom-2 font-mono text-[10px]">
                事件脉冲 · 最近 {Math.min(activity.length, 24)} 条
              </div>
            </div>
          </div>

          <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4">
            <GradientStat label="运行任务" value={runningCount} tone="emerald" />
            <GradientStat label="执行中意图" value={runningIntentCount} tone="blue" />
            <GradientStat label="严重漏洞" value={critical} tone="rose" />
            <GradientStat label="高危漏洞" value={high} tone="amber" />
          </div>
        </section>

        {/* 右：事件流 + 最近发现 */}
        <section className="flex min-h-0 flex-col gap-3">
          <div className="flex min-h-0 flex-[3] flex-col gap-2 overflow-hidden rounded-xl border border-white/[0.08] bg-card/60 p-3 backdrop-blur">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <span className="size-1.5 animate-pulse rounded-full bg-sky-400" /> 实时事件
              </span>
              <span className="text-muted-foreground tabular-nums">{activity.length}</span>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-white/[0.05] overflow-auto">
              {activity.slice(0, 30).map((a) => (
                <div key={a.seq} className="flex items-start gap-2 py-1.5 text-[11px]">
                  <span className="text-muted-foreground w-14 shrink-0 truncate text-[10px]">
                    {workerLabel(a.worker)}
                  </span>
                  <span className={cn("min-w-0 flex-1 line-clamp-2", a.is_error && "text-rose-300")}>
                    {a.summary || a.tool || a.kind}
                  </span>
                  <span className="text-muted-foreground/60 shrink-0 text-[10px] tabular-nums">
                    {fmtRel(tsOf(a.ts), now)}
                  </span>
                </div>
              ))}
              {activity.length === 0 && (
                <div className="text-muted-foreground py-8 text-center text-xs">暂无事件</div>
              )}
            </div>
          </div>

          <div className="flex min-h-0 flex-[2] flex-col gap-2 overflow-hidden rounded-xl border border-white/[0.08] bg-card/60 p-3 backdrop-blur">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <ShieldAlertIcon className="size-3.5 text-rose-400" /> 近期发现
              </span>
              <span className="text-muted-foreground tabular-nums">{findings.length}</span>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-white/[0.05] overflow-auto">
              {findings.slice(0, 8).map((f) => (
                <div key={f.id} className="flex items-start gap-2 py-1.5 text-[11px]">
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold",
                      f.severity === "critical" && "bg-rose-600 text-white",
                      f.severity === "high" && "bg-red-500/20 text-red-300",
                      f.severity === "medium" && "bg-amber-500/20 text-amber-300",
                      f.severity === "low" && "bg-slate-500/20 text-slate-300",
                    )}
                  >
                    {SEV_LABEL[f.severity]}
                  </span>
                  <span className="min-w-0 flex-1 line-clamp-2">{cleanFindingTitle(f.name) || cleanFindingText(f.summary)}</span>
                  <span className="text-muted-foreground/60 shrink-0 text-[10px] tabular-nums">
                    {fmtRel(tsOf(f.ts), now)}
                  </span>
                </div>
              ))}
              {findings.length === 0 && (
                <div className="text-muted-foreground py-8 text-center text-xs">暂无发现</div>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="relative flex h-14 shrink-0 items-center gap-5 border-t border-white/[0.08] px-5">
        <div className="min-w-0 flex-1">
          <DistributionBar segments={sevSegments} title="漏洞严重度构成" compact />
        </div>
        <div className="text-muted-foreground flex shrink-0 items-center gap-5 text-[11px] tabular-nums">
          <span>
            独立漏洞 <span className="text-foreground text-sm font-semibold">{findings.length}</span>
          </span>
          <span>
            资产 <span className="text-foreground text-sm font-semibold">{stats?.assets ?? 0}</span>
          </span>
          <ProgressRing
            value={tasks.length > 0 ? (runningCount / Math.max(1, liveTasks.length)) * 100 : 0}
            label="任务活跃度"
            size={56}
            stroke={5}
            tone="emerald"
          />
        </div>
      </footer>
    </div>
  );
}
