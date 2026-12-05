/**
 * page.tsx：实时攻击态势大屏（/screen/）—— 太空星系视图。
 *
 * 每个在管任务是一颗星系，中心是一颗缓慢自转的写实星球；没有左侧项目列表，
 * 画布可拖拽/缩放，顶部指标 + 底部实时播报板。
 *
 * 数据全部来自真实接口（tasks / policyView / exploration nodes / findings），
 * 星系大小、状态、播报都随任务变化；不编造指标。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { ArrowLeftIcon, MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react";

import { DistributionBar, GradientStat, type VizTone } from "@/components/biz-viz";
import { api } from "@/lib/api";
import { auth } from "@/lib/auth";
import { cleanFindingText } from "@/lib/finding-text";
import type { ExplorationNodePage, Finding, PolicyView, Severity, Task, TaskNode } from "@/lib/types";
import { cn } from "@/lib/utils";

const SEV_TONE: Record<Severity, VizTone> = { critical: "rose", high: "red", medium: "amber", low: "slate" };
const SEV_LABEL: Record<Severity, string> = { critical: "严重", high: "高危", medium: "中危", low: "低危" };

const KIND_META: Record<string, { label: string; chip: string }> = {
  intent: { label: "意图", chip: "bg-sky-500/15 text-sky-300 border-sky-400/25" },
  fact: { label: "事实", chip: "bg-emerald-500/15 text-emerald-300 border-emerald-400/25" },
  finding: { label: "漏洞", chip: "bg-rose-500/15 text-rose-300 border-rose-400/25" },
  hint: { label: "提示", chip: "bg-violet-500/15 text-violet-300 border-violet-400/25" },
  digest: { label: "压缩", chip: "bg-teal-500/15 text-teal-300 border-teal-400/25" },
  goal: { label: "目标", chip: "bg-amber-500/15 text-amber-300 border-amber-400/25" },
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
function nodeSummary(n: TaskNode): string {
  try {
    const p = JSON.parse(n.payload || "{}") as { summary?: string; text?: string; name?: string };
    return (p.summary || p.text || p.name || "").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}
function taskLabel(t: Task): string {
  return (t.name?.trim() || t.description?.trim() || `任务 #${t.id}`).slice(0, 28);
}

type Bundle = { task: Task; policy: PolicyView | null; nodes: TaskNode[]; findings: number };

export default function ScreenPage() {
  const [ready, setReady] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [findings, setFindings] = React.useState<Finding[]>([]);
  const [bundles, setBundles] = React.useState<Bundle[]>([]);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [marqueePaused, setMarqueePaused] = React.useState(false);
  const [marqueeHover, setMarqueeHover] = React.useState(false);
  const lastBroadcastRef = React.useRef("");

  const [view, setView] = React.useState({ x: 0, y: 0, z: 1 });
  const dragRef = React.useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null);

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
          const [policy, page] = await Promise.all([
            api.policyView(task.id).catch(() => null),
            api
              .explorationNodes(task.id, { page: 1, size: 60, order: "desc" })
              .catch(() => ({ items: [] as TaskNode[] }) as ExplorationNodePage),
          ]);
          return {
            task,
            policy,
            nodes: page.items ?? [],
            findings: findings.filter((f) => String(f.task_id) === String(task.id)).length,
          } as Bundle;
        }),
      );
      if (!alive) return;
      setBundles(rows);
    };
    void load();
    const timer = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [ready, liveKey, liveTasks, findings]);

  const runningIntents = bundles.reduce(
    (n, b) => n + (b.policy?.intents ?? []).filter((i) => i.state === "running").length,
    0,
  );
  const broadcast = React.useMemo(() => {
    const rows = bundles.flatMap((b) =>
      b.nodes.filter((n) => nodeSummary(n).length > 0).map((n) => ({ node: n, task: b.task })),
    );
    return rows.sort((a, b) => tsOf(b.node.ts) - tsOf(a.node.ts)).slice(0, 16);
  }, [bundles]);

  // 新播报到达时，走马灯暂停 2.4s 让用户看清，再继续滚动。
  React.useEffect(() => {
    const head = broadcast[0] ? `${broadcast[0].task.id}:${broadcast[0].node.id}` : "";
    if (!head || head === lastBroadcastRef.current) return;
    lastBroadcastRef.current = head;
    setMarqueePaused(true);
    const t = setTimeout(() => setMarqueePaused(false), 2400);
    return () => clearTimeout(t);
  }, [broadcast]);

  const critical = findings.filter((f) => f.severity === "critical").length;
  const high = findings.filter((f) => f.severity === "high").length;
  const sevSegments = (["critical", "high", "medium", "low"] as Severity[]).map((s) => ({
    label: SEV_LABEL[s],
    value: findings.filter((f) => f.severity === s).length,
    tone: SEV_TONE[s],
  }));

  const stars = React.useMemo(() => {
    let seed = 20261205;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    return Array.from({ length: 220 }, () => ({
      x: rand() * 1600,
      y: rand() * 900,
      r: 0.4 + rand() * 1.6,
      o: 0.2 + rand() * 0.6,
      delay: rand() * 6,
    }));
  }, []);

  const selected = bundles.find((b) => b.task.id === selectedId) ?? null;
  const clock = new Date(now).toLocaleTimeString("zh-CN", { hour12: false });
  const date = new Date(now).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" });

  const resetView = () => setView({ x: 0, y: 0, z: 1 });
  const zoom = (factor: number) => setView((v) => ({ ...v, z: Math.min(2.2, Math.max(0.55, v.z * factor)) }));

  if (!ready) return null;

  return (
    <div className="text-foreground fixed inset-0 flex flex-col overflow-hidden">
      <header className="relative z-20 flex h-12 shrink-0 items-center gap-4 border-b border-white/[0.07] px-5">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="ALKAID" width={26} height={26} className="rounded-md" />
          <div>
            <div className="text-sm font-semibold tracking-[0.18em]">ALKAID</div>
            <div className="text-muted-foreground text-[9px] tracking-[0.22em]">ATTACK GALAXY</div>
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

      <div className="relative z-20 grid shrink-0 grid-cols-2 gap-2 px-3 pt-3 sm:grid-cols-4">
        <GradientStat label="在管项目" value={liveTasks.length} hint={`${runningIntents} 个意图执行中`} tone="blue" />
        <GradientStat label="播报事件" value={broadcast.length} hint="最近 16 条" tone="emerald" />
        <GradientStat label="严重漏洞" value={critical} hint={`高危 ${high} 条`} tone="rose" />
        <GradientStat label="独立发现" value={findings.length} hint="跨项目汇总" tone="violet" />
      </div>

      <div
        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden active:cursor-grabbing"
        onPointerDown={(e) => {
          dragRef.current = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          setView((v) => ({ ...v, x: d.vx + (e.clientX - d.sx) * 1.2, y: d.vy + (e.clientY - d.sy) * 1.2 }));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <svg viewBox="0 0 1600 900" className="h-full w-full" preserveAspectRatio="xMidYMid slice">
          <defs>
            <radialGradient id="nebA" cx="22%" cy="26%" r="55%">
              <stop offset="0%" stopColor="#1d4ed8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="nebB" cx="80%" cy="70%" r="55%">
              <stop offset="0%" stopColor="#7c3aed" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="nebC" cx="60%" cy="15%" r="40%">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="1600" height="900" fill="transparent" />

          <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
            {stars.map((s, i) => (
              <circle
                key={i}
                cx={s.x}
                cy={s.y}
                r={s.r}
                fill="#dbeafe"
                opacity={s.o}
                className="animate-pulse motion-reduce:animate-none"
                style={{ animationDelay: `${s.delay}s`, animationDuration: "5s" }}
              />
            ))}

            <Planet cx={800} cy={470} r={120} />

            {bundles.map((b, i) => {
              const angle = (i / Math.max(1, bundles.length)) * Math.PI * 2 - Math.PI / 2;
              const radius = 420 + (i % 2) * 80;
              const gx = 800 + Math.cos(angle) * radius;
              const gy = 470 + Math.sin(angle) * radius * 0.62;
              const running = b.task.status === "running";
              const scale = Math.min(1.3, 0.9 + b.findings * 0.002);
              const label = taskLabel(b.task);
              return (
                <g
                  key={b.task.id}
                  transform={`translate(${gx} ${gy}) scale(${scale})`}
                  className={cn("cursor-pointer transition-opacity duration-500", selectedId && selectedId !== b.task.id ? "opacity-20" : "opacity-100")}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const same = selectedId === b.task.id;
                    setSelectedId(same ? null : b.task.id);
                    if (same) {
                      resetView();
                    } else {
                      // 点进星系：把它移到画布中心并放大，其他星系淡出。
                      const z = 1.9;
                      setView({ x: 800 - gx * z, y: 470 - gy * z, z });
                    }
                  }}
                >
                  <g transform={`scale(${scale})`}>
                    <Galaxy running={running} index={i} />
                  </g>
                  <g transform={`translate(0, ${gy < 320 ? 86 : gy < 470 ? -78 : 86})`}>
                    <text x={0} y={0} fill="rgba(226,232,240,0.92)" fontSize={12} textAnchor="middle" className="select-none">
                      {label}
                    </text>
                    <text x={0} y={17} fill="rgba(148,163,184,0.8)" fontSize={9} textAnchor="middle">
                      {running ? "● 运行中" : "● 已暂停"} · {b.findings} 发现
                    </text>
                  </g>
                </g>
              );
            })}
          </g>
        </svg>

        <div className="absolute top-3 right-3 z-10 flex flex-col gap-1 rounded-lg border border-white/10 bg-card/70 p-1 backdrop-blur">
          <button type="button" onClick={() => zoom(1.15)} className="hover:bg-muted/60 rounded p-1" aria-label="放大">
            <PlusIcon className="size-4" />
          </button>
          <button type="button" onClick={() => zoom(0.87)} className="hover:bg-muted/60 rounded p-1" aria-label="缩小">
            <MinusIcon className="size-4" />
          </button>
          <button type="button" onClick={resetView} className="hover:bg-muted/60 rounded p-1" aria-label="重置视图">
            <RotateCcwIcon className="size-4" />
          </button>
        </div>
        <div className="text-muted-foreground/70 pointer-events-none absolute bottom-3 left-4 text-[10px]">
          拖拽平移 · 右上角缩放 · 点击星系查看项目
        </div>

        {selected ? (
          <div className="bg-card/85 absolute right-3 bottom-3 z-10 w-[320px] rounded-xl border border-white/10 p-3 text-xs backdrop-blur">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  selected.task.status === "running" ? "animate-pulse bg-emerald-400" : "bg-amber-400",
                )}
              />
              <span className="min-w-0 flex-1 truncate font-medium">{taskLabel(selected.task)}</span>
              <span className="text-muted-foreground font-mono text-[10px]">#{selected.task.id}</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  resetView();
                }}
                className="text-muted-foreground hover:text-foreground rounded px-1 text-[12px]"
                aria-label="返回全景"
              >
                ×
              </button>
            </div>
            <p className="text-muted-foreground mt-1 line-clamp-2">
              {cleanFindingText(
                (selected.policy?.intents ?? []).find((i) => i.state === "running")?.summary ??
                  (selected.policy?.intents ?? [])[0]?.summary ??
                  "",
              ) || "等待调度"}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <div className="bg-muted h-1 flex-1 overflow-hidden rounded-full">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400"
                  style={{
                    width: `${Math.max(
                      2,
                      Math.round(((selected.task.goals_met ?? 0) / Math.max(1, selected.task.goals_total ?? 1)) * 100),
                    )}%`,
                  }}
                />
              </div>
              <span className="text-muted-foreground tabular-nums">
                {selected.task.goals_met ?? 0}/{selected.task.goals_total ?? 0}
              </span>
            </div>
            <div className="mt-2 space-y-1 border-t border-white/[0.06] pt-2">
              {(selected.policy?.intents ?? [])
                .filter((i) => i.state === "running" || i.state === "paused")
                .slice(0, 3)
                .map((i) => (
                  <div key={i.id} className="flex items-center gap-1.5 text-[10px]">
                    <span className={cn("size-1.5 shrink-0 rounded-full", i.state === "running" ? "animate-pulse bg-emerald-400" : "bg-amber-400")} />
                    <span className="font-mono text-muted-foreground">#{i.id}</span>
                    <span className="min-w-0 flex-1 truncate" title={i.summary}>
                      {cleanFindingText(i.summary) || "—"}
                    </span>
                    <span className="text-muted-foreground shrink-0 tabular-nums">产出 {i.yields?.length ?? 0}</span>
                  </div>
                ))}
            </div>
            <div className="mt-2 space-y-1 border-t border-white/[0.06] pt-2">
              {selected.nodes.filter((n) => nodeSummary(n).length > 0).slice(0, 4).map((n) => (
                <div key={n.id} className="flex items-center gap-1.5 text-[10px]">
                  <span className={cn("shrink-0 rounded border px-1 py-0.5 text-[8px]", KIND_META[n.type]?.chip ?? "border-white/10")}>
                    {KIND_META[n.type]?.label ?? n.type}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{nodeSummary(n) || "—"}</span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">{fmtRel(tsOf(n.ts), now)}</span>
                </div>
              ))}
            </div>
            <Link
              href={`/function/tasks/detail/?id=${selected.task.id}`}
              className="text-primary mt-2 inline-block text-[10px] hover:underline"
            >
              打开任务详情 →
            </Link>
          </div>
        ) : null}
      </div>

      <footer className="relative z-20 h-[150px] shrink-0 overflow-hidden border-t border-white/[0.07] bg-card/30 backdrop-blur">
        <div className="flex items-center gap-2 px-4 pt-2 text-xs">
          <span className="size-1.5 animate-pulse rounded-full bg-sky-400" />
          <span className="font-medium">实时播报</span>
          <span className="text-muted-foreground tabular-nums">{broadcast.length}</span>
          <div className="ml-auto w-52">
            <DistributionBar segments={sevSegments} compact showLegend={false} />
          </div>
        </div>
        <div
          className="group/marquee mt-1 overflow-hidden"
          onMouseEnter={() => setMarqueeHover(true)}
          onMouseLeave={() => setMarqueeHover(false)}
        >
          <div
            className="flex w-max gap-2 px-4"
            style={{
              animation: "marquee 46s linear infinite",
              animationPlayState: marqueePaused || marqueeHover ? "paused" : "running",
            }}
          >
            {[0, 1].map((copy) => (
              <div key={copy} className="flex gap-2 pr-2" aria-hidden={copy === 1}>
                {broadcast.length === 0 ? (
                  <div className="text-muted-foreground py-6 text-xs">暂无播报</div>
                ) : (
                  broadcast.map(({ node, task }) => {
                    const meta = KIND_META[node.type] ?? { label: node.type, chip: "border-white/10 text-muted-foreground" };
                    return (
                      <div
                        key={`${copy}-${task.id}:${node.id}`}
                        className="w-[260px] shrink-0 rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-1.5 text-[10px]"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className={cn("rounded border px-1 py-0.5 text-[9px]", meta.chip)}>{meta.label}</span>
                          <span className="text-muted-foreground min-w-0 flex-1 truncate" title={taskLabel(task)}>
                            {taskLabel(task)}
                          </span>
                          <span className="text-muted-foreground/60 shrink-0 tabular-nums">
                            {fmtRel(tsOf(node.ts), now)}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 leading-relaxed">{nodeSummary(node)}</p>
                      </div>
                    );
                  })
                )}
              </div>
            ))}
          </div>
        </div>
      </footer>    </div>
  );
}

/** 写实星球：海洋、大陆、云层、大气、晨昏线、夜面城市灯。 */
function Planet({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const id = React.useId().replace(/:/g, "");
  const lights = React.useMemo(() => {
    let seed = 77;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    return Array.from({ length: 28 }, () => {
      const a = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * (r - 14);
      return { x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, s: 0.5 + rand() * 1.1 };
    });
  }, [cx, cy, r]);
  return (
    <g>
      <defs>
        <radialGradient id={`atmo-${id}`} cx="50%" cy="50%" r="50%">
          <stop offset="62%" stopColor="#38bdf8" stopOpacity="0" />
          <stop offset="88%" stopColor="#38bdf8" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`ocean-${id}`} cx="34%" cy="28%" r="78%">
          <stop offset="0%" stopColor="#57b6ff" />
          <stop offset="34%" stopColor="#1f6fd6" />
          <stop offset="68%" stopColor="#0c3f96" />
          <stop offset="100%" stopColor="#03102a" />
        </radialGradient>
        <radialGradient id={`term-${id}`} cx="34%" cy="28%" r="78%">
          <stop offset="50%" stopColor="#000" stopOpacity="0" />
          <stop offset="80%" stopColor="#000" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#000" stopOpacity="0.78" />
        </radialGradient>
        <radialGradient id={`spec-${id}`} cx="30%" cy="24%" r="26%">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`land-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#5f9e63" />
          <stop offset="45%" stopColor="#3d7a4a" />
          <stop offset="80%" stopColor="#2b5b3a" />
          <stop offset="100%" stopColor="#6d6344" />
        </linearGradient>
        <clipPath id={`clip-${id}`}>
          <circle cx={cx} cy={cy} r={r} />
        </clipPath>
        <filter id={`cloud-${id}`} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.011 0.02" numOctaves="4" seed="7" result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.78  0 0 0 0 0.9  0 0 0 0 1  0.75 0.35 0.15 -0.34 0" />
        </filter>
      </defs>
      <circle cx={cx} cy={cy} r={r * 1.35} fill={`url(#atmo-${id})`} />
      <circle cx={cx} cy={cy} r={r} fill={`url(#ocean-${id})`} />
      <g clipPath={`url(#clip-${id})`}>
        <g opacity={0.95}>
          <animateTransform attributeName="transform" type="rotate" from={`0 ${cx} ${cy}`} to={`360 ${cx} ${cy}`} dur="300s" repeatCount="indefinite" />
          <path
            d={`M ${cx - r * 0.9} ${cy - r * 0.06} C ${cx - r * 0.72} ${cy - r * 0.45}, ${cx - r * 0.28} ${cy - r * 0.5}, ${cx - r * 0.12} ${cy - r * 0.28}
                C ${cx + r * 0.04} ${cy - r * 0.06}, ${cx - r * 0.12} ${cy + r * 0.2}, ${cx - r * 0.44} ${cy + r * 0.3}
                C ${cx - r * 0.68} ${cy + r * 0.36}, ${cx - r * 0.94} ${cy + r * 0.18}, ${cx - r * 0.9} ${cy - r * 0.06} Z`}
            fill={`url(#land-${id})`}
          />
          <path
            d={`M ${cx - r * 0.12} ${cy - r * 0.82} C ${cx + r * 0.18} ${cy - r * 0.95}, ${cx + r * 0.54} ${cy - r * 0.72}, ${cx + r * 0.56} ${cy - r * 0.44}
                C ${cx + r * 0.58} ${cy - r * 0.2}, ${cx + r * 0.3} ${cy - r * 0.08}, ${cx + r * 0.14} ${cy - r * 0.24}
                C ${cx - r * 0.02} ${cy - r * 0.4}, ${cx - r * 0.2} ${cy - r * 0.64}, ${cx - r * 0.12} ${cy - r * 0.82} Z`}
            fill={`url(#land-${id})`}
          />
          <path
            d={`M ${cx + r * 0.26} ${cy + r * 0.08} C ${cx + r * 0.54} ${cy - r * 0.02}, ${cx + r * 0.88} ${cy + r * 0.18}, ${cx + r * 0.82} ${cy + r * 0.48}
                C ${cx + r * 0.76} ${cy + r * 0.76}, ${cx + r * 0.36} ${cy + r * 0.8}, ${cx + r * 0.2} ${cy + r * 0.58}
                C ${cx + r * 0.08} ${cy + r * 0.4}, ${cx + r * 0.12} ${cy + r * 0.2}, ${cx + r * 0.26} ${cy + r * 0.08} Z`}
            fill={`url(#land-${id})`}
            stroke="#123a24"
            strokeOpacity={0.35}
            strokeWidth={0.8}
          />
          {/* 极冠 */}
          <ellipse cx={cx} cy={cy - r * 0.9} rx={r * 0.4} ry={r * 0.09} fill="#eaf5ff" opacity={0.5} />
          <ellipse cx={cx} cy={cy + r * 0.92} rx={r * 0.36} ry={r * 0.08} fill="#eaf5ff" opacity={0.45} />
        </g>
        <rect x={cx - r} y={cy - r} width={r * 2} height={r * 2} filter={`url(#cloud-${id})`} opacity={0.46}>
          <animateTransform attributeName="transform" type="rotate" from={`0 ${cx} ${cy}`} to={`360 ${cx} ${cy}`} dur="180s" repeatCount="indefinite" />
        </rect>
        <g opacity={0.7}>
          {lights.map((p, i) => (
            <circle key={i} cx={p.x + r * 0.35} cy={p.y + r * 0.3} r={p.s} fill="#fbbf24" opacity={0.7}>
              <animate attributeName="opacity" values="0.15;0.8;0.15" dur={`${3 + (i % 3)}s`} repeatCount="indefinite" />
            </circle>
          ))}
        </g>
        <circle cx={cx} cy={cy} r={r} fill={`url(#term-${id})`} />
        <circle cx={cx} cy={cy} r={r} fill={`url(#spec-${id})`} />
      </g>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(125,211,252,0.28)" strokeWidth={0.8} />
      <text x={cx} y={cy + r + 26} textAnchor="middle" fill="rgba(186,230,253,0.7)" fontSize={10} letterSpacing={3}>
        ALKAID CORE
      </text>
    </g>
  );
}

/** 星系：多旋臂盘 + 尘埃带 + 星点 + 亮核，整体缓慢自转。 */
function Galaxy({ running, index }: { running: boolean; index: number }) {
  const id = React.useId().replace(/:/g, "");
  const hue = ["#7dd3fc", "#a78bfa", "#5eead4", "#fca5a5", "#fcd34d", "#93c5fd"][index % 6];
  const arms = 3;
  const stars = React.useMemo(() => {
    let seed = 31 + index * 97;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    return Array.from({ length: 70 }, () => {
      const t = rand();
      const k = Math.floor(rand() * arms);
      const a = (k / arms) * Math.PI * 2 + t * 2.4;
      const rr = 5 + t * 62;
      return { x: Math.cos(a) * rr, y: Math.sin(a) * rr * 0.42, s: 0.25 + rand() * 1.2, o: 0.2 + rand() * 0.7 };
    });
  }, [arms, index]);

  const armPath = (k: number) => {
    const pts: string[] = [];
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      const a = (k / arms) * Math.PI * 2 + t * 2.4;
      const rr = 4 + t * 64;
      pts.push(`${i === 0 ? "M" : "L"} ${(Math.cos(a) * rr).toFixed(2)} ${(Math.sin(a) * rr * 0.42).toFixed(2)}`);
    }
    return pts.join(" ");
  };

  return (
    <g>
      <defs>
        <radialGradient id={`core-${id}`}>
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="18%" stopColor={hue} stopOpacity="0.7" />
          <stop offset="55%" stopColor={hue} stopOpacity="0.16" />
          <stop offset="100%" stopColor={hue} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`arm-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={hue} stopOpacity="0.05" />
          <stop offset="55%" stopColor={hue} stopOpacity="0.45" />
          <stop offset="100%" stopColor={hue} stopOpacity="0.05" />
        </linearGradient>
      </defs>
      {running && (
        <circle r={74} fill="none" stroke={hue} strokeOpacity={0.16} className="animate-ping motion-reduce:animate-none" />
      )}
      <ellipse rx={78} ry={33} fill={`url(#core-${id})`} opacity={0.75} />
      <g
        className="animate-[spin_140s_linear_infinite] motion-reduce:animate-none"
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
      >
        {Array.from({ length: arms }).map((_, k) => (
          <path
            key={`dust-${k}`}
            d={armPath(k)}
            fill="none"
            stroke="#0b1220"
            strokeOpacity={0.55}
            strokeWidth={7}
            strokeLinecap="round"
            transform="translate(1.5 1.5)"
          />
        ))}
        {Array.from({ length: arms }).map((_, k) => (
          <path key={`arm-${k}`} d={armPath(k)} fill="none" stroke={`url(#arm-${id})`} strokeWidth={4.5} strokeLinecap="round" />
        ))}
        {stars.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.s} fill={i % 7 === 0 ? "#ffffff" : hue} opacity={s.o} />
        ))}
      </g>
      <circle r={7.5} fill={`url(#core-${id})`} />
      <circle r={2.4} fill="#fff" opacity={0.95} />
    </g>
  );
}
