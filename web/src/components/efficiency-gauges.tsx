/**
 * efficiency-gauges.tsx：仪表盘式的效率读数（速度表 / 转速表 / 水温 / 油量）。
 *
 * 为什么自己做：站内没有指针式仪表，而「执行效率」天然是「发动机工况」的隐喻 ——
 * 吞吐是时速、占用率是转速、LLM 延迟是水温、待办队列是油量。用指针 + 刻度 + 红区
 * 表达，比一堆数字更符合用户"一眼看出快慢"的诉求。
 *
 * 实现：纯 SVG + CSS transition，不引第三方图表库；角度 -120°..+120°（240° 扫角），
 * 数值变化时指针 600ms 缓动走过去，超过红区自动亮起红线光晕。
 *
 * 背光模仿汽车仪表：任务跑起来（发动机运转，lit=true）时整组表盘全亮，色区和刻度
 * 加实，数字和指针带柔和光晕；熄火待机时保持压暗，突出运转/待机的亮度对比。
 *
 * 主要导出：
 *   - EngineGauge：单只指针表（含刻度、色区、数字读数、红区提示）
 *   - IndicatorLights：仪表警告灯（ok / warn / bad 三态）
 */

"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export type GaugeTone = "blue" | "amber" | "rose";

// 与 components/biz-viz 的 VIZ_TONE 同一套色值：常态蓝、预警琥珀、异常玫红。
const TONE_HEX: Record<GaugeTone, string> = {
  blue: "#3b82f6",
  amber: "#f59e0b",
  rose: "#f43f5e",
};

const START_DEG = -120;
const SWEEP_DEG = 240;

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, from: number, to: number) {
  const a = polar(cx, cy, r, from);
  const b = polar(cx, cy, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

export function EngineGauge({
  label,
  unit,
  value,
  min = 0,
  max = 100,
  warnAt,
  redAt,
  hint,
  icon,
  format,
  className,
  /** 发动机是否在运转：运转时点亮整组仪表的背光、刻度、色区和指针光晕。 */
  lit = false,
  /** 自检序号：每次变化触发一次「扫针」（0→满量程→回落），模拟启动自检。 */
  igniteSeq = 0,
}: {
  label: string;
  unit?: string;
  value: number;
  min?: number;
  max?: number;
  /** 进入该值（含）后仪表转琥珀。 */
  warnAt?: number;
  /** 进入该值（含）后转红并亮光晕（红区）。 */
  redAt?: number;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  format?: (v: number) => string;
  className?: string;
  lit?: boolean;
  igniteSeq?: number;
}) {
  // 用 React 生成的合法 id：label 含空格/中文，直接拼进 SVG id 会让 url(#...) 失效。
  const uid = React.useId().replace(/:/g, "");
  const bezelId = `gauge-bezel-${uid}`;
  const glowId = `gauge-glow-${uid}`;
  // 启动自检：指针先打到满量程，再缓动回真实值（真车仪表点火就是这个动作）。
  const [sweeping, setSweeping] = React.useState(true);
  React.useEffect(() => {
    setSweeping(true);
    const t = window.setTimeout(() => setSweeping(false), 650);
    return () => window.clearTimeout(t);
  }, [igniteSeq]);

  const span = Math.max(1e-6, max - min);
  const ratio = Math.min(1, Math.max(0, (value - min) / span));
  const tone: GaugeTone = redAt !== undefined && value >= redAt ? "rose" : warnAt !== undefined && value >= warnAt ? "amber" : "blue";
  const color = TONE_HEX[tone];
  const angle = sweeping ? START_DEG + SWEEP_DEG : START_DEG + ratio * SWEEP_DEG;

  const CX = 100;
  const CY = 100;
  const R = 76;

  const ticks = Array.from({ length: 11 }, (_, i) => {
    const deg = START_DEG + (i / 10) * SWEEP_DEG;
    const major = i % 5 === 0;
    const p1 = polar(CX, CY, R - (major ? 13 : 8), deg);
    const p2 = polar(CX, CY, R - 2, deg);
    return { deg, major, p1, p2 };
  });

  // 色区：安全段 / 预警段 / 红区
  const warnRatio = warnAt !== undefined ? Math.min(1, Math.max(0, (warnAt - min) / span)) : 0.66;
  const redRatio = redAt !== undefined ? Math.min(1, Math.max(0, (redAt - min) / span)) : 0.85;
  const degOf = (r: number) => START_DEG + r * SWEEP_DEG;

  return (
    <div className={cn("relative flex select-none flex-col items-center", className)}>
      <svg
        viewBox="0 0 200 132"
        className={cn(
          "w-full max-w-[210px] transition-[opacity,filter] duration-500",
          lit ? "opacity-100" : "opacity-55",
        )}
        style={lit ? { filter: `drop-shadow(0 0 6px ${color}70) drop-shadow(0 0 20px ${color}33)` } : undefined}
      >
        <defs>
          <radialGradient id={bezelId} cx="50%" cy="62%" r="62%">
            <stop offset="0%" stopColor={lit ? color : "currentColor"} stopOpacity={lit ? 0.22 : 0.06} />
            <stop offset="70%" stopColor={lit ? color : "currentColor"} stopOpacity={lit ? 0.10 : 0.03} />
            <stop offset="100%" stopColor={lit ? color : "currentColor"} stopOpacity={lit ? 0.20 : 0.09} />
          </radialGradient>
          <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* 表盘底 */}
        <circle
          cx={CX}
          cy={CY}
          r={R + 14}
          fill={`url(#${bezelId})`}
          stroke="currentColor"
          strokeOpacity={lit ? 0.24 : 0.12}
        />

        {/* 三段色区 */}
        <path d={arcPath(CX, CY, R, START_DEG, degOf(warnRatio))} fill="none" stroke="#3b82f6" strokeOpacity={lit ? 0.86 : 0.18} strokeWidth={10} strokeLinecap="round" />
        <path d={arcPath(CX, CY, R, degOf(warnRatio), degOf(redRatio))} fill="none" stroke="#f59e0b" strokeOpacity={lit ? 0.82 : 0.2} strokeWidth={10} />
        <path d={arcPath(CX, CY, R, degOf(redRatio), START_DEG + SWEEP_DEG)} fill="none" stroke="#f43f5e" strokeOpacity={value >= (redAt ?? max) ? 0.95 : lit ? 0.68 : 0.16} strokeWidth={10} strokeLinecap="round" />

        {/* 刻度 */}
        {ticks.map((t) => (
          <line
            key={t.deg}
            x1={t.p1.x}
            y1={t.p1.y}
            x2={t.p2.x}
            y2={t.p2.y}
            stroke="currentColor"
            strokeOpacity={t.major ? (lit ? 0.95 : 0.55) : lit ? 0.62 : 0.25}
            strokeWidth={t.major ? 1.6 : 1}
          />
        ))}

        {/* 指针 */}
        <g
          style={{
            transform: `rotate(${angle}deg)`,
            transformOrigin: `${CX}px ${CY}px`,
            transition: "transform 700ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          <line
            x1={CX}
            y1={CY + 10}
            x2={CX}
            y2={CY - (R - 16)}
            stroke={color}
            strokeWidth={3}
            strokeLinecap="round"
            filter={lit || tone === "rose" ? `url(#${glowId})` : undefined}
          />
        </g>
        <circle cx={CX} cy={CY} r={7} style={{ fill: "var(--card)" }} stroke={color} strokeWidth={2.5} />
        <circle cx={CX} cy={CY} r={2.2} fill={color} />
      </svg>

      {/* 数字读数（贴表盘下沿） */}
      <div className="-mt-6 flex flex-col items-center">
        <div className="flex items-baseline gap-1">
          <span
            className="text-2xl font-semibold tabular-nums"
            style={{ color, textShadow: lit ? `0 0 14px ${color}59` : undefined }}
          >
            {format ? format(value) : Math.round(value)}
          </span>
          {unit ? <span className="text-muted-foreground text-[10px]">{unit}</span> : null}
        </div>
        <div className="text-muted-foreground flex items-center gap-1 text-[10px] tracking-wide uppercase">
          {icon}
          {label}
        </div>
      </div>
      {hint ? <div className="text-muted-foreground/80 mt-0.5 text-[10px]">{hint}</div> : null}
    </div>
  );
}

/** 仪表警告灯：比一段结论文字更快传达「哪一项异常」。 */
export function IndicatorLights({
  lights,
  selfTest = false,
}: {
  lights: { label: string; level: "ok" | "warn" | "bad"; detail: string }[];
  /** 启动自检：所有灯同时点亮（真车仪表点火的自检），随后回落真实状态。 */
  selfTest?: boolean;
}) {
  const color = { ok: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-rose-500" } as const;
  const ring = { ok: "shadow-emerald-500/40", warn: "shadow-amber-500/40", bad: "shadow-rose-500/40" } as const;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {lights.map((l) => (
        <span key={l.label} className="inline-flex items-center gap-1.5" title={l.detail}>
          <span
            className={cn(
              "size-2 rounded-full shadow-[0_0_8px_1px] transition-colors duration-300",
              selfTest ? "bg-sky-400 animate-pulse" : color[l.level],
              selfTest ? "shadow-sky-400/50" : ring[l.level],
              !selfTest && l.level !== "ok" && "animate-pulse",
            )}
          />
          <span className={cn("text-[10px] tracking-wide uppercase", l.level === "ok" ? "text-muted-foreground" : "font-medium")}>
            {l.label}
          </span>
        </span>
      ))}
    </div>
  );
}
