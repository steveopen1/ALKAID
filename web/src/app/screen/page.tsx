/**
 * page.tsx：实时攻击态势大屏（/screen/）。
 *
 * 参考商业 Agent 可观测性产品（LangSmith / Langfuse / CrewAI）的形态：
 *   左：运行队列（任务状态、进度、意图）
 *   中：Trace 瀑布（工具调用 + 意图/事实/漏洞节点按时间对齐，带错误标记）
 *   右：实时播报 + 本次运行的 token / 缓存命中 / 工具错误率
 * 大屏不是装饰画：每一行都来自 /tasks、/commands、/exploration/*、/llm/records。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { ArrowLeftIcon, CpuIcon, RadioIcon, WaypointsIcon } from "lucide-react";

import { DistributionBar, GradientStat, type VizTone } from "@/components/biz-viz";
import { api } from "@/lib/api";
import { auth } from "@/lib/auth";
import { cleanFindingText } from "@/lib/finding-text";
import type {
  CommandRecord,
  Edge,
  ExplorationNodePage,
  Finding,
  ModelTokenStat,
  PolicyView,
  PolicyViewIntent,
  Severity,
  Task,
  TaskNode,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const SEV_TONE: Record<Severity, VizTone> = { critical: "rose", high: "red", medium: "amber", low: "slate" };
const SEV_LABEL: Record<Severity, string> = { critical: "严重", high: "高危", medium: "中危", low: "低危" };

const KIND_META: Record<string, { label: string; chip: string; bar: string }> = {
  intent: { label: "意图", chip: "bg-sky-500/15 text-sky-300 border-sky-400/25", bar: "bg-sky-400/80" },
  fact: { label: "事实", chip: "bg-emerald-500/15 text-emerald-300 border-emerald-400/25", bar: "bg-emerald-400/80" },
  finding: { label: "漏洞", chip: "bg-rose-500/15 text-rose-300 border-rose-400/25", bar: "bg-rose-400/90" },
  hint: { label: "提示", chip: "bg-violet-500/15 text-violet-300 border-violet-400/25", bar: "bg-violet-400/80" },
  digest: { label: "压缩", chip: "bg-teal-500/15 text-teal-300 border-teal-400/25", bar: "bg-teal-400/80" },
  goal: { label: "目标", chip: "bg-amber-500/15 text-amber-300 border-amber-400/25", bar: "bg-amber-400/80" },
  begin: { label: "起点", chip: "bg-slate-500/15 text-slate-300 border-slate-400/25", bar: "bg-slate-400/70" },
  tool: { label: "工具", chip: "bg-cyan-500/15 text-cyan-300 border-cyan-400/25", bar: "bg-cyan-400/80" },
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
function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(n);
}
function nodeSummary(n: TaskNode): string {
  try {
    const p = JSON.parse(n.payload || "{}") as { summary?: string; text?: string; name?: string };
    return (p.summary || p.text || p.name || "").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}
function commandPreview(raw: string): string {
  try {
    const o = JSON.parse(raw) as { command?: string };
    return (o?.command ?? JSON.stringify(o)).replace(/\s+/g, " ").trim();
  } catch {
    return raw.replace(/\s+/g, " ").trim();
  }
}
function taskLabel(t: Task): string {
  return (t.name?.trim() || t.description?.trim() || `任务 #${t.id}`).slice(0, 30);
}

type TaskBundle = { task: Task; policy: PolicyView | null; nodes: TaskNode[]; edges: Edge[]; tokens: ModelTokenStat[] };
type TraceEvent = { key: string; ts: number; kind: string; title: string; detail: string; error?: boolean };

export default function ScreenPage() {
  const [ready, setReady] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [bundles, setBundles] = React.useState<TaskBundle[]>([]);
  const [selectedId, setSelectedId] = React.useState<string>("");
  const [commands, setCommands] = React.useState<CommandRecord[]>([]);
  const [commandTotal, setCommandTotal] = React.useState(0);
  const [centerMode, setCenterMode] = React.useState<"graph" | "trace">("graph");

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
    () => tasks.filter((t) => t.status === "running" || t.status === "paused").slice(0, 6),
    [tasks],
  );
  const liveKey = liveTasks.map((t) => t.id).join(",");

  React.useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const [t, f] = await Promise.all([
        api.tasks().catch(() => ({ tasks: [] as Task[] })),
        api.findings().catch(() => [] as Finding[]),
      ]);
      if (!alive) return;
      setTasks(t.tasks ?? []);
      setFindings(f ?? []);
    };
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [ready]);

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
          const [policy, page, tok] = await Promise.all([
            api.policyView(task.id).catch(() => null),
            api
              .explorationNodes(task.id, { page: 1, size: 60, order: "desc" })
              .catch(() => ({ items: [] as TaskNode[] }) as ExplorationNodePage),
            api.tokensByModel(task.id).catch(() => ({ models: [] as ModelTokenStat[] })),
          ]);
          return { task, policy, nodes: page.items ?? [], edges: page.edges ?? [], tokens: tok.models ?? [] } as TaskBundle;
        }),
      );
      if (!alive) return;
      setBundles(rows);
      setSelectedId((cur) => (rows.some((r) => r.task.id === cur) ? cur : (rows[0]?.task.id ?? "")));
    };
    void load();
    const timer = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [ready, liveKey, liveTasks]);

  const selected = bundles.find((b) => b.task.id === selectedId) ?? bundles[0] ?? null;

  React.useEffect(() => {
    if (!ready || !selectedId) {
      setCommands([]);
      setCommandTotal(0);
      return;
    }
    let alive = true;
    const load = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      api
        .commands({ task: selectedId, page: 0, size: 80 })
        .then((r) => {
          if (!alive) return;
          setCommands(r.commands ?? []);
          setCommandTotal(r.total ?? 0);
        })
        .catch(() => {});
    };
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [ready, selectedId]);

  const trace = React.useMemo<TraceEvent[]>(() => {
    if (!selected) return [];
    const evs: TraceEvent[] = [];
    for (const c of commands) {
      evs.push({
        key: `cmd-${c.id}`,
        ts: tsOf(c.created_at),
        kind: "tool",
        title: c.tool || "tool",
        detail: commandPreview(c.command),
        error: c.is_error,
      });
    }
    for (const n of selected.nodes) {
      const meta = KIND_META[n.type];
      if (!meta) continue;
      evs.push({
        key: `node-${n.id}`,
        ts: tsOf(n.ts),
        kind: n.type,
        title: meta.label,
        detail: nodeSummary(n) || `${STATE_LABEL[n.state] ?? n.state}`,
      });
    }
    return evs.sort((a, b) => a.ts - b.ts).slice(-36);
  }, [selected, commands]);

  const runningIntents = bundles.reduce(
    (n, b) => n + (b.policy?.intents ?? []).filter((i) => i.state === "running").length,
    0,
  );
  const broadcast = React.useMemo(() => {
    const rows = bundles.flatMap((b) => b.nodes.filter((n) => nodeSummary(n).length > 0));
    return rows.sort((a, b) => tsOf(b.ts) - tsOf(a.ts)).slice(0, 40);
  }, [bundles]);

  const critical = findings.filter((f) => f.severity === "critical").length;
  const high = findings.filter((f) => f.severity === "high").length;
  const sevSegments = (["critical", "high", "medium", "low"] as Severity[]).map((s) => ({
    label: SEV_LABEL[s],
    value: findings.filter((f) => f.severity === s).length,
    tone: SEV_TONE[s],
  }));

  const selTokens = (selected?.tokens ?? []).reduce(
    (acc, m) => ({
      input: acc.input + (m.input_tokens ?? 0),
      output: acc.output + (m.output_tokens ?? 0),
      cacheRead: acc.cacheRead + (m.cache_read_tokens ?? 0),
      cacheWrite: acc.cacheWrite + (m.cache_write_tokens ?? 0),
      calls: acc.calls + (m.calls ?? 0),
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 },
  );
  const denom = selTokens.input + selTokens.cacheRead + selTokens.cacheWrite;
  const cacheHit = denom > 0 ? Math.round((selTokens.cacheRead / denom) * 100) : 0;
  const toolErrors = commands.filter((c) => c.is_error).length;
  const toolErrorRate = commands.length > 0 ? Math.round((toolErrors / commands.length) * 100) : 0;

  const intentChips: PolicyViewIntent[] = (selected?.policy?.intents ?? [])
    .filter((i) => i.state === "running" || i.state === "paused")
    .slice(0, 3);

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
            <div className="text-muted-foreground text-[10px] tracking-[0.22em]">AGENT OPS · 实时作战</div>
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

      <main className="relative grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-[290px_minmax(0,1fr)_360px]">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-card/45 backdrop-blur">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2 text-xs">
            <span className="font-medium">运行队列</span>
            <span className="text-muted-foreground tabular-nums">{liveTasks.length}</span>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-auto p-2">
            {liveTasks.length === 0 ? (
              <div className="text-muted-foreground py-10 text-center text-xs">暂无在管任务</div>
            ) : (
              bundles.map((b) => {
                const active = b.task.id === selected?.task.id;
                const running = b.task.status === "running";
                const total = b.task.goals_total ?? 0;
                const pct = total > 0 ? Math.round(((b.task.goals_met ?? 0) / total) * 100) : 0;
                const current =
                  (b.policy?.intents ?? []).find((i) => i.state === "running") ??
                  (b.policy?.intents ?? []).find((i) => i.state === "paused");
                return (
                  <button
                    key={b.task.id}
                    type="button"
                    onClick={() => setSelectedId(b.task.id)}
                    className={cn(
                      "w-full rounded-lg border px-2.5 py-2 text-left transition-colors",
                      active ? "border-sky-400/40 bg-sky-500/[0.08]" : "border-white/[0.06] hover:bg-white/[0.03]",
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={cn("size-1.5 shrink-0 rounded-full", running ? "animate-pulse bg-emerald-400" : "bg-amber-400")} />
                      <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{taskLabel(b.task)}</span>
                      <span className="text-muted-foreground font-mono text-[9px]">#{b.task.id}</span>
                    </div>
                    <p className="text-muted-foreground mt-1 line-clamp-1 text-[10px]">
                      {current ? cleanFindingText(current.summary) || "（无摘要）" : "等待调度"}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400" style={{ width: `${Math.max(2, pct)}%` }} />
                      </div>
                      <span className="text-muted-foreground text-[9px] tabular-nums">{pct}%</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-white/[0.06] p-2">
            <GradientStat label="严重发现" value={critical} tone="rose" />
            <GradientStat label="高危" value={high} tone="amber" />
          </div>
        </section>

        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-card/45 backdrop-blur">
          <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] px-3 py-2">
            <WaypointsIcon className="size-3.5 text-sky-400" />
            <span className="text-xs font-medium">执行轨迹</span>
            {selected ? (
              <>
                <span className="text-muted-foreground min-w-0 max-w-[260px] truncate text-[11px]">{taskLabel(selected.task)}</span>
                <span
                  className={cn(
                    "rounded border px-1.5 py-0.5 text-[9px] font-medium",
                    selected.task.status === "running"
                      ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                      : "border-amber-400/25 bg-amber-500/10 text-amber-300",
                  )}
                >
                  {selected.task.status === "running" ? "执行中" : "已暂停"}
                </span>
              </>
            ) : null}
            <span className="text-muted-foreground ml-auto text-[10px] tabular-nums">
              {commands.length} 工具 · {selected?.nodes.length ?? 0} 节点
            </span>
            <div className="inline-flex rounded-md border border-white/10 p-0.5">
              {(
                [
                  { v: "graph", label: "攻击图" },
                  { v: "trace", label: "执行轨迹" },
                ] as const
              ).map(({ v, label }) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setCenterMode(v)}
                  className={cn(
                    "rounded px-2 py-0.5 text-[10px] font-medium transition-colors",
                    centerMode === v ? "bg-sky-500/20 text-sky-200" : "text-muted-foreground hover:bg-white/[0.04]",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {intentChips.length > 0 ? (
            <div className="flex gap-1.5 overflow-x-auto px-3 pt-2">
              {intentChips.map((i) => (
                <div key={i.id} className="min-w-[220px] max-w-[320px] shrink-0 rounded-md border border-white/[0.07] bg-white/[0.025] px-2 py-1.5">
                  <div className="flex items-center gap-1.5 text-[9px]">
                    <span className={cn("size-1.5 rounded-full", i.state === "running" ? "animate-pulse bg-emerald-400" : "bg-amber-400")} />
                    <span className="text-foreground font-medium">意图 #{i.id}</span>
                    <span className="text-muted-foreground">{STATE_LABEL[i.state] ?? i.state}</span>
                    <span className="text-muted-foreground ml-auto tabular-nums">产出 {i.yields?.length ?? 0}</span>
                  </div>
                  <p className="text-muted-foreground mt-0.5 line-clamp-1 text-[10px]">{cleanFindingText(i.summary) || "（无摘要）"}</p>
                </div>
              ))}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-hidden">
            {centerMode === "graph" ? (
              selected && selected.nodes.length > 0 ? (
                <AttackGraph nodes={selected.nodes} edges={selected.edges} now={now} />
              ) : (
                <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-xs">
                  <RadioIcon className="size-6 opacity-40" />
                  该任务还没有可展示的链路
                </div>
              )
            ) : trace.length === 0 ? (
              <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-xs">
                <RadioIcon className="size-6 opacity-40" />
                该任务还没有可展示的执行记录
              </div>
            ) : (
              <div className="h-full overflow-auto px-1 py-1">
                <TraceWaterfall events={trace} />
              </div>
            )}
          </div>
        </section>

        <section className="flex min-h-0 flex-col gap-3">
          <div className="grid shrink-0 grid-cols-2 gap-2">
            <GradientStat label="工具调用" value={commands.length} hint={`总 ${commandTotal} 次`} tone="blue" />
            <GradientStat label="工具错误率" value={`${toolErrorRate}%`} hint={`失败 ${toolErrors} 次`} tone={toolErrorRate > 10 ? "rose" : "emerald"} />
            <GradientStat label="Token" value={fmtTok(selTokens.input + selTokens.output)} hint={`${selTokens.calls} 次调用`} tone="amber" />
            <GradientStat label="缓存命中" value={`${cacheHit}%`} hint={`读 ${fmtTok(selTokens.cacheRead)}`} tone="violet" />
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-card/50 backdrop-blur">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <span className="size-1.5 animate-pulse rounded-full bg-sky-400" /> 实时播报
              </span>
              <span className="text-muted-foreground tabular-nums">{broadcast.length}</span>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-white/[0.05] overflow-auto">
              {broadcast.length === 0 ? (
                <div className="text-muted-foreground py-10 text-center text-xs">暂无播报</div>
              ) : (
                broadcast.map((n) => {
                  const meta = KIND_META[n.type] ?? { label: n.type, chip: "border-white/10 text-muted-foreground" };
                  return (
                    <div key={n.id} className="px-3 py-1.5 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className={cn("rounded border px-1 py-0.5 text-[9px] font-medium", meta.chip)}>{meta.label}</span>
                        <span className={cn("ml-auto shrink-0 text-[10px] tabular-nums", now - tsOf(n.ts) < 10_000 ? "text-emerald-300" : "text-muted-foreground/70")}>
                          {fmtRel(tsOf(n.ts), now)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 leading-relaxed">{nodeSummary(n)}</p>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="shrink-0 rounded-xl border border-white/[0.08] bg-card/50 p-3 backdrop-blur">
            <DistributionBar segments={sevSegments} title="漏洞严重度构成" compact />
          </div>
        </section>
      </main>

      <footer className="text-muted-foreground relative flex h-10 shrink-0 items-center gap-4 border-t border-white/[0.08] px-5 text-[10px]">
        <span className="inline-flex items-center gap-1 tracking-[0.18em]">
          <CpuIcon className="size-3" /> ALKAID · AGENT OPS
        </span>
        <span className="tabular-nums">
          在管 {liveTasks.length} · 执行中意图 {runningIntents} · 工具 {commandTotal} · 播报 {broadcast.length}
        </span>
        <span className="ml-auto tabular-nums">
          {findings.length} 漏洞 · {critical} 严重 · {high} 高危
        </span>
      </footer>
    </div>
  );
}

/** AttackGraph：任务核心 → 目标/意图 → 事实/漏洞 的攻击链路图。
 *  用真实边连接；120 秒内有更新的节点带脉冲光环，边缓慢流动。 */
function AttackGraph({ nodes, edges, now }: { nodes: TaskNode[]; edges: Edge[]; now: number }) {
  const W = 1000;
  const H = 620;
  const cx = W / 2;
  const cy = H / 2;
  const pick = (t: string, n: number) =>
    nodes
      .filter((x) => x.type === t)
      .sort((a, b) => tsOf(b.ts) - tsOf(a.ts))
      .slice(0, n);
  const goals = pick("goal", 3);
  const intents = pick("intent", 8);
  const facts = pick("fact", 14);
  const findings = pick("finding", 8);
  const hints = pick("hint", 5);
  const digests = pick("digest", 4);

  const pos = new Map<string, { x: number; y: number }>();
  pos.set("__core", { x: cx, y: cy });
  goals.forEach((n, i) => {
    const a = -Math.PI / 2 + (i - (goals.length - 1) / 2) * 0.35;
    pos.set(n.id, { x: cx + Math.cos(a) * 78, y: cy + Math.sin(a) * 60 });
  });
  intents.forEach((n, i) => {
    const a = (i / Math.max(1, intents.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(n.id, { x: cx + Math.cos(a) * 168, y: cy + Math.sin(a) * 128 });
  });
  const outer = [...findings, ...facts, ...hints, ...digests];
  outer.forEach((n, i) => {
    const a = (i / Math.max(1, outer.length)) * Math.PI * 2 - Math.PI / 2 + 0.12;
    pos.set(n.id, { x: cx + Math.cos(a) * 300, y: cy + Math.sin(a) * 220 });
  });

  const realEdges = edges.filter((e) => pos.has(e.src) && pos.has(e.dst));
  const linked = new Set(realEdges.flatMap((e) => [e.src, e.dst]));
  const synthetic: { src: string; dst: string; rel: string }[] = [];
  for (const n of [...goals, ...intents, ...outer]) {
    if (!linked.has(n.id)) synthetic.push({ src: "__core", dst: n.id, rel: "derived" });
  }

  const color = (k: string) => {
    switch (k) {
      case "goal": return "#d9b96a";
      case "intent": return "#81a7ff";
      case "fact": return "#7cbf80";
      case "finding": return "#e06a62";
      case "hint": return "#a78bfa";
      case "digest": return "#5eead4";
      default: return "#94a3b8";
    }
  };
  const fresh = (n: TaskNode) => now - tsOf(n.ts) < 120_000;

  return (
    <div className="relative h-full w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full">
        <defs>
          <radialGradient id="coreGlow">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
          </radialGradient>
          <filter id="nodeGlow" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="4" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {[110, 190, 300].map((r) => (
          <ellipse key={r} cx={cx} cy={cy} rx={r} ry={r * 0.73} fill="none" stroke="rgba(148,163,184,0.08)" />
        ))}
        <circle cx={cx} cy={cy} r={120} fill="url(#coreGlow)" />
        {[...realEdges, ...synthetic].map((e, i) => {
          const a = pos.get(e.src) ?? pos.get("__core")!;
          const b = pos.get(e.dst)!;
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="rgba(129,167,255,0.3)"
              strokeWidth={0.9}
              strokeDasharray="3 5"
              className="animate-[dash_24s_linear_infinite]"
            />
          );
        })}
        <g>
          <circle cx={cx} cy={cy} r={22} fill="rgba(56,189,248,0.12)" stroke="rgba(56,189,248,0.55)" strokeWidth={1.2} filter="url(#nodeGlow)" />
          <circle cx={cx} cy={cy} r={34} fill="none" stroke="rgba(56,189,248,0.18)" className="animate-ping motion-reduce:animate-none" />
          <text x={cx} y={cy + 38} textAnchor="middle" fill="rgba(186,230,253,0.9)" fontSize={10} letterSpacing={2}>
            ATTACK CORE
          </text>
        </g>
        {[...goals, ...intents, ...outer].map((n) => {
          const p = pos.get(n.id);
          if (!p) return null;
          const c = color(n.type);
          const r = n.type === "intent" ? 9 : n.type === "goal" ? 8 : n.type === "finding" ? 6 : 4.5;
          const full = nodeSummary(n);
          const label = full.length > 16 ? `${full.slice(0, 16)}…` : full;
          const showLabel = n.type === "intent" || n.type === "goal";
          return (
            <g key={n.id}>
              {fresh(n) && (
                <circle cx={p.x} cy={p.y} r={r + 7} fill="none" stroke={c} strokeOpacity={0.5} className="animate-ping motion-reduce:animate-none" />
              )}
              <circle cx={p.x} cy={p.y} r={r + 6} fill={c} opacity={0.12} />
              <circle cx={p.x} cy={p.y} r={r} fill={c} filter={fresh(n) ? "url(#nodeGlow)" : undefined} />
              {showLabel && (
                <text x={p.x} y={p.y + r + 13} textAnchor="middle" fill="rgba(226,232,240,0.85)" fontSize={9}>
                  {label || KIND_META[n.type]?.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="text-muted-foreground/70 absolute bottom-2 left-3 flex items-center gap-3 font-mono text-[9px]">
        <span>目标 {goals.length}</span>
        <span>意图 {intents.length}</span>
        <span>事实 {facts.length}</span>
        <span>漏洞 {findings.length}</span>
        <span className="ml-2 inline-flex items-center gap-1">
          <span className="size-1.5 animate-pulse rounded-full bg-sky-400" /> 120s 内更新
        </span>
      </div>
    </div>
  );
}

/** Trace 瀑布：每行一个事件，右侧按时间偏移画持续时间条。 */
function TraceWaterfall({ events }: { events: TraceEvent[] }) {
  const first = events[0]?.ts ?? 0;
  const last = events[events.length - 1]?.ts ?? 0;
  const span = Math.max(1, last - first);
  return (
    <div className="flex flex-col">
      {events.map((e, i) => {
        const meta = KIND_META[e.kind] ?? KIND_META.tool;
        const next = events[i + 1]?.ts ?? last + span * 0.04;
        const left = ((e.ts - first) / span) * 100;
        const width = Math.max(2, ((next - e.ts) / span) * 100);
        return (
          <div key={e.key} className="hover:bg-muted/20 grid grid-cols-[54px_46px_minmax(0,1fr)] items-start gap-2 rounded px-2 py-[3px] text-[10px]">
            <span className="text-muted-foreground/70 pt-0.5 tabular-nums">
              {new Date(e.ts).toLocaleTimeString("zh-CN", { hour12: false })}
            </span>
            <span className={cn("mt-0.5 w-fit rounded border px-1 py-0.5 text-center text-[9px] font-medium", meta.chip)}>
              {meta.label}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className={cn("shrink-0 font-mono", e.error ? "text-rose-300" : "text-foreground/90")}>{e.title}</span>
                <span className="text-muted-foreground/80 min-w-0 flex-1 truncate" title={e.detail}>
                  {e.detail}
                </span>
                {e.error ? <span className="shrink-0 text-[9px] text-rose-400">失败</span> : null}
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.04]">
                <div
                  className={cn("h-full rounded-full", e.error ? "bg-rose-400/90" : meta.bar)}
                  style={{ marginLeft: `${Math.min(96, left)}%`, width: `${Math.min(100 - left, width)}%` }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
