/**
 * efficiency-tab.tsx：任务「执行效率」看板（SSE 实时版）。
 *
 * 和上一版的区别：数据从「进页面拉一次 + 15s 轮询」改成 **SSE 推送（3s 一帧）**，
 * 并新增「正在执行」实时区 + 在跑意图数的近 2 分钟走势，让页面在跑任务时是"活的"。
 *
 * 数据来源：GET /api/tasks/{id}/efficiency/stream?hours=…（后端两层合并：
 * 轻层每帧实时查，重层 20s 缓存），断流时自动回落到 HTTP 轮询。
 *
 * 主要函数/类型：
 *   - EfficiencyTab：主组件（SSE 订阅 + 判定/KPI/时间去向/对比/明细）
 *   - LiveStrip：在跑意图的实时卡片（耗时每秒自增、空闲超 90s 标黄）
 *   - LiveTrend：近 2 分钟「在跑意图数 / worker 平均延迟」走势
 *   - LatencyRows / formatDur / pctOf：展示辅助
 */
"use client";

import * as React from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  AlertTriangleIcon,
  ClockIcon,
  GaugeIcon,
  PauseCircleIcon,
  RadioIcon,
  RefreshCwIcon,
  TimerIcon,
  ZapIcon,
} from "lucide-react";

import { AnimatedNumber } from "@/components/animated-number";
import { DistributionBar, GlowPanel, GradientStat, RankBars, type VizTone } from "@/components/biz-viz";
import { Button } from "@/components/ui/button";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { openSSE } from "@/lib/api/http";
import { taskEfficiency, type EffRunning, type TaskEfficiencyResponse } from "@/lib/api/efficiency";
import { cn } from "@/lib/utils";

const WINDOWS = [6, 24, 72] as const;
const STALE_MS = 12_000; // 超过这么久没收到帧就当断流
const TREND_MAX = 40; // 约 2 分钟（3s/帧）

const ctxConfig = {
  p50: { label: "p50 上下文", color: "hsl(217 91% 60%)" },
  p90: { label: "p90 上下文", color: "hsl(38 92% 55%)" },
} satisfies ChartConfig;

const trendConfig = {
  running: { label: "在跑意图", color: "hsl(160 84% 45%)" },
  latency: { label: "worker 延迟(s)", color: "hsl(217 91% 60%)" },
} satisfies ChartConfig;

const LLM_TONE: VizTone = "blue";
const TOOL_TONE: VizTone = "violet";
const IDLE_TONE: VizTone = "slate";

function formatDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0s";
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m${String(Math.round(sec % 60)).padStart(2, "0")}s`;
  return `${(sec / 3600).toFixed(1)}h`;
}

function pctOf(part: number, total: number): number {
  return total ? Math.round((part / total) * 100) : 0;
}

/** 在跑意图：耗时随秒自增；空闲超过 90 秒标黄（可能是卡住或在跑长命令）。 */
function LiveStrip({ rows, receivedAt, now }: { rows: EffRunning[]; receivedAt: number; now: number }) {
  if (rows.length === 0) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 rounded-lg border border-dashed px-3 py-3 text-xs">
        <PauseCircleIcon className="size-3.5" />
        当前没有在跑的意图 —— 队列空闲（planner 未产出或任务已收尾）
      </div>
    );
  }
  const drift = Math.max(0, Math.round((now - receivedAt) / 1000));
  return (
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((r) => {
        const elapsed = r.elapsed_sec + drift;
        const idle = r.idle_sec + drift;
        const stuck = idle >= 90;
        return (
          <div
            key={r.id}
            className={cn(
              "rounded-lg border px-2.5 py-2 transition-colors",
              stuck ? "border-amber-500/40 bg-amber-500/5" : "bg-card",
            )}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-xs" title={r.title}>
                <span className="text-muted-foreground tabular-nums">#{r.id}</span> {r.title}
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{formatDur(elapsed)}</span>
            </div>
            <div className="text-muted-foreground mt-1 flex items-center gap-3 text-[10px]">
              <span className="tabular-nums">工具 {r.tool_calls} 次</span>
              <span className={cn("tabular-nums", stuck && "font-medium text-amber-600 dark:text-amber-400")}>
                空闲 {formatDur(idle)}
              </span>
              {r.owner ? <span className="truncate">{r.owner}</span> : null}
              <span className="ml-auto inline-flex items-center gap-1">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
                </span>
                执行中
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 最近约 2 分钟：在跑意图数 + worker 平均延迟，页面「在动」的直观证据。 */
function LiveTrend({ points }: { points: { t: string; running: number; latency: number }[] }) {
  if (points.length < 2) {
    return <div className="text-muted-foreground py-6 text-center text-[11px]">采集实时数据中…</div>;
  }
  return (
    <ChartContainer config={trendConfig} className="h-[92px] w-full">
      <AreaChart data={points} margin={{ top: 4, right: 2, bottom: 0, left: -22 }}>
        <defs>
          <linearGradient id="effTrendRun" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-running)" stopOpacity={0.4} />
            <stop offset="95%" stopColor="var(--color-running)" stopOpacity={0.03} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis dataKey="t" tick={false} axisLine={false} tickLine={false} height={6} />
        <YAxis tick={false} axisLine={false} tickLine={false} width={22} allowDecimals={false} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
        <Area dataKey="running" type="stepAfter" stroke="var(--color-running)" strokeWidth={1.6} fill="url(#effTrendRun)" isAnimationActive={false} />
        <Area dataKey="latency" type="monotone" stroke="var(--color-latency)" strokeWidth={1.2} strokeDasharray="3 3" fill="transparent" isAnimationActive={false} />
      </AreaChart>
    </ChartContainer>
  );
}
function LatencyRows({ rows }: { rows: { role: string; label: string; calls: number; p50: number; p90: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.p90));
  if (rows.length === 0) return <div className="py-6 text-center text-xs text-muted-foreground">窗口内没有 LLM 调用</div>;
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.role} className="space-y-1">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="font-medium">{r.label}</span>
            <span className="text-muted-foreground tabular-nums">
              p50 {r.p50.toFixed(1)}s · p90 {r.p90.toFixed(1)}s · {r.calls} 次
            </span>
          </div>
          <div className="space-y-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-sky-500 transition-all duration-500" style={{ width: `${Math.max((r.p50 / max) * 100, 2)}%` }} />
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-amber-500 transition-all duration-500" style={{ width: `${Math.max((r.p90 / max) * 100, 2)}%` }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function EfficiencyTab({ taskId }: { taskId: string }) {
  const [hours, setHours] = React.useState<number>(24);
  const [data, setData] = React.useState<TaskEfficiencyResponse | null>(null);
  const [connected, setConnected] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [receivedAt, setReceivedAt] = React.useState(0);
  const [now, setNow] = React.useState(Date.now());
  const [trend, setTrend] = React.useState<{ t: string; running: number; latency: number }[]>([]);

  // 每秒重算一次 now：在跑意图的耗时才会「走秒」。
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);

  const applySnapshot = React.useCallback((snap: TaskEfficiencyResponse) => {
    setData(snap);
    setReceivedAt(Date.now());
    setError("");
    setLoading(false);
    const w = snap.efficiency.by_role?.find((r) => r.role === "worker");
    setTrend((prev) => {
      const next = [
        ...prev,
        {
          t: new Date().toLocaleTimeString("zh-CN", { hour12: false }).slice(3),
          running: snap.efficiency.live?.length ?? 0,
          latency: w ? Number((w.avg_ms / 1000).toFixed(1)) : 0,
        },
      ];
      return next.slice(-TREND_MAX);
    });
  }, []);

  // SSE 主通道：3 秒一帧；断开后 EventSource 会自动重连，UI 显示「重连中」。
  React.useEffect(() => {
    setLoading(true);
    setTrend([]);
    const es = openSSE(`/api/tasks/${taskId}/efficiency/stream?hours=${hours}`);
    es.onopen = () => setConnected(true);
    es.onmessage = (ev) => {
      try {
        applySnapshot(JSON.parse(ev.data) as TaskEfficiencyResponse);
        setConnected(true);
      } catch {
        /* 单帧解析失败忽略，下一帧继续 */
      }
    };
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [taskId, hours, applySnapshot]);

  // 兜底：SSE 不可用（代理/网关不支持）时退回 HTTP 轮询，用户仍然有数据。
  React.useEffect(() => {
    const t = window.setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      if (connected && Date.now() - receivedAt < STALE_MS) return;
      try {
        applySnapshot(await taskEfficiency(taskId, hours));
      } catch (e) {
        setError(e instanceof Error ? e.message : "加载失败");
      }
    }, 8_000);
    return () => window.clearInterval(t);
  }, [taskId, hours, connected, receivedAt, applySnapshot]);

  const stale = Date.now() - receivedAt > STALE_MS;
  const live = data?.efficiency.live ?? [];
  const eff = data?.efficiency;
  const split = eff?.time_split;
  const total = Math.max(1, split?.total_sec ?? 0);
  const llmPct = pctOf(split?.llm_sec ?? 0, total);
  const idlePct = pctOf(split?.idle_sec ?? 0, total);
  const thr = eff?.throughput;

  const roleRows = (eff?.by_role ?? []).map((r) => ({
    role: r.role,
    label: r.role === "worker" ? "worker（执行者）" : r.role === "planner" ? "planner（规划）" : r.role,
    calls: r.calls,
    p50: r.p50_ms / 1000,
    p90: r.p90_ms / 1000,
  }));
  const ctxData = (eff?.context_trend ?? []).map((h) => ({ hour: h.hour, p50: Math.round(h.p50_in / 1000), p90: Math.round(h.p90_in / 1000) }));
  const toolRows = (eff?.top_tools ?? []).map((t) => ({ label: t.tool, value: Math.round(t.total_sec), tone: (t.tool === "Bash" ? "violet" : "slate") as VizTone }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">执行效率</h2>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium",
                connected && !stale
                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "bg-amber-500/10 text-amber-600 dark:text-amber-400",
              )}
              title={connected ? "SSE 已连接" : "SSE 未连接，正在用轮询兜底"}
            >
              <span className="relative flex size-1.5">
                {connected && !stale ? (
                  <>
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
                  </>
                ) : (
                  <span className="relative inline-flex size-1.5 rounded-full bg-amber-500" />
                )}
              </span>
              {connected && !stale ? "实时 · 3s/帧" : connected ? "延迟帧…" : "重连中"}
            </span>
            {/* 下一帧进度：每帧到达即归零重走，肉眼可见「正在推送」 */}
            <span
              className="hidden h-1 w-16 overflow-hidden rounded-full bg-muted sm:inline-block"
              title="距下一帧的进度（3 秒一帧）"
            >
              <span
                className={cn("block h-full rounded-full transition-[width] duration-200 ease-linear",
                  connected && !stale ? "bg-emerald-500" : "bg-amber-500")}
                style={{ width: `${Math.min(100, Math.max(4, ((now - receivedAt) / 3000) * 100))}%` }}
              />
            </span>
          </div>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {live.length > 0 ? `${live.length} 个意图正在执行` : "当前无在跑意图"}
            {data ? ` · 窗口 ${eff?.window_hours}h · ${data.workers} 个 worker` : ""}
            {receivedAt ? ` · 末帧 ${new Date(receivedAt).toLocaleTimeString("zh-CN", { hour12: false })}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="bg-muted/60 flex items-center gap-0.5 rounded-full p-0.5">
            {WINDOWS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHours(h)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs transition-colors",
                  hours === h ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {h}h
              </button>
            ))}
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={() => {
              void taskEfficiency(taskId, hours).then(applySnapshot).catch(() => undefined);
            }}
            title="立即刷新"
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {error ? (
        <div className="border-destructive/40 bg-destructive/5 text-destructive flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <AlertTriangleIcon className="size-4 shrink-0" /> {error}
        </div>
      ) : null}

      {!eff ? (
        <div className="text-muted-foreground rounded-xl border border-dashed py-12 text-center text-sm">
          {loading ? "等待首帧…" : "暂无数据"}
        </div>
      ) : (
        <>
          {/* 实时区：在跑意图 + 近 2 分钟走势 */}
          <GlowPanel tone="emerald">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <RadioIcon className="size-4 text-emerald-500" /> 正在执行
              </span>
              <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
                <ClockIcon className="size-3" /> 每 3 秒推送，耗时本地走秒
              </span>
            </div>
            <LiveStrip rows={live} receivedAt={receivedAt} now={now} />
            <div className="mt-3 border-t pt-2">
              <div className="text-muted-foreground mb-1 flex items-center justify-between text-[10px]">
                <span>近 2 分钟：在跑意图数（实线）/ worker 平均延迟（虚线）</span>
                <span className="tabular-nums">{trend.length} 帧</span>
              </div>
              <LiveTrend points={trend} />
            </div>
          </GlowPanel>

          <GlowPanel tone="amber">
            <div className="mb-2 flex items-center gap-2">
              <AlertTriangleIcon className="size-4 text-amber-500" />
              <span className="text-sm font-medium">瓶颈判定</span>
              <span className="text-muted-foreground text-[11px]">按当前窗口实时生成</span>
            </div>
            <ul className="space-y-1.5">
              {(data?.diagnosis ?? []).map((d, i) => (
                <li key={i} className="flex gap-2 text-sm leading-relaxed">
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                    {i + 1}
                  </span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </GlowPanel>

          <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            <GradientStat
              icon={<GaugeIcon className="size-3.5" />}
              label="吞吐"
              value={`${(thr?.per_hour ?? 0).toFixed(1)} 意图/时`}
              hint={`完成 ${thr?.done ?? 0} · 在跑 ${thr?.running ?? 0} · 待领取 ${thr?.pending ?? 0}`}
              tone={(thr?.pending ?? 0) > 0 ? "blue" : "amber"}
            />
            <GradientStat
              icon={<ClockIcon className="size-3.5" />}
              label="意图耗时 p50 / p90"
              value={`${formatDur(thr?.p50_sec ?? 0)} / ${formatDur(thr?.p90_sec ?? 0)}`}
              hint={`平均排队 ${formatDur(thr?.avg_queue_sec ?? 0)}`}
              tone="blue"
            />
            <GradientStat
              icon={<ZapIcon className="size-3.5" />}
              label="LLM 往返占比"
              value={<AnimatedNumber value={llmPct} format={(n) => `${Math.round(n)}%`} />}
              hint={`${formatDur(split?.llm_sec ?? 0)} / 总工时 ${formatDur(split?.total_sec ?? 0)}`}
              tone={llmPct > 50 ? "amber" : "blue"}
            />
            <GradientStat
              icon={<TimerIcon className="size-3.5" />}
              label="worker 空闲率"
              value={<AnimatedNumber value={idlePct} format={(n) => `${Math.round(n)}%`} />}
              hint={idlePct > 40 ? "队列供不上或任务已收尾" : "执行基本饱和"}
              tone={idlePct > 40 ? "amber" : "emerald"}
            />
          </div>

          <GlowPanel tone="blue">
            <div className="mb-3 flex items-baseline justify-between">
              <span className="text-sm font-medium">时间去向</span>
              <span className="text-muted-foreground text-[11px]">总工时 = 运行跨度 × worker 数 = {formatDur(split?.total_sec ?? 0)}</span>
            </div>
            <DistributionBar
              segments={[
                { label: `LLM 往返 · ${formatDur(split?.llm_sec ?? 0)}`, value: split?.llm_sec ?? 0, tone: LLM_TONE },
                { label: `工具执行 · ${formatDur(split?.tool_sec ?? 0)}`, value: split?.tool_sec ?? 0, tone: TOOL_TONE },
                { label: `空闲/等待 · ${formatDur(split?.idle_sec ?? 0)}`, value: split?.idle_sec ?? 0, tone: IDLE_TONE },
              ]}
              total={total}
            />
          </GlowPanel>

          <div className="grid gap-4 lg:grid-cols-2">
            <GlowPanel tone="violet">
              <div className="mb-3 flex items-baseline justify-between">
                <span className="text-sm font-medium">分角色延迟</span>
                <span className="text-muted-foreground text-[11px]">上条 p50 · 下条 p90</span>
              </div>
              <LatencyRows rows={roleRows} />
            </GlowPanel>

            <GlowPanel tone="emerald">
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-sm font-medium">上下文规模趋势</span>
                <span className="text-muted-foreground text-[11px]">K tokens / 小时</span>
              </div>
              {ctxData.length === 0 ? (
                <div className="text-muted-foreground py-10 text-center text-xs">窗口内没有调用</div>
              ) : (
                <ChartContainer config={ctxConfig} className="h-[168px] w-full">
                  <AreaChart data={ctxData} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
                    <defs>
                      <linearGradient id="effCtxP50" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--color-p50)" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="var(--color-p50)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="hour" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} tickMargin={6} />
                    <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10 }} width={32} />
                    <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="line" />} />
                    <Area dataKey="p50" type="monotone" stroke="var(--color-p50)" strokeWidth={2} fill="url(#effCtxP50)" dot={false} />
                    <Area dataKey="p90" type="monotone" stroke="var(--color-p90)" strokeWidth={1.5} strokeDasharray="4 3" fill="transparent" dot={false} />
                  </AreaChart>
                </ChartContainer>
              )}
            </GlowPanel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <GlowPanel tone="rose">
              <div className="mb-3 flex items-baseline justify-between">
                <span className="text-sm font-medium">最慢意图 Top 10</span>
                <span className="text-muted-foreground text-[11px]">蓝=LLM(估) 紫=工具(估)</span>
              </div>
              <div className="space-y-1.5">
                {(eff.slow_intents ?? []).length === 0 ? (
                  <div className="text-muted-foreground py-8 text-center text-xs">窗口内没有执行记录</div>
                ) : (
                  eff.slow_intents.map((it, idx) => {
                    const llm = it.llm_sec;
                    const tool = it.tool_sec;
                    const sum = Math.max(1, llm + tool);
                    return (
                      <div key={it.id} className="-mx-1 rounded px-1 py-1 transition-colors hover:bg-muted/40">
                        <div className="flex items-baseline gap-2 text-xs">
                          <span className="text-muted-foreground w-4 shrink-0 text-right tabular-nums">{idx + 1}</span>
                          <span className="min-w-0 flex-1 truncate" title={it.title}>
                            <span className="text-muted-foreground tabular-nums">#{it.id}</span> {it.title}
                          </span>
                          <span className="shrink-0 font-medium tabular-nums">{formatDur(it.sec)}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 pl-6">
                          <span className="flex h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                            <span className="h-full bg-sky-500" style={{ width: `${(llm / sum) * 100}%` }} />
                            <span className="h-full bg-violet-500" style={{ width: `${(tool / sum) * 100}%` }} />
                          </span>
                          <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
                            {it.tool_calls} 次 · 排队 {formatDur(it.queue_sec)}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </GlowPanel>

            <GlowPanel tone="teal">
              <div className="mb-3 flex items-baseline justify-between">
                <span className="text-sm font-medium">工具耗时累计</span>
                <span className="text-muted-foreground text-[11px]">秒；单条超 10 分钟按 10 分钟计</span>
              </div>
              <RankBars rows={toolRows} limit={7} valueSuffix="s" />
            </GlowPanel>
          </div>

          <p className="text-muted-foreground/80 text-[10px] leading-relaxed">
            口径：LLM 延迟来自每次调用的真实记录；单意图的 LLM / 工具耗时按「工具调用数 × worker 平均延迟」估算（标「估」）；
            意图时长取相邻事件间隔求和并单段封顶 300s，排除排队与重启空档。实时区数据每 3 秒由后端推送（重表 20 秒缓存一次）。
          </p>
        </>
      )}
    </div>
  );
}
