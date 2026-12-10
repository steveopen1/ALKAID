/**
 * efficiency-tab.tsx：任务「执行效率」看板 —— 一眼看出时间花在哪、谁在拖、卡了多久。
 *
 * 主要函数/类型：
 *   - EfficiencyTab：主组件（窗口切换 + 自动刷新 + 三个区块）
 *   - StatCard / SplitBar / formatDur / toK：展示用小组件与格式化
 *
 * 数据来自 GET /api/tasks/{id}/efficiency（后端聚合 llm_usage / activity / exploration_nodes）。
 * 设计原则：先给结论（诊断卡），再给证据（比例条 + 分角色延迟 + 慢意图列表），
 * 不让用户自己去读表推断瓶颈。
 */
"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ActivityIcon,
  AlertTriangleIcon,
  ClockIcon,
  GaugeIcon,
  RefreshCwIcon,
  TimerIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { taskEfficiency, type TaskEfficiencyResponse } from "@/lib/api/efficiency";

const WINDOWS = [6, 24, 72] as const;
const REFRESH_MS = 15_000;

function formatDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0s";
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m${Math.round(sec % 60)}s`;
  return `${(sec / 3600).toFixed(1)}h`;
}

function toK(v: number): string {
  if (!v) return "0";
  return v >= 1000 ? `${(v / 1000).toFixed(0)}K` : String(v);
}

function StatCard({
  icon,
  label,
  value,
  hint,
  tone = "default",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "warn" | "good";
}) {
  const toneCls =
    tone === "warn"
      ? "text-amber-600 dark:text-amber-400"
      : tone === "good"
        ? "text-emerald-600 dark:text-emerald-400"
        : "text-foreground";
  return (
    <Card className="py-4">
      <CardContent className="flex items-start gap-3 px-4">
        <div className="mt-0.5 text-muted-foreground">{icon}</div>
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className={`text-xl font-semibold tabular-nums ${toneCls}`}>{value}</div>
          {hint ? <div className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</div> : null}
        </div>
      </CardContent>
    </Card>
  );
}

/** 时间去向：一条水平堆叠比例条 + 图例（比饼图更容易比较长短）。 */
function SplitBar({ split }: { split: TaskEfficiencyResponse["efficiency"]["time_split"] }) {
  const total = Math.max(1, split.total_sec);
  const segs = [
    { key: "llm", label: "LLM 往返", sec: split.llm_sec, cls: "bg-sky-500" },
    { key: "tool", label: "工具执行", sec: split.tool_sec, cls: "bg-violet-500" },
    { key: "idle", label: "空闲/等待", sec: split.idle_sec, cls: "bg-muted-foreground/30" },
  ];
  return (
    <div className="space-y-2">
      <div className="flex h-6 w-full overflow-hidden rounded-md border">
        {segs.map((s) => {
          const w = (s.sec / total) * 100;
          if (w <= 0) return null;
          return <div key={s.key} className={s.cls} style={{ width: `${w}%` }} title={`${s.label} ${formatDur(s.sec)}`} />;
        })}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        {segs.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className={`inline-block size-2 rounded-sm ${s.cls}`} />
            {s.label} <span className="tabular-nums text-foreground">{formatDur(s.sec)}</span>
            <span className="tabular-nums">({((s.sec / total) * 100).toFixed(0)}%)</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function EfficiencyTab({ taskId }: { taskId: string }) {
  const [hours, setHours] = React.useState<number>(24);
  const [data, setData] = React.useState<TaskEfficiencyResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string>("");

  const load = React.useCallback(async () => {
    try {
      const res = await taskEfficiency(taskId, hours);
      setData(res);
      setError("");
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
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const eff = data?.efficiency;
  const total = Math.max(1, eff?.time_split.total_sec ?? 0);
  const llmPct = eff ? (eff.time_split.llm_sec / total) * 100 : 0;
  const idlePct = eff ? (eff.time_split.idle_sec / total) * 100 : 0;

  const roleData = (eff?.by_role ?? []).map((r) => ({
    role: r.role === "worker" ? "worker" : r.role,
    p50: Number((r.p50_ms / 1000).toFixed(1)),
    p90: Number((r.p90_ms / 1000).toFixed(1)),
    calls: r.calls,
  }));

  const ctxData = (eff?.context_trend ?? []).map((h) => ({
    hour: h.hour,
    p50: Math.round(h.p50_in / 1000),
    p90: Math.round(h.p90_in / 1000),
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">执行效率</h2>
          <p className="text-xs text-muted-foreground">
            时间去向 / 分角色延迟 / 最慢意图 —— 数据来自 LLM 调用记录与工具调用时序
            {data ? ` · 观察窗口 ${data.efficiency.window_hours}h · ${data.workers} 个 worker` : ""}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {WINDOWS.map((h) => (
            <Button
              key={h}
              size="sm"
              variant={hours === h ? "secondary" : "ghost"}
              className="h-7 px-2 text-xs"
              onClick={() => setHours(h)}
            >
              {h}h
            </Button>
          ))}
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void load()} disabled={loading}>
            <RefreshCwIcon className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-center gap-2 py-4 text-sm text-destructive">
            <AlertTriangleIcon className="size-4" /> {error}
          </CardContent>
        </Card>
      ) : null}

      {!eff && loading ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">统计中…</CardContent>
        </Card>
      ) : null}

      {eff ? (
        <>
          {/* 诊断结论：先给结论，再给证据 */}
          <Card className="border-amber-500/30 bg-amber-500/5">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <AlertTriangleIcon className="size-4 text-amber-600" /> 瓶颈判定
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1 text-sm">
                {(data?.diagnosis ?? []).map((d, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-amber-600">·</span>
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon={<GaugeIcon className="size-4" />}
              label="吞吐"
              value={`${eff.throughput.per_hour.toFixed(1)} 意图/小时`}
              hint={`完成 ${eff.throughput.done} · 在跑 ${eff.throughput.running} · 待领取 ${eff.throughput.pending}`}
              tone={eff.throughput.pending > 0 ? "default" : "warn"}
            />
            <StatCard
              icon={<ClockIcon className="size-4" />}
              label="意图耗时（中位 / p90）"
              value={`${formatDur(eff.throughput.p50_sec)} / ${formatDur(eff.throughput.p90_sec)}`}
              hint={`平均 ${formatDur(eff.throughput.avg_sec)} · 平均排队 ${formatDur(eff.throughput.avg_queue_sec)}`}
            />
            <StatCard
              icon={<ZapIcon className="size-4" />}
              label="LLM 时间占比"
              value={`${llmPct.toFixed(0)}%`}
              hint={`${formatDur(eff.time_split.llm_sec)} / 总工时 ${formatDur(eff.time_split.total_sec)}`}
              tone={llmPct > 50 ? "warn" : "default"}
            />
            <StatCard
              icon={<TimerIcon className="size-4" />}
              label="worker 空闲率"
              value={`${idlePct.toFixed(0)}%`}
              hint={idlePct > 40 ? "队列供不上：planner 产出不足或任务收尾" : "执行基本饱和"}
              tone={idlePct > 40 ? "warn" : "good"}
            />
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <ActivityIcon className="size-4" /> 时间去向（观察窗口 × worker 数 = 总工时）
              </CardTitle>
            </CardHeader>
            <CardContent>
              <SplitBar split={eff.time_split} />
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">分角色延迟（秒）</CardTitle>
                <CardDescription className="text-xs">p50 / p90；柱子越高越拖，调用次数见提示</CardDescription>
              </CardHeader>
              <CardContent className="h-56">
                {roleData.length === 0 ? (
                  <Empty className="h-full">
                    <EmptyHeader>
                      <EmptyTitle>窗口内没有 LLM 调用</EmptyTitle>
                      <EmptyDescription>换一个更大的时间窗口试试</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={roleData} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                      <XAxis dataKey="role" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip
                        formatter={(v) => [`${v}s`, ""] as [string, string]}
                      />
                      <Bar dataKey="p50" fill="hsl(var(--chart-1, 200 80% 55%))" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="p90" fill="hsl(var(--chart-2, 30 90% 55%))" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">上下文规模趋势（K tokens）</CardTitle>
                <CardDescription className="text-xs">p90 长期高位说明压缩没生效或会话过长</CardDescription>
              </CardHeader>
              <CardContent className="h-56">
                {ctxData.length === 0 ? (
                  <Empty className="h-full">
                    <EmptyHeader>
                      <EmptyTitle>暂无数据</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={ctxData} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                      <XAxis dataKey="hour" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => [`${v}K`, ""] as [string, string]} />
                      <Line type="monotone" dataKey="p50" strokeWidth={2} dot={false} stroke="hsl(var(--chart-1, 200 80% 55%))" />
                      <Line type="monotone" dataKey="p90" strokeWidth={2} dot={false} stroke="hsl(var(--chart-2, 30 90% 55%))" />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">最慢意图 Top 10</CardTitle>
                <CardDescription className="text-xs">耗时拆成 LLM / 工具（按调用次数 × 平均延迟估算），长尾一眼可见</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground">
                    <tr className="border-b">
                      <th className="py-1.5 text-left font-medium">#</th>
                      <th className="py-1.5 text-left font-medium">耗时</th>
                      <th className="py-1.5 text-right font-medium">工具调用</th>
                      <th className="py-1.5 text-right font-medium">LLM(估)</th>
                      <th className="py-1.5 text-right font-medium">工具(估)</th>
                      <th className="py-1.5 text-right font-medium">排队</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eff.slow_intents.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-muted-foreground">
                          窗口内没有执行记录
                        </td>
                      </tr>
                    ) : (
                      eff.slow_intents.map((it) => (
                        <tr key={it.id} className="border-b last:border-0">
                          <td className="max-w-[16rem] truncate py-1.5" title={it.title}>
                            <span className="tabular-nums text-muted-foreground">#{it.id}</span> {it.title}
                          </td>
                          <td className="py-1.5 tabular-nums">{formatDur(it.sec)}</td>
                          <td className="py-1.5 text-right tabular-nums">{it.tool_calls}</td>
                          <td className="py-1.5 text-right tabular-nums text-sky-600">{formatDur(it.llm_sec)}</td>
                          <td className="py-1.5 text-right tabular-nums text-violet-600">{formatDur(it.tool_sec)}</td>
                          <td className="py-1.5 text-right tabular-nums text-muted-foreground">{formatDur(it.queue_sec)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <WrenchIcon className="size-4" /> 工具耗时 Top
                </CardTitle>
                <CardDescription className="text-xs">累计耗时降序；单条超 10 分钟按 10 分钟计入</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground">
                    <tr className="border-b">
                      <th className="py-1.5 text-left font-medium">工具</th>
                      <th className="py-1.5 text-right font-medium">调用</th>
                      <th className="py-1.5 text-right font-medium">平均</th>
                      <th className="py-1.5 text-right font-medium">最慢</th>
                      <th className="py-1.5 text-right font-medium">累计</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eff.top_tools.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-muted-foreground">
                          窗口内没有工具调用
                        </td>
                      </tr>
                    ) : (
                      eff.top_tools.map((t) => (
                        <tr key={t.tool} className="border-b last:border-0">
                          <td className="py-1.5 font-mono">{t.tool}</td>
                          <td className="py-1.5 text-right tabular-nums">{t.calls}</td>
                          <td className="py-1.5 text-right tabular-nums">{t.avg_sec.toFixed(1)}s</td>
                          <td className="py-1.5 text-right tabular-nums">{t.max_sec.toFixed(1)}s</td>
                          <td className="py-1.5 text-right tabular-nums">{formatDur(t.total_sec)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
