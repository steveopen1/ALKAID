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

import { ArrowLeftIcon } from "lucide-react";

import { DistributionBar, type VizTone } from "@/components/biz-viz";
import { GalaxyField, type GalaxyItem } from "@/components/galaxy-field";
import { SpaceCard, SpaceStat } from "@/components/space-panel";
import { api } from "@/lib/api";
import { auth } from "@/lib/auth";
import { cleanFindingText } from "@/lib/finding-text";
import type { ExplorationNodePage, Finding, PolicyView, Severity, Task, TaskNode } from "@/lib/types";
import { cn } from "@/lib/utils";

const SEV_TONE: Record<Severity, VizTone> = { critical: "rose", high: "red", medium: "amber", low: "slate" };
const SEV_LABEL: Record<Severity, string> = { critical: "严重", high: "高危", medium: "中危", low: "低危" };

/** 播报/节点类型 → 展示名 + 发光色（与星系同一套语义色）。 */
const KIND_META: Record<string, { label: string; color: string }> = {
  intent: { label: "意图", color: "#7dd3fc" },
  fact: { label: "事实", color: "#5eead4" },
  finding: { label: "漏洞", color: "#fda4af" },
  hint: { label: "提示", color: "#c4b5fd" },
  digest: { label: "压缩", color: "#5eead4" },
  goal: { label: "目标", color: "#fcd34d" },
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
    const p = JSON.parse(n.payload ?? "{}") as { summary?: string; text?: string; name?: string };
    return (p.summary ?? p.text ?? p.name ?? "").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}
function taskLabel(t: Task): string {
  const label = t.name?.trim() || t.description.trim();
  return (label || `任务 #${t.id}`).slice(0, 28);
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

  // 大屏始终使用深空主题：它不跟随控制台的浅色偏好，保证投屏时不会出现白底。
  React.useEffect(() => {
    const root = document.documentElement;
    const had = root.classList.contains("dark");
    const prevMode = root.getAttribute("data-theme-mode");
    // 同时改 data-theme-mode：PreferencesStoreProvider 会按该属性重新解析主题，
    // 只加 .dark 会被它在挂载时按「跟随系统」覆盖掉。
    root.setAttribute("data-theme-mode", "dark");
    root.classList.add("dark");
    return () => {
      if (prevMode === null) root.removeAttribute("data-theme-mode");
      else root.setAttribute("data-theme-mode", prevMode);
      if (!had) root.classList.remove("dark");
    };
  }, []);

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

  const liveTasks = React.useMemo(() => tasks.filter((t) => t.status === "running" || t.status === "paused"), [tasks]);
  // 星系代表「已有项目」：运行/暂停/完成都上星图，最多 8 个避免拥挤。
  const galaxyTasks = React.useMemo(() => tasks.slice(0, 10), [tasks]);
  const liveKey = galaxyTasks.map((t) => t.id).join(",");

  React.useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const [t, f] = await Promise.all([
        api.tasksPage({ page: 1, limit: 200 }).catch(() => ({ tasks: [] as Task[] })),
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
        galaxyTasks.map(async (task) => {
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
  }, [ready, liveKey, galaxyTasks, findings]);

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

  // ---- 项目规模分 -------------------------------------------------------
  //
  // 星系大小必须反映项目体量，否则十颗一样大的球看不出"哪个项目更重"。
  // 用五个真实指标加权，再取对数压缩（各指标量级差异很大：资产几十个、
  // 发现几百条，不压缩会被单一指标主导）：
  //   资产 35% · 运行时长 25% · 意图 15% · 事实 15% · 发现 10%
  // 结果归一到 0..1，所有项目中最小的约 0.05、最大的 1.0。
  const galaxyItems: GalaxyItem[] = React.useMemo(() => {
    const raw = galaxyTasks.map((t) => {
      const bundle = bundles.find((b) => b.task.id === t.id);
      const assets = Object.values(bundle?.policy?.assets ?? {}).filter(Boolean) as string[];
      const intents = (bundle?.policy?.intents ?? []).length;
      const runningList = (bundle?.policy?.intents ?? []).filter((x) => x.state === "running");
      const running = runningList.length;
      // 运行中意图的价值分：用于把「哪条方向最值钱」映射到行星亮度/轨道。
      // 后端尚未评分时 score 为 undefined，这里过滤掉，前端会按中性值渲染。
      const intentScores = runningList
        .map((x) => x.score)
        .filter((v): v is number => typeof v === "number")
        .sort((a, b) => b - a);
      const facts = (bundle?.nodes ?? []).length;
      const findingCount = findings.filter((f) => String(f.task_id) === String(t.id)).length;
      // run_seconds 是后端算的有效运行时长；未结束的任务也已有累计值。
      const hours = Math.max(0, (t.run_seconds ?? 0) / 3600);
      return { t, bundle, assets, intents, running, facts, findingCount, hours, intentScores };
    });

    const lg = (v: number, base: number) => Math.log10(1 + Math.max(0, v)) / Math.log10(1 + base);
    const scores = raw.map(
      (r) =>
        lg(r.assets.length, 40) * 0.35 +
        lg(r.hours, 48) * 0.25 +
        lg(r.intents, 30) * 0.15 +
        lg(r.facts, 200) * 0.15 +
        lg(r.findingCount, 80) * 0.1,
    );
    const max = Math.max(...scores, 0.0001);

    return raw.map((r, i) => ({
      id: r.t.id,
      label: taskLabel(r.t),
      status: r.t.status,
      findings: r.findingCount,
      hue: [
        "#7dd3fc",
        "#a78bfa",
        "#5eead4",
        "#fca5a5",
        "#fcd34d",
        "#93c5fd",
        "#f0abfc",
        "#86efac",
        "#fda4af",
        "#c4b5fd",
      ][i % 10],
      assets: r.assets,
      running: r.running,
      intentScores: r.intentScores,
      // 下限 0.06：再小的项目也要看得见；上限 1.0。
      scale: Math.max(0.06, scores[i] / max),
      stats: {
        assets: r.assets.length,
        intents: r.intents,
        facts: r.facts,
        findings: r.findingCount,
        hours: Math.round(r.hours * 10) / 10,
      },
    }));
  }, [galaxyTasks, findings, bundles]);

  const selected = bundles.find((b) => b.task.id === selectedId) ?? null;
  const clock = new Date(now).toLocaleTimeString("zh-CN", { hour12: false });
  const date = new Date(now).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" });

  if (!ready) return null;

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden text-foreground">
      <header className="relative z-20 flex h-12 shrink-0 items-center gap-4 px-5">
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px"
          style={{ background: "linear-gradient(90deg, transparent, rgba(125,211,252,0.22), transparent)" }}
        />
        <div className="flex items-center gap-2.5">
          {/* biome-ignore lint/performance/noImgElement: 静态导出下不做图片优化，直接用原始 logo */}
          <img src="/logo.png" alt="ALKAID" width={26} height={26} className="rounded-md" />
          <div>
            <div className="font-semibold text-sm tracking-[0.18em]">ALKAID</div>
            <div className="text-[9px] text-muted-foreground tracking-[0.22em]">ATTACK GALAXY</div>
          </div>
        </div>
        <div
          className="ml-2 flex items-center gap-2 rounded-full px-2.5 py-1"
          style={{ background: "rgba(52,211,153,0.09)", boxShadow: "inset 0 0 0 1px rgba(52,211,153,0.18)" }}
        >
          <span className="size-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
          <span className="font-medium text-[10px] text-emerald-300">LIVE</span>
        </div>
        <div className="ml-auto flex items-center gap-5 text-muted-foreground text-xs tabular-nums">
          <span>{date}</span>
          <span className="font-medium text-foreground text-lg">{clock}</span>
          <Link
            href="/dashboard/"
            className="flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors hover:bg-muted/50"
          >
            <ArrowLeftIcon className="size-3.5" />
            退出大屏
          </Link>
        </div>
      </header>
      <div className="relative z-20 grid shrink-0 grid-cols-2 gap-x-2 gap-y-1 px-3 pt-2 sm:grid-cols-4">
        <SpaceStat
          label="已有项目"
          value={tasks.length}
          hint={`在管 ${liveTasks.length} · 执行中 ${runningIntents} 意图`}
          tone="blue"
        />
        <SpaceStat label="播报事件" value={broadcast.length} hint="最近 16 条" tone="emerald" />
        <SpaceStat label="严重漏洞" value={critical} hint={`高危 ${high} 条`} tone="rose" />
        <SpaceStat label="独立发现" value={findings.length} hint="跨项目汇总" tone="violet" />
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <GalaxyField items={galaxyItems} selectedId={selectedId} onSelect={setSelectedId} />

        <div className="pointer-events-none absolute bottom-3 left-4 z-10 text-[10px] text-muted-foreground/70">
          拖拽旋转 · 滚轮缩放 · 点击星系查看项目
        </div>

        {selected ? (
          <SpaceCard glow="blue" className="absolute right-3 bottom-3 z-10 w-[320px] p-3 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  selected.task.status === "running" ? "animate-pulse bg-emerald-400" : "bg-amber-400",
                )}
              />
              <span className="min-w-0 flex-1 truncate font-medium">{taskLabel(selected.task)}</span>
              <span className="font-mono text-[10px] text-muted-foreground">#{selected.task.id}</span>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded px-1 text-[12px] text-muted-foreground hover:text-foreground"
                aria-label="返回全景"
              >
                ×
              </button>
            </div>
            <div className="mt-1.5 flex items-center gap-3 text-[10px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-sky-300/80" />
                {Object.keys(selected.policy?.assets ?? {}).length} 行星·资产
              </span>
              <span className="flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-rose-400/80" />
                {(selected.policy?.intents ?? []).filter((i) => i.state === "running").length} 战位·运行中
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-muted-foreground">
              {cleanFindingText(
                (selected.policy?.intents ?? []).find((i) => i.state === "running")?.summary ??
                  (selected.policy?.intents ?? [])[0]?.summary ??
                  "",
              ) || "等待调度"}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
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
            <div
              className="mt-2 space-y-1 pt-2"
              style={{
                background: "linear-gradient(90deg, rgba(125,211,252,0.14), transparent) top / 100% 1px no-repeat",
              }}
            >
              {(selected.policy?.intents ?? [])
                .filter((i) => i.state === "running" || i.state === "paused")
                .slice(0, 3)
                .map((i) => (
                  <div key={i.id} className="flex items-center gap-1.5 text-[10px]">
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        i.state === "running" ? "animate-pulse bg-emerald-400" : "bg-amber-400",
                      )}
                    />
                    <span className="font-mono text-muted-foreground">#{i.id}</span>
                    <span className="min-w-0 flex-1 truncate" title={i.summary}>
                      {cleanFindingText(i.summary) || "—"}
                    </span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">产出 {i.yields?.length ?? 0}</span>
                  </div>
                ))}
            </div>
            <div
              className="mt-2 space-y-1 pt-2"
              style={{
                background: "linear-gradient(90deg, rgba(125,211,252,0.14), transparent) top / 100% 1px no-repeat",
              }}
            >
              {selected.nodes
                .filter((n) => nodeSummary(n).length > 0)
                .slice(0, 4)
                .map((n) => (
                  <div key={n.id} className="flex items-center gap-1.5 text-[10px]">
                    <span
                      className="shrink-0 rounded px-1 py-0.5 text-[8px]"
                      style={{
                        background: `${KIND_META[n.type]?.color ?? "#94a3b8"}1a`,
                        color: KIND_META[n.type]?.color ?? "#94a3b8",
                      }}
                    >
                      {KIND_META[n.type]?.label ?? n.type}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{nodeSummary(n)}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">{fmtRel(tsOf(n.ts), now)}</span>
                  </div>
                ))}
            </div>
            <Link
              href={`/function/tasks/detail/?id=${selected.task.id}`}
              className="mt-2 inline-block text-[10px] text-link hover:underline"
            >
              打开任务详情 →
            </Link>
          </SpaceCard>
        ) : null}
      </div>
      {/* 底部播报：不再使用任何卡片底色。
          之前每条播报都是一个带渐变底的圆角矩形，在深空背景上会显出一块块
          边界，和上方星系割裂。现在完全透明，只靠「类型色标 + 竖分隔光带」
          区分条目，背景是同一片星空，视觉上自然连成一体。 */}
      <footer className="relative z-20 h-[150px] shrink-0 overflow-hidden">
        {/* 底部渐隐：星空在画布下沿自然淡入深空，而不是突然切到纯黑 */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-24"
          style={{ background: "linear-gradient(180deg, transparent, rgba(4,7,14,0.55) 65%, rgba(4,7,14,0.8))" }}
        />
        <div className="flex items-center gap-2 px-4 pt-1.5">
          <span className="size-1.5 animate-pulse rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]" />
          <span className="font-medium">实时播报</span>
          <span className="font-mono text-[10px] text-slate-500 tabular-nums">{broadcast.length}</span>
          <div className="ml-auto w-52 opacity-80">
            <DistributionBar segments={sevSegments} compact showLegend={false} />
          </div>
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 悬停暂停只是视觉辅助，键盘用户不需要它 */}
        <div
          className="group/marquee mt-0.5 overflow-hidden"
          onMouseEnter={() => setMarqueeHover(true)}
          onMouseLeave={() => setMarqueeHover(false)}
        >
          <div
            className="flex w-max gap-3 px-4"
            style={{
              animation: "marquee 46s linear infinite",
              animationPlayState: marqueePaused || marqueeHover ? "paused" : "running",
            }}
          >
            {[0, 1].map((copy) => (
              <div key={copy} className="flex gap-3 pr-3" aria-hidden={copy === 1}>
                {broadcast.length === 0 ? (
                  <div className="py-6 text-slate-500 text-xs">暂无播报</div>
                ) : (
                  broadcast.map(({ node, task }) => {
                    const meta = KIND_META[node.type] ?? { label: node.type, color: "#94a3b8" };
                    return (
                      <div key={`${copy}-${task.id}:${node.id}`} className="relative w-[264px] shrink-0 text-[10px]">
                        <div className="flex items-center gap-1.5">
                          <span className="shrink-0 text-[9px]" style={{ color: meta.color }}>
                            {meta.label}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-slate-400" title={taskLabel(task)}>
                            {taskLabel(task)}
                          </span>
                          <span className="shrink-0 text-slate-600 tabular-nums">{fmtRel(tsOf(node.ts), now)}</span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-slate-300/90 leading-relaxed">{nodeSummary(node)}</p>
                      </div>
                    );
                  })
                )}
              </div>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}
