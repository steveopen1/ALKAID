/**
 * efficiency-tab.tsx：任务「执行效率」看板 —— 一眼看出时间花在哪、谁在拖、卡了多久。
 *
 * 视觉上复用全站既有的 biz-viz 组件（GlowPanel / GradientStat / DistributionBar /
 * RankBars）与 ui/chart 的 ChartContainer，保证与总览、仪表盘同一套观感。
 *
 * 数据来自 GET /api/tasks/{id}/efficiency（后端聚合 llm_usage / activity / exploration_nodes）。
 * 信息层级：结论（瓶颈判定）→ 概览（KPI）→ 构成（时间去向）→ 对比（分角色/上下文）→ 明细（慢意图/工具）。
 */
"use client";

import * as React from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  AlertTriangleIcon,
  ClockIcon,
  GaugeIcon,
  RefreshCwIcon,
  TimerIcon,
  ZapIcon,
} from "lucide-react";

import { DistributionBar, GlowPanel, GradientStat, RankBars, type VizTone } from "@/components/biz-viz";
import { Button } from "@/components/ui/button";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { taskEfficiency, type TaskEfficiencyResponse } from "@/lib/api/efficiency";
import { cn } from "@/lib/utils";

const WINDOWS = [6, 24, 72] as const;
const REFRESH_MS = 15_000;

const ctxConfig = {
  p50: { label: "p50 上下文", color: "hsl(217 91% 60%)" },
  p90: { label: "p90 上下文", color: "hsl(38 92% 55%)" },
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
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

/** 分角色延迟：p50 / p90 双条对比，比表格更快看出「谁明显更慢」。 */
function LatencyRows({
  rows,
}: {
  rows: { role: string; label: string; calls: number; p50: number; p90: number }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.p90));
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
              <div className="h-full rounded-full bg-sky-500" style={{ width: `${Math.max((r.p50 / max) * 100, 2)}%` }} />
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.max((r.p90 / max) * 100, 2)}%` }} />
            </div>
          </div>
        </div>
      ))}
      {rows.length === 0 ? <div className="py-6 text-center text-xs text-muted-foreground">窗口内没有 LLM 调用</div> : null}
    </div>
  );
}

export function EfficiencyTab({ taskId }: { taskId: string }) {
  const [hours, setHours] = React.useState<number>(24);
  const [data, setData] = React.useState<TaskEfficiencyResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [updatedAt, setUpdatedAt] = React.useState<string>("");

  const load = React.useCallback(async () => {
    try {
      const res = await taskEfficiency(taskId, hours);
      setData(res);
      setError("");
      setUpdatedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [taskId, hours]);

  React.useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  React.useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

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

  const ctxData = (eff?.context_trend ?? []).map((h) => ({
    hour: h.hour,
    p50: Math.round(h.p50_in / 1000),
    p90: Math.round(h.p90_in / 1000),
  }));

  const toolRows = (eff?.top_tools ?? []).map((t) => ({
    label: t.tool,
    value: Math.round(t.total_sec),
    tone: (t.tool === "Bash" ? "violet" : "slate") as VizTone,
  }));

  return (
    <div className="space-y-4">
      {/* 页头：标题 + 时间窗 + 刷新 */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">执行效率</h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            时间去向 · 分角色延迟 · 最慢意图
            {data ? ` — 窗口 ${eff?.window_hours}h，${data.workers} 个 worker` : ""}
            {updatedAt ? `，更新于 ${updatedAt}` : ""}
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
                  hours === h
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {h}h
              </button>
            ))}
          </div>
          <Button size="icon" variant="ghost" className="size-7" onClick={() => void load()} disabled={loading} title="刷新">
            <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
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
          {loading ? "统计中…" : "暂无数据"}
        </div>
      ) : (
        <>
          {/* 结论优先 */}
          <GlowPanel tone="amber">
            <div className="mb-2 flex items-center gap-2">
              <AlertTriangleIcon className="size-4 text-amber-500" />
              <span className="text-sm font-medium">瓶颈判定</span>
              <span className="text-muted-foreground text-[11px]">按当前窗口自动生成，只在超过阈值时提示</span>
            </div>
            <ul className="space-y-1.5">
              {(data?.diagnosis ?? []).map((d, i) => (
                <li key={i} className="flex gap-2 text-sm leading-relaxed">
                  <span className="bg-amber-500/15 text-amber-600 dark:text-amber-400 mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold">
                    {i + 1}
                  </span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </GlowPanel>

          {/* 概览 KPI */}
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
              value={`${llmPct}%`}
              hint={`${formatDur(split?.llm_sec ?? 0)} / 总工时 ${formatDur(split?.total_sec ?? 0)}`}
              tone={llmPct > 50 ? "amber" : "blue"}
            />
            <GradientStat
              icon={<TimerIcon className="size-3.5" />}
              label="worker 空闲率"
              value={`${idlePct}%`}
              hint={idlePct > 40 ? "队列供不上或任务已收尾" : "执行基本饱和"}
              tone={idlePct > 40 ? "amber" : "emerald"}
            />
          </div>

          {/* 时间去向 */}
          <GlowPanel tone="blue">
            <div className="mb-3 flex items-baseline justify-between">
              <span className="text-sm font-medium">时间去向</span>
              <span className="text-muted-foreground text-[11px]">
                总工时 = 任务运行跨度 × worker 数 = {formatDur(split?.total_sec ?? 0)}
              </span>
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

          {/* 对比区 */}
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
                    <Area
                      dataKey="p50"
                      type="monotone"
                      stroke="var(--color-p50)"
                      strokeWidth={2}
                      fill="url(#effCtxP50)"
                      dot={false}
                    />
                    <Area
                      dataKey="p90"
                      type="monotone"
                      stroke="var(--color-p90)"
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      fill="transparent"
                      dot={false}
                    />
                  </AreaChart>
                </ChartContainer>
              )}
            </GlowPanel>
          </div>

          {/* 明细区 */}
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
                      <div key={it.id} className="hover:bg-muted/40 -mx-1 rounded px-1 py-1 transition-colors">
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
            口径：LLM 延迟来自每次调用的真实记录；单意图的 LLM / 工具耗时按「工具调用数 × worker 平均延迟」估算（标「估」），
            因为 activity 是整轮批量落库，单步时序不可用；意图时长取相邻事件间隔求和并单段封顶 300s，排除排队与重启空档。
          </p>
        </>
      )}
    </div>
  );
}
