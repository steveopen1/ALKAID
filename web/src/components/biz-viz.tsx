/**
 * biz-viz.tsx：业务模块共用的可视化小组件。
 * 主要函数/类型：
 *   - VizStat：单格 KPI（数字 + 单位 + 变化说明）。
 *   - VizStatBand：一排 KPI 卡（等宽栅格，随断点换行）。
 *   - DistributionBar：横向堆叠条 —— 表达「构成占比」（严重度、类型、状态）。
 *   - RankBars：按值排序的横向条形 —— 表达「谁多谁少」（Top N）。
 *   - MiniTrend：迷你面积/柱趋势 —— 表达「随时间起伏」。
 *
 * 设计约束：
 *  1. **只用 recharts**（项目已有依赖），不引新库。
 *  2. 颜色一律走语义色（rose/red/amber/emerald/blue/violet/slate），与
 *     lib/status.ts 的 tone 体系和仪表盘保持一致 —— 否则同一个「高危」在不同
 *     页面会是不同颜色，那种不一致比没有图更糟。
 *  3. 不做「为了图而图」：只有能回答一个业务问题的数据才画图；
 *     单纯罗列用 DistributionBar/RankBars，只有真有时序才用 MiniTrend。
 */
"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

// ── 语义色：与 lib/status.ts 对齐 ──

export const VIZ_TONE = {
  rose: { bar: "bg-rose-500", text: "text-rose-500", fill: "#f43f5e" },
  red: { bar: "bg-red-500", text: "text-red-400", fill: "#ef4444" },
  amber: { bar: "bg-amber-500", text: "text-amber-400", fill: "#f59e0b" },
  yellow: { bar: "bg-yellow-500", text: "text-yellow-400", fill: "#eab308" },
  emerald: { bar: "bg-emerald-500", text: "text-emerald-400", fill: "#10b981" },
  blue: { bar: "bg-blue-500", text: "text-blue-400", fill: "#3b82f6" },
  violet: { bar: "bg-violet-500", text: "text-violet-400", fill: "#8b5cf6" },
  teal: { bar: "bg-teal-500", text: "text-teal-400", fill: "#14b8a6" },
  slate: { bar: "bg-slate-400", text: "text-slate-400", fill: "#94a3b8" },
} as const;

export type VizTone = keyof typeof VIZ_TONE;

// ── 单格 KPI ──

export function VizStat({
  label,
  value,
  unit,
  hint,
  tone = "slate",
  icon,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: React.ReactNode;
  tone?: VizTone;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-none border bg-transparent px-3 py-2">
      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-0.5 flex items-baseline gap-1">
        <span className="text-xl font-semibold tabular-nums">{value}</span>
        {unit && <span className="text-muted-foreground text-[10px]">{unit}</span>}
        {tone !== "slate" && <span className={cn("size-1.5 rounded-full", VIZ_TONE[tone].bar)} />}
      </div>
      {hint && <div className="text-muted-foreground mt-0.5 truncate text-[10px]">{hint}</div>}
    </div>
  );
}

// ── KPI 带 ──

export function VizStatBand({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">{children}</div>;
}

// ── 横向堆叠条：表达构成占比 ──

export type Segment = { label: string; value: number; tone: VizTone };

export function DistributionBar({
  segments,
  total,
  title,
  showLegend = true,
  compact = false,
  onSelect,
  selected,
  action,
}: {
  segments: Segment[];
  total?: number;
  title?: string;
  showLegend?: boolean;
  /** compact 时不显示每段的数字标注，只剩色条 + 图例（用于空间紧张的卡内）。 */
  compact?: boolean;
  /** 传入后图例可点：点击某个标签进入对应明细（下钻）。 */
  onSelect?: (label: string) => void;
  /** 当前下钻的标签：高亮该项、淡化其余，并让用户看出"正在看哪一类"。 */
  selected?: string;
  /** 标题行右侧动作槽（例如「全部」复位按钮）。 */
  action?: React.ReactNode;
}) {
  const sum = total ?? segments.reduce((s, x) => s + x.value, 0);
  const visible = segments.filter((s) => s.value > 0);

  return (
    <div className="flex flex-col gap-1.5">
      {title && (
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="font-medium">{title}</span>
          <span className="ml-auto flex items-center gap-2">
            <span className="text-muted-foreground tabular-nums">{sum}</span>
            {action}
          </span>
        </div>
      )}
      {sum === 0 ? (
        <div className="text-muted-foreground/70 rounded border border-dashed px-2 py-2 text-center text-xs">
          暂无数据
        </div>
      ) : (
        <>
          <div className="flex h-4 overflow-hidden rounded-md border border-border/50">
            {visible.map((s) => {
              const pct = (s.value / sum) * 100;
              return (
                <div
                  key={s.label}
                  className={cn(
                    "relative transition-opacity",
                    VIZ_TONE[s.tone].bar,
                    // 下钻时把没选中的段压暗：一眼看出当前过滤的是哪一类。
                    selected && selected !== s.label && "opacity-25",
                  )}
                  style={{ width: `${pct}%` }}
                  title={`${s.label} ${s.value}（${pct.toFixed(0)}%）`}
                >
                  {!compact && pct >= 12 && (
                    <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium text-white/95">
                      {s.value}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {showLegend && (
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]">
              {segments.map((s) => {
                const content = (
                  <>
                    <span className={cn("size-1.5 rounded-sm", VIZ_TONE[s.tone].bar)} />
                    <span className={cn("text-muted-foreground", onSelect && "group-hover/seg:text-foreground")}>
                      {s.label}
                    </span>
                    <span className="tabular-nums">{s.value}</span>
                    {sum > 0 && (
                      <span className="text-muted-foreground/60 tabular-nums">
                        {Math.round((s.value / sum) * 100)}%
                      </span>
                    )}
                  </>
                );
                // 有 onSelect 时图例变成按钮：可视化不只是「看」，要能点进明细。
                return onSelect ? (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => onSelect(s.label)}
                    className={cn(
                      "group/seg hover:bg-muted/60 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                      selected === s.label && "bg-muted ring-1 ring-border",
                      selected && selected !== s.label && "opacity-50",
                    )}
                    title={`查看「${s.label}」明细`}
                  >
                    {content}
                  </button>
                ) : (
                  <span key={s.label} className="inline-flex items-center gap-1">
                    {content}
                  </span>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── 排序横向条形：表达 Top N 对比 ──

export function RankBars({
  rows,
  title,
  limit = 6,
  valueSuffix = "",
  onSelect,
}: {
  rows: { label: string; value: number; tone?: VizTone }[];
  title?: string;
  limit?: number;
  valueSuffix?: string;
  /** 传入后每行可点：点击进入该条目的明细（下钻）。 */
  onSelect?: (label: string) => void;
}) {
  const sorted = [...rows].sort((a, b) => b.value - a.value).slice(0, limit);
  const max = Math.max(1, ...sorted.map((r) => r.value));

  return (
    <div className="flex flex-col gap-1.5">
      {title && <div className="text-xs font-medium">{title}</div>}
      {sorted.length === 0 || sorted.every((r) => r.value === 0) ? (
        <div className="text-muted-foreground/70 rounded border border-dashed px-2 py-2 text-center text-xs">
          暂无数据
        </div>
      ) : (
        sorted.map((r) => {
          const row = (
            <>
              <span className="text-muted-foreground w-20 shrink-0 truncate" title={r.label}>
                {r.label}
              </span>
              <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-sm bg-muted">
                <span
                  className={cn("block h-full rounded-sm", VIZ_TONE[r.tone ?? "slate"].bar)}
                  style={{ width: `${Math.max((r.value / max) * 100, r.value > 0 ? 2 : 0)}%` }}
                />
              </span>
              <span className="w-10 shrink-0 text-right tabular-nums">
                {r.value}
                {valueSuffix}
              </span>
            </>
          );
          // 可下钻时整行是按钮：图表点一下就能看到「这些是谁」。
          return onSelect ? (
            <button
              key={r.label}
              type="button"
              onClick={() => onSelect(r.label)}
              className="hover:bg-muted/60 -mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded px-1 py-0.5 text-left text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              title={`查看「${r.label}」明细`}
            >
              {row}
            </button>
          ) : (
            <div key={r.label} className="flex items-center gap-2 text-xs">
              {row}
            </div>
          );
        })
      )}
    </div>
  );
}

// ── 迷你柱趋势：只在真有时序时用 ──
//
// 刻意不引 recharts：这个组件只需要一根一根的矩形，手写 div 比拉一个
// ResponsiveContainer 更轻，也不会在 SSR 静态导出时因为容器尺寸为 0 而不渲染
// （那个坑在覆盖图那次已经踩过）。
export function MiniTrend({
  points,
  title,
  tone = "blue",
  height = 40,
  valueSuffix = "",
  compare,
  compareLabel = "上期",
}: {
  points: { label: string; value: number }[];
  title?: string;
  tone?: VizTone;
  height?: number;
  valueSuffix?: string;
  /**
   * 对比序列（通常是与本期等长的上一周期，按索引对齐）。
   * 给了它就渲染成双柱：浅灰=上期，彩色=本期 —— 「比上期多了还是少了」
   * 比单看绝对值更能驱动决策。
   */
  compare?: { label: string; value: number }[];
  compareLabel?: string;
}) {
  const max = Math.max(1, ...points.map((p) => p.value), ...(compare ?? []).map((p) => p.value));
  const total = points.reduce((s, p) => s + p.value, 0);
  const compareTotal = (compare ?? []).reduce((s, p) => s + p.value, 0);
  const delta = compare ? total - compareTotal : 0;
  const pct = (v: number) => (v > 0 ? Math.max((v / max) * 100, 12) : 4);

  return (
    <div className="flex flex-col gap-1">
      {title && (
        <div className="flex items-baseline justify-between text-xs">
          <span className="font-medium">{title}</span>
          <span className="text-muted-foreground tabular-nums">
            {total}
            {valueSuffix}
            {compare ? (
              <span
                className={cn(
                  "ml-1.5 text-[10px]",
                  delta > 0 ? "text-emerald-500" : delta < 0 ? "text-rose-400" : "text-muted-foreground/70",
                )}
                title={`${compareLabel} ${compareTotal}${valueSuffix}`}
              >
                {delta > 0 ? "+" : ""}
                {delta}
              </span>
            ) : null}
          </span>
        </div>
      )}
      {points.length === 0 ? (
        <div className="text-muted-foreground/70 rounded border border-dashed px-2 py-2 text-center text-xs">
          暂无数据
        </div>
      ) : (
        <>
          <div
            className="grid items-end gap-[2px]"
            style={{ height, gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}
          >
            {points.map((p, i) => {
              const prev = compare?.[i]?.value;
              return (
                <div key={p.label} className="flex h-full min-w-[2px] flex-1 flex-col justify-end">
                  {/* 有对比序列时渲染双柱：左灰=上期，右彩=本期。 */}
                  {compare ? (
                    <div className="flex h-full w-full items-end gap-[1px]">
                      <div
                        className="min-w-[1px] flex-1 rounded-sm bg-muted-foreground/25"
                        style={{ height: `${pct(prev ?? 0)}%` }}
                        title={`${compareLabel} ${compare[i]?.label ?? p.label}：${prev ?? 0}${valueSuffix}`}
                      />
                      <div
                        className={cn("min-w-[1px] flex-1 rounded-sm", p.value > 0 ? VIZ_TONE[tone].bar : "bg-muted")}
                        style={{ height: `${pct(p.value)}%`, opacity: p.value > 0 ? 0.9 : 1 }}
                        title={`本期 ${p.label}：${p.value}${valueSuffix}`}
                      />
                    </div>
                  ) : (
                    /* 0 值给一条可见的浅色底座：只画有值的天会让趋势图看起来
                       「只有三天有产出」，而事实是那些天确实没发现 —— 这个信息
                       本身（探索停滞）恰恰是要传达的。 */
                    <div
                      className={cn("w-full rounded-sm", p.value > 0 ? VIZ_TONE[tone].bar : "bg-muted")}
                      style={{
                        // 非零值给 12% 保底高度：真实数据里常有「某天 3800 条、其余天几十条」
                        // 的极端分布，纯线性比例会把小值压成一条看不见的线，图就失去
                        // 分辨力。保底让「有 vs 没有」始终可辨，具体数值靠 tooltip。
                        height: `${pct(p.value)}%`,
                        opacity: p.value > 0 ? 0.9 : 1,
                      }}
                      title={`${p.label}：${p.value}${valueSuffix}`}
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className="text-muted-foreground/70 flex justify-between text-[10px] tabular-nums">
            <span className="inline-flex items-center gap-2">
              {points[0]?.label}
              {compare ? (
                <span className="inline-flex items-center gap-1">
                  <span className={cn("size-1.5 rounded-sm", VIZ_TONE[tone].bar)} />
                  本期
                  <span className="bg-muted-foreground/25 size-1.5 rounded-sm" />
                  {compareLabel}
                </span>
              ) : null}
            </span>
            <span>{points[points.length - 1]?.label}</span>
          </div>
        </>
      )}
    </div>
  );
}

// ── 按时间桶聚合的小工具 ──
//
// 各模块的列表数据（findings / tasks / assets）都带时间戳，但接口不提供
// 时序聚合。这里在前端按天/小时分桶 —— 单页数据量在数百到数千，前端聚合
// 足够快，不值得为它加一个后端端点。
export function bucketByDay(items: { ts: string }[], days = 14): { label: string; value: number }[] {
  const now = new Date();
  const buckets = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    buckets.set(`${d.getMonth() + 1}/${d.getDate()}`, 0);
  }
  for (const it of items) {
    const t = Date.parse(it.ts);
    if (Number.isNaN(t)) continue;
    const d = new Date(t);
    const key = `${d.getMonth() + 1}/${d.getDate()}`;
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return [...buckets.entries()].map(([label, value]) => ({ label, value }));
}

// ── 商业可视化：光环进度 + 渐变面板 ──

/**
 * ProgressRing：带渐变与柔光的环形进度。
 * 用于目标达成率、资产覆盖率这类「一个百分比决定判断」的指标 ——
 * 数字比条形更直观，光环负责提供商业大屏的质感。
 */
export function ProgressRing({
  value,
  label,
  sublabel,
  tone = "blue",
  size = 96,
  stroke = 8,
}: {
  value: number | null | undefined;
  label: string;
  sublabel?: React.ReactNode;
  tone?: VizTone;
  size?: number;
  stroke?: number;
}) {
  const id = React.useId();
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const color = VIZ_TONE[tone].fill;
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="block">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.55} />
              <stop offset="100%" stopColor={color} stopOpacity={1} />
            </linearGradient>
          </defs>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-muted/40"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={`url(#${id})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - pct / 100)}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ filter: `drop-shadow(0 0 6px ${color}66)`, transition: "stroke-dashoffset .6s ease" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold tabular-nums">{Math.round(pct)}%</span>
          <span className="text-muted-foreground text-[10px]">{label}</span>
        </div>
      </div>
      {sublabel ? <div className="text-muted-foreground text-[10px]">{sublabel}</div> : null}
    </div>
  );
}

/**
 * GlowPanel：带柔光渐变的容器。用于任务态势/策略摘要这类「大屏感」区块。
 * 光斑用绝对定位 + blur，pointer-events-none，不影响内容交互。
 */
export function GlowPanel({
  children,
  className,
  tone = "blue",
}: {
  children: React.ReactNode;
  className?: string;
  tone?: VizTone;
}) {
  const color = VIZ_TONE[tone].fill;
  return (
    <div className={cn("relative overflow-hidden rounded-none border bg-transparent p-4", className)}>
      <div
        aria-hidden
        className="pointer-events-none absolute -top-20 -right-16 size-52 rounded-full opacity-20 blur-3xl"
        style={{ background: color }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-24 -left-16 size-48 rounded-full opacity-10 blur-3xl"
        style={{ background: color }}
      />
      <div className="relative">{children}</div>
    </div>
  );
}

/** GradientStat：带色调渐变底的小指标格，比纯边框卡片更有「仪表」感。 */
export function GradientStat({
  label,
  value,
  hint,
  tone = "blue",
  icon,
  compact = false,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: VizTone;
  icon?: React.ReactNode;
  /** 紧凑态：标签与数值同一行，整体更扁，适合工作台顶部的摘要条。 */
  compact?: boolean;
}) {
  const color = VIZ_TONE[tone].fill;
  if (compact) {
    return (
      <div
        className="min-w-0 rounded-md border px-2 py-1.5"
        style={{
          background: `linear-gradient(135deg, ${color}18, transparent 70%)`,
          borderColor: `${color}2e`,
        }}
      >
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="text-muted-foreground truncate text-[10px]">{label}</span>
          <span className="shrink-0 font-semibold text-sm tabular-nums" style={{ color }}>
            {value}
          </span>
        </div>
        {hint ? <div className="text-muted-foreground/75 mt-0.5 truncate text-[9px]">{hint}</div> : null}
      </div>
    );
  }
  return (
    <div
      className="rounded-lg border px-3 py-2.5"
      style={{
        background: `linear-gradient(135deg, ${color}22, transparent 70%)`,
        borderColor: `${color}33`,
      }}
    >
      <div className="text-muted-foreground flex items-center gap-1.5 text-[11px]">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-0.5 text-xl font-semibold tabular-nums" style={{ color }}>
        {value}
      </div>
      {hint ? <div className="text-muted-foreground/80 mt-0.5 truncate text-[10px]">{hint}</div> : null}
    </div>
  );
}
