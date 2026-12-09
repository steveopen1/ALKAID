/**
 * coverage-variants.tsx：任务「覆盖图」tab 的 5 个重构方案（纯预览用）。
 *
 * 五个方案共用同一份数据（/tasks/{id}/coverage + /coverage-graph），只是把
 * 「覆盖了什么 / 还差什么」用五种不同的视觉语言表达，供挑选后再替换正式实现。
 * 全部为 SVG + CSS 手绘，不引入图表库依赖。
 *
 * 主要导出：
 *   - useCoverageData：拉取并聚合覆盖数据
 *   - CoverageVariant1..5：五个方案组件
 *   - COVERAGE_VARIANTS：方案清单（编号/名称/概念/适合场景）
 */
"use client";

import * as React from "react";

import { api } from "@/lib/api";
import type { CoverageGraphData, CoverageGraphNode } from "@/lib/types";
import { cn } from "@/lib/utils";

// ── 数据聚合 ────────────────────────────────────────────────────────────────

const KIND_ORDER = ["endpoint", "service", "ip", "app", "root_domain", "subdomain", "company"] as const;
const KIND_LABEL: Record<string, string> = {
  endpoint: "端点",
  service: "服务",
  ip: "IP",
  app: "应用",
  root_domain: "根域名",
  subdomain: "子域名",
  company: "公司",
};
const KIND_HEX: Record<string, string> = {
  endpoint: "#fb7185",
  service: "#fbbf24",
  ip: "#22d3ee",
  app: "#e879f9",
  root_domain: "#818cf8",
  subdomain: "#60a5fa",
  company: "#8b9bb4",
};
const ZONE_ORDER = ["internet", "boundary", "internal"] as const;
const ZONE_LABEL: Record<string, string> = { internet: "互联网", boundary: "边界", internal: "内网" };
const ZONE_HEX: Record<string, string> = { internet: "#60a5fa", boundary: "#fbbf24", internal: "#34d399" };

type Bucket = { total: number; tested: number };
export type CoverageAgg = {
  nodes: CoverageGraphNode[];
  total: number;
  tested: number;
  pct: number;
  kinds: { key: string; label: string; hex: string; total: number; tested: number; pct: number }[];
  zones: { key: string; label: string; hex: string; total: number; tested: number; pct: number }[];
  matrix: Record<string, Record<string, Bucket>>;
};

function aggregate(graph: CoverageGraphData | null, cov: { tested?: number; denominator?: number } | null): CoverageAgg {
  const nodes = (graph?.nodes ?? []).filter((n) => n.in_scope && n.kind !== "company");
  const kindMap = new Map<string, Bucket>();
  const zoneMap = new Map<string, Bucket>();
  const matrix: Record<string, Record<string, Bucket>> = {};
  for (const n of nodes) {
    const k = kindMap.get(n.kind) ?? { total: 0, tested: 0 };
    k.total += 1;
    if (n.tested) k.tested += 1;
    kindMap.set(n.kind, k);
    const z = n.zone || "boundary";
    const zb = zoneMap.get(z) ?? { total: 0, tested: 0 };
    zb.total += 1;
    if (n.tested) zb.tested += 1;
    zoneMap.set(z, zb);
    matrix[n.kind] = matrix[n.kind] ?? {};
    const mb = matrix[n.kind][z] ?? { total: 0, tested: 0 };
    mb.total += 1;
    if (n.tested) mb.tested += 1;
    matrix[n.kind][z] = mb;
  }
  const kinds = KIND_ORDER.filter((k) => kindMap.has(k)).map((k) => {
    const b = kindMap.get(k)!;
    return { key: k, label: KIND_LABEL[k] ?? k, hex: KIND_HEX[k] ?? "#94a3b8", ...b, pct: b.total ? b.tested / b.total : 0 };
  });
  const zones = ZONE_ORDER.filter((z) => zoneMap.has(z)).map((z) => {
    const b = zoneMap.get(z)!;
    return { key: z, label: ZONE_LABEL[z] ?? z, hex: ZONE_HEX[z] ?? "#94a3b8", ...b, pct: b.total ? b.tested / b.total : 0 };
  });
  const total = nodes.length || cov?.denominator || 0;
  const tested = nodes.length ? nodes.filter((n) => n.tested).length : (cov?.tested ?? 0);
  return { nodes, total, tested, pct: total ? tested / total : 0, kinds, zones, matrix };
}

/** useCoverageData：拉 coverage 汇总 + 覆盖图节点，聚合成五个方案共用的结构。 */
export function useCoverageData(taskId: string) {
  const [data, setData] = React.useState<CoverageAgg | null>(null);
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([api.taskCoverage(taskId).catch(() => null), api.taskCoverageGraph(taskId).catch(() => null)])
      .then(([cov, graph]) => {
        if (!alive) return;
        setData(aggregate(graph, cov));
        setError(graph ? "" : "覆盖图数据读取失败");
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [taskId]);
  return { data, loading, error };
}

// ── 主题 ────────────────────────────────────────────────────────────────────

function useDark() {
  const [dark, setDark] = React.useState(false);
  React.useEffect(() => {
    const el = document.documentElement;
    const read = () => setDark(el.classList.contains("dark"));
    read();
    const mo = new MutationObserver(read);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

type Pal = { grid: string; track: string; text: string; sub: string; card: string };
const PAL_LIGHT: Pal = { grid: "#e2e8f0", track: "#eef2f7", text: "#0f172a", sub: "#64748b", card: "#ffffff" };
const PAL_DARK: Pal = { grid: "#27303f", track: "#1b2330", text: "#e6edf7", sub: "#94a3b8", card: "#0f1520" };

const polar = (cx: number, cy: number, r: number, deg: number) => {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)] as const;
};
const arcPath = (cx: number, cy: number, r: number, from: number, to: number) => {
  if (to - from >= 359.99) {
    const [x1, y1] = polar(cx, cy, r, 0);
    const [x2, y2] = polar(cx, cy, r, 180);
    return `M ${x1} ${y1} A ${r} ${r} 0 1 1 ${x2} ${y2} A ${r} ${r} 0 1 1 ${x1} ${y1}`;
  }
  const [x1, y1] = polar(cx, cy, r, from);
  const [x2, y2] = polar(cx, cy, r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
};
const pctText = (v: number) => `${Math.round(v * 100)}%`;

// ── 方案 1：星环（Orbit Rings）──────────────────────────────────────────────

export function CoverageVariant1({ agg }: { agg: CoverageAgg }) {
  const dark = useDark();
  const pal = dark ? PAL_DARK : PAL_LIGHT;
  const S = 420;
  const cx = S / 2;
  const cy = S / 2;
  // 外圈：每个资产一个点，按类型分段
  const sectors: { key: string; from: number; to: number; hex: string }[] = [];
  let cursor = 0;
  for (const k of agg.kinds) {
    const span = (k.total / Math.max(1, agg.total)) * 360;
    sectors.push({ key: k.key, from: cursor, to: cursor + span, hex: k.hex });
    cursor += span;
  }
  const dots = (() => {
    const out: { x: number; y: number; hex: string; tested: boolean; label: string }[] = [];
    const counters: Record<string, number> = {};
    for (const n of agg.nodes) {
      const s = sectors.find((x) => x.key === n.kind);
      if (!s) continue;
      const i = (counters[n.kind] = (counters[n.kind] ?? 0) + 1);
      const cnt = agg.kinds.find((k) => k.key === n.kind)?.total ?? 1;
      const t = (i - 0.5) / Math.max(1, cnt);
      const deg = s.from + t * (s.to - s.from);
      const r = 178;
      const [x, y] = polar(cx, cy, r, deg);
      out.push({ x, y, hex: s.hex, tested: n.tested, label: n.label });
    }
    return out;
  })();
  const zoneArcs = (() => {
    let from = 0;
    return agg.zones.map((z) => {
      const span = (z.total / Math.max(1, agg.total)) * 360;
      const seg = { ...z, from, to: from + span };
      from += span;
      return seg;
    });
  })();
  const totalDeg = 360 * agg.pct;

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
      <svg width={S} height={S} viewBox={`0 0 ${S} ${S}`} className="mx-auto shrink-0">
        <defs>
          <radialGradient id="cv1-glow" cx="50%" cy="50%" r="50%">
            <stop offset="55%" stopColor={dark ? "#0b1220" : "#f8fafc"} stopOpacity="0" />
            <stop offset="100%" stopColor={dark ? "#0b1220" : "#e2e8f0"} stopOpacity="0.85" />
          </radialGradient>
          <linearGradient id="cv1-arc" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        <circle cx={cx} cy={cy} r={200} fill="url(#cv1-glow)" />
        {[200, 172, 140, 96, 66].map((r) => (
          <circle key={r} cx={cx} cy={cy} r={r} fill="none" stroke={pal.grid} strokeWidth={0.6} strokeDasharray="2 6" />
        ))}
        {/* 外圈：资产点阵 */}
        {dots.map((d, i) => (
          <circle
            key={i}
            cx={d.x}
            cy={d.y}
            r={d.tested ? 3.1 : 2.4}
            fill={d.tested ? d.hex : "none"}
            stroke={d.hex}
            strokeWidth={d.tested ? 0 : 1}
            opacity={d.tested ? 0.95 : 0.5}
          >
            <title>{`${d.label} · ${d.tested ? "已测" : "未测"}`}</title>
          </circle>
        ))}
        {/* 环 2：按 zone 分段，亮段=已测部分 */}
        {zoneArcs.map((z) => (
          <g key={z.key}>
            <path d={arcPath(cx, cy, 140, z.from + 0.8, z.to - 0.8)} fill="none" stroke={pal.track} strokeWidth={12} strokeLinecap="round" />
            <path
              d={arcPath(cx, cy, 140, z.from + 0.8, z.from + 0.8 + (z.to - z.from - 1.6) * z.pct)}
              fill="none"
              stroke={z.hex}
              strokeWidth={12}
              strokeLinecap="round"
              opacity={0.95}
            />
          </g>
        ))}
        {/* 环 1：总覆盖率 */}
        <path d={arcPath(cx, cy, 96, 0, 360)} fill="none" stroke={pal.track} strokeWidth={16} strokeLinecap="round" />
        <path d={arcPath(cx, cy, 96, 0, Math.max(2, totalDeg))} fill="none" stroke="url(#cv1-arc)" strokeWidth={16} strokeLinecap="round" />
        <text x={cx} y={cy - 4} textAnchor="middle" fontSize={40} fontWeight={700} fill={pal.text} style={{ fontVariantNumeric: "tabular-nums" }}>
          {pctText(agg.pct)}
        </text>
        <text x={cx} y={cy + 20} textAnchor="middle" fontSize={11} fill={pal.sub}>
          已测 {agg.tested} / {agg.total}
        </text>
      </svg>
      <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
        {agg.kinds.map((k) => (
          <div key={k.key} className="flex min-w-0 items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5">
            <span className="size-2 shrink-0 rounded-full" style={{ background: k.hex, boxShadow: `0 0 8px ${k.hex}` }} />
            <span className="min-w-0 flex-1 truncate text-xs">{k.label}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {k.tested}/{k.total}
            </span>
            <span className="w-14 shrink-0">
              <span className="block h-1 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full" style={{ width: `${Math.max(3, k.pct * 100)}%`, background: k.hex }} />
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── 方案 2：覆盖矩阵（Matrix）────────────────────────────────────────────────

function rgbaOf(hex: string, alpha: number) {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function CoverageVariant2({ agg }: { agg: CoverageAgg }) {
  const dark = useDark();
  const pal = dark ? PAL_DARK : PAL_LIGHT;
  const R = 74;
  const ring = 2 * Math.PI * R;
  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1 overflow-x-auto">
        <div className="min-w-[540px]">
          <div className="mb-2 flex items-center gap-2 pl-[72px] text-[11px] text-muted-foreground">
            {agg.zones.map((z) => (
              <div key={z.key} className="flex-1 text-center">
                <span className="inline-flex items-center gap-1">
                  <span className="size-1.5 rounded-full" style={{ background: z.hex }} />
                  {z.label}
                </span>
              </div>
            ))}
          </div>
          {agg.kinds.map((k) => (
            <div key={k.key} className="mb-1.5 flex items-center gap-2">
              <div className="flex w-16 shrink-0 items-center gap-1.5 text-xs">
                <span className="size-1.5 shrink-0 rounded-full" style={{ background: k.hex }} />
                <span className="truncate">{k.label}</span>
              </div>
              {agg.zones.map((z) => {
                const b = agg.matrix[k.key]?.[z.key] ?? { total: 0, tested: 0 };
                const ratio = b.total ? b.tested / b.total : 0;
                return (
                  <div
                    key={z.key}
                    className="relative flex h-14 min-w-0 flex-1 flex-col justify-between overflow-hidden rounded-md border border-border/60 px-2 py-1.5"
                    style={{ background: b.total ? rgbaOf(k.hex, 0.08 + ratio * 0.42) : pal.track }}
                    title={`${k.label} × ${z.label}：已测 ${b.tested}/${b.total}`}
                  >
                    <span className="text-[11px] tabular-nums text-foreground/90">
                      {b.total ? `${b.tested}/${b.total}` : "—"}
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${b.total ? Math.max(2, ratio * 100) : 0}%`, background: "#10b981" }}
                        />
                      </span>
                      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{pctText(ratio)}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-4 lg:flex-col lg:items-center">
        <svg width={190} height={190} viewBox="0 0 190 190">
          <circle cx={95} cy={95} r={R} fill="none" stroke={pal.track} strokeWidth={16} />
          <circle
            cx={95}
            cy={95}
            r={R}
            fill="none"
            stroke="#10b981"
            strokeWidth={16}
            strokeLinecap="round"
            strokeDasharray={`${ring * agg.pct} ${ring}`}
            transform="rotate(-90 95 95)"
          />
          <text x={95} y={92} textAnchor="middle" fontSize={30} fontWeight={700} fill={pal.text}>
            {pctText(agg.pct)}
          </text>
          <text x={95} y={112} textAnchor="middle" fontSize={10} fill={pal.sub}>
            整体覆盖
          </text>
        </svg>
        <div className="space-y-1 text-xs text-muted-foreground">
          <div>
            已测 <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{agg.tested}</span> /{" "}
            {agg.total}
          </div>
          <div>
            缺口 <span className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">{agg.total - agg.tested}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── 方案 3：流量桑基（Sankey）───────────────────────────────────────────────

type SankeyNode = { key: string; value: number; y0: number; y1: number };

function layoutColumn(items: { key: string; value: number }[], H: number, gap: number): SankeyNode[] {
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  const usable = H - gap * Math.max(0, items.length - 1);
  let y = 0;
  return items.map((i) => {
    const h = (i.value / total) * usable;
    const node = { ...i, y0: y, y1: y + h };
    y += h + gap;
    return node;
  });
}

export function CoverageVariant3({ agg }: { agg: CoverageAgg }) {
  const dark = useDark();
  const pal = dark ? PAL_DARK : PAL_LIGHT;
  const W = 780;
  const H = 380;
  const X1 = 70;
  const X2 = 360;
  const X3 = 660;
  const NW = 90;
  const zoneNodes = layoutColumn(agg.zones.map((z) => ({ key: z.key, value: z.total })), H, 26);
  const kindNodes = layoutColumn(agg.kinds.map((k) => ({ key: k.key, value: k.total })), H, 14);
  const statusNodes = layoutColumn(
    [
      { key: "tested", value: agg.tested },
      { key: "untested", value: agg.total - agg.tested },
    ],
    H,
    26,
  );
  const zoneOffset: Record<string, number> = {};
  const kindOffset: Record<string, number> = {};
  const statusOffset: Record<string, number> = {};
  for (const z of zoneNodes) zoneOffset[z.key] = z.y0;
  for (const k of kindNodes) kindOffset[k.key] = k.y0;
  for (const s of statusNodes) statusOffset[s.key] = s.y0;

  const ribbons: { d: string; fill: string; opacity: number; title: string }[] = [];
  // zone → kind
  for (const z of agg.zones) {
    for (const k of agg.kinds) {
      const v = agg.matrix[k.key]?.[z.key]?.total ?? 0;
      if (!v) continue;
      const hz = (v / Math.max(1, z.total)) * (zoneNodes.find((n) => n.key === z.key)!.y1 - zoneNodes.find((n) => n.key === z.key)!.y0);
      const hk = (v / Math.max(1, k.total)) * (kindNodes.find((n) => n.key === k.key)!.y1 - kindNodes.find((n) => n.key === k.key)!.y0);
      const ya0 = zoneOffset[z.key];
      const yb0 = kindOffset[k.key];
      const mx = (X1 + NW + X2) / 2;
      ribbons.push({
        d: `M ${X1 + NW} ${ya0} C ${mx} ${ya0}, ${mx} ${yb0}, ${X2} ${yb0} L ${X2} ${yb0 + hk} C ${mx} ${yb0 + hk}, ${mx} ${ya0 + hz}, ${X1 + NW} ${ya0 + hz} Z`,
        fill: z.hex,
        opacity: 0.34,
        title: `${z.label} → ${k.label}：${v}`,
      });
      zoneOffset[z.key] += hz;
      kindOffset[k.key] += hk;
    }
  }
  // kind → 状态
  const kindCursor: Record<string, number> = {};
  for (const k of kindNodes) kindCursor[k.key] = k.y0;
  for (const k of agg.kinds) {
    const segs = [
      { key: "tested", v: k.tested, color: "#10b981", label: "已测" },
      { key: "untested", v: k.total - k.tested, color: dark ? "#3b4658" : "#cbd5e1", label: "未测" },
    ];
    for (const seg of segs) {
      if (!seg.v) continue;
      const kn = kindNodes.find((n) => n.key === k.key)!;
      const hk = (seg.v / Math.max(1, k.total)) * (kn.y1 - kn.y0);
      const sn = statusNodes.find((n) => n.key === seg.key)!;
      const hs = (seg.v / Math.max(1, statusNodes.find((n) => n.key === seg.key)!.value)) * (sn.y1 - sn.y0);
      const ya0 = kindCursor[k.key];
      const yb0 = statusOffset[seg.key];
      const mx = (X2 + NW + X3) / 2;
      ribbons.push({
        d: `M ${X2 + NW} ${ya0} C ${mx} ${ya0}, ${mx} ${yb0}, ${X3} ${yb0} L ${X3} ${yb0 + hs} C ${mx} ${yb0 + hs}, ${mx} ${ya0 + hk}, ${X2 + NW} ${ya0 + hk} Z`,
        fill: seg.color,
        opacity: seg.key === "tested" ? 0.5 : 0.35,
        title: `${k.label} → ${seg.label}：${seg.v}`,
      });
      kindCursor[k.key] += hk;
      statusOffset[seg.key] += hs;
    }
  }

  return (
    <div className="overflow-x-auto">
      <svg width={W} height={H + 40} viewBox={`0 0 ${W} ${H + 40}`} className="min-w-[700px]">
        {ribbons.map((r, i) => (
          <path key={i} d={r.d} fill={r.fill} opacity={r.opacity} style={{ mixBlendMode: dark ? "screen" : "multiply" }}>
            <title>{r.title}</title>
          </path>
        ))}
        {zoneNodes.map((n) => {
          const z = agg.zones.find((x) => x.key === n.key)!;
          return (
            <g key={n.key}>
              <rect x={X1} y={n.y0} width={NW} height={Math.max(3, n.y1 - n.y0)} rx={5} fill={z.hex} opacity={0.9} />
              <text x={X1 - 10} y={n.y0 - 6} textAnchor="end" fontSize={11} fill={pal.sub}>
                {z.label}
              </text>
              <text x={X1 + NW / 2} y={n.y0 + Math.max(12, (n.y1 - n.y0) / 2 + 4)} textAnchor="middle" fontSize={11} fontWeight={600} fill="#0b1220">
                {z.total}
              </text>
            </g>
          );
        })}
        {kindNodes.map((n) => {
          const k = agg.kinds.find((x) => x.key === n.key)!;
          return (
            <g key={n.key}>
              <rect x={X2} y={n.y0} width={NW} height={Math.max(3, n.y1 - n.y0)} rx={5} fill={k.hex} opacity={0.92} />
              <text x={X2 + NW / 2} y={n.y0 - 6} textAnchor="middle" fontSize={10} fill={pal.sub}>
                {k.label}
              </text>
              <text x={X2 + NW / 2} y={n.y0 + Math.max(12, (n.y1 - n.y0) / 2 + 4)} textAnchor="middle" fontSize={11} fontWeight={600} fill="#0b1220">
                {k.total}
              </text>
            </g>
          );
        })}
        {statusNodes.map((n) => {
          const tested = n.key === "tested";
          return (
            <g key={n.key}>
              <rect
                x={X3}
                y={n.y0}
                width={NW}
                height={Math.max(3, n.y1 - n.y0)}
                rx={5}
                fill={tested ? "#10b981" : dark ? "#3b4658" : "#cbd5e1"}
              />
              <text x={X3 + NW + 10} y={n.y0 + Math.max(12, (n.y1 - n.y0) / 2 + 4)} fontSize={11} fill={pal.text}>
                {tested ? "已测" : "未测"} {n.value}
              </text>
            </g>
          );
        })}
        <text x={X1 + NW / 2} y={H + 24} textAnchor="middle" fontSize={10} fill={pal.sub}>
          空间分区
        </text>
        <text x={X2 + NW / 2} y={H + 24} textAnchor="middle" fontSize={10} fill={pal.sub}>
          资产类型
        </text>
        <text x={X3 + NW / 2} y={H + 24} textAnchor="middle" fontSize={10} fill={pal.sub}>
          覆盖状态
        </text>
      </svg>
    </div>
  );
}

// ── 方案 4：磁贴树图（Treemap）─────────────────────────────────────────────

type Tile = { key: string; value: number; x: number; y: number; w: number; h: number };

/** squarify：按面积铺满矩形，尽量保持近正方形（标准 worst-ratio 算法简化版）。 */
function squarify(items: { key: string; value: number }[], W: number, H: number): Tile[] {
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  const scaled = items
    .slice()
    .sort((a, b) => b.value - a.value)
    .map((i) => ({ ...i, area: (i.value / total) * W * H }));
  const out: Tile[] = [];
  let x = 0;
  let y = 0;
  let w = W;
  let h = H;
  let row: typeof scaled = [];
  const worst = (r: typeof scaled, side: number) => {
    const sum = r.reduce((s, i) => s + i.area, 0);
    if (!sum) return Infinity;
    const max = Math.max(...r.map((i) => i.area));
    const min = Math.min(...r.map((i) => i.area));
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };
  const flush = () => {
    if (!row.length) return;
    const sum = row.reduce((s, i) => s + i.area, 0);
    if (w >= h) {
      const colW = sum / Math.max(1, h);
      let cy = y;
      for (const it of row) {
        const ih = it.area / Math.max(1, colW);
        out.push({ key: it.key, value: it.value, x, y: cy, w: colW, h: ih });
        cy += ih;
      }
      x += colW;
      w -= colW;
    } else {
      const rowH = sum / Math.max(1, w);
      let cx = x;
      for (const it of row) {
        const iw = it.area / Math.max(1, rowH);
        out.push({ key: it.key, value: it.value, x: cx, y, w: iw, h: rowH });
        cx += iw;
      }
      y += rowH;
      h -= rowH;
    }
    row = [];
  };
  for (const it of scaled) {
    const side = Math.min(w, h);
    if (row.length && worst([...row, it], side) > worst(row, side)) flush();
    row.push(it);
  }
  flush();
  return out;
}

export function CoverageVariant4({ agg }: { agg: CoverageAgg }) {
  const dark = useDark();
  const pal = dark ? PAL_DARK : PAL_LIGHT;
  const W = 760;
  const H = 360;
  const tiles = squarify(
    agg.kinds.map((k) => ({ key: k.key, value: k.total })),
    W,
    H,
  );
  return (
    <div className="overflow-x-auto">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="min-w-[680px]">
        <defs>
          <filter id="cv4-shadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodOpacity="0.35" />
          </filter>
        </defs>
        {tiles.map((t) => {
          const k = agg.kinds.find((x) => x.key === t.key)!;
          // 内层按 zone 切分（竖条），颜色深浅 = 该 zone 的已测比例
          const zones = agg.zones.filter((z) => (agg.matrix[k.key]?.[z.key]?.total ?? 0) > 0);
          const zoneTotal = zones.reduce((s, z) => s + (agg.matrix[k.key]?.[z.key]?.total ?? 0), 0) || 1;
          let cx = t.x;
          const pad = 3;
          return (
            <g key={t.key}>
              <rect
                x={t.x + 1}
                y={t.y + 1}
                width={Math.max(0, t.w - 2)}
                height={Math.max(0, t.h - 2)}
                rx={7}
                fill={rgbaOf(k.hex, dark ? 0.16 : 0.1)}
                stroke={rgbaOf(k.hex, 0.5)}
                filter="url(#cv4-shadow)"
              />
              {zones.map((z) => {
                const b = agg.matrix[k.key][z.key];
                const w = ((b.total / zoneTotal) * Math.max(0, t.w - pad * 2)) || 0;
                const ratio = b.total ? b.tested / b.total : 0;
                const h = Math.max(0, t.h - pad * 2);
                const g = (
                  <g key={z.key}>
                    <rect
                      x={cx}
                      y={t.y + pad}
                      width={Math.max(0, w - 2)}
                      height={h}
                      rx={5}
                      fill={rgbaOf(z.hex, 0.12 + ratio * 0.55)}
                    >
                      <title>{`${k.label} · ${z.label}：已测 ${b.tested}/${b.total}`}</title>
                    </rect>
                    {w > 46 && h > 30 ? (
                      <text x={cx + 7} y={t.y + pad + 15} fontSize={9} fill={pal.sub}>
                        {z.label} {pctText(ratio)}
                      </text>
                    ) : null}
                  </g>
                );
                cx += w;
                return g;
              })}
              {t.w > 90 ? (
                <>
                  <text x={t.x + 9} y={t.y + t.h - 22} fontSize={12} fontWeight={600} fill={pal.text}>
                    {k.label}
                  </text>
                  <text x={t.x + 9} y={t.y + t.h - 9} fontSize={10} fill={pal.sub}>
                    {k.tested}/{k.total} · {pctText(k.pct)}
                  </text>
                </>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ── 方案 5：蜂巢 HUD（Honeycomb + Radar）───────────────────────────────────

function hexPoints(cx: number, cy: number, r: number) {
  return Array.from({ length: 6 }, (_, i) => {
    const deg = 60 * i - 30;
    const rad = (Math.PI / 180) * deg;
    return `${cx + r * Math.cos(rad)},${cy + r * Math.sin(rad)}`;
  }).join(" ");
}

export function CoverageVariant5({ agg }: { agg: CoverageAgg }) {
  const dark = useDark();
  const pal = dark ? PAL_DARK : PAL_LIGHT;
  const R = 52;
  const gap = 8;
  const hexW = Math.sqrt(3) * R;
  const hexH = 2 * R;
  const cols = 4;
  const rows = Math.ceil(agg.kinds.length / cols);
  const SW = Math.ceil(cols * (hexW + gap) + hexW / 2 + 20);
  const SH = Math.ceil(rows * (hexH * 0.78 + gap) + 20);
  const RC = 96;
  const radarR = 78;
  const axes = Math.max(3, agg.kinds.length);

  return (
    <div className="flex flex-col items-center gap-6 lg:flex-row lg:items-center lg:justify-center">
      <svg width={SW} height={SH} viewBox={`0 0 ${SW} ${SH}`} className="shrink-0">
        {agg.kinds.map((k, i) => {
          const row = Math.floor(i / cols);
          const col = i % cols;
          const offset = row % 2 ? (hexW + gap) / 2 : 0;
          const cx = hexW / 2 + 10 + col * (hexW + gap) + offset;
          const cy = hexH / 2 + 10 + row * (hexH * 0.78 + gap);
          const clipId = `cv5-clip-${k.key}`;
          const points = hexPoints(cx, cy, R - 2);
          const fillH = Math.max(0, (R * 2 - 4) * k.pct);
          return (
            <g key={k.key}>
              <defs>
                <clipPath id={clipId}>
                  <polygon points={points} />
                </clipPath>
                <linearGradient id={`cv5-g-${k.key}`} x1="0" y1="1" x2="0" y2="0">
                  <stop offset="0%" stopColor={k.hex} stopOpacity={0.95} />
                  <stop offset="100%" stopColor={k.hex} stopOpacity={0.55} />
                </linearGradient>
              </defs>
              <polygon points={points} fill={pal.track} stroke={rgbaOf(k.hex, 0.55)} strokeWidth={1.2} />
              <g clipPath={`url(#${clipId})`}>
                <rect x={cx - R} y={cy + R - 2 - fillH} width={R * 2} height={fillH} fill={`url(#cv5-g-${k.key})`} />
              </g>
              <polygon points={points} fill="none" stroke={rgbaOf(k.hex, 0.9)} strokeWidth={1.6} />
              <text x={cx} y={cy + 1} textAnchor="middle" fontSize={13} fontWeight={700} fill={pal.text}>
                {pctText(k.pct)}
              </text>
              <text x={cx} y={cy + 15} textAnchor="middle" fontSize={9} fill={pal.sub}>
                {k.label}
              </text>
            </g>
          );
        })}
      </svg>
      <svg width={RC * 2 + 40} height={RC * 2 + 40} viewBox={`0 0 ${RC * 2 + 40} ${RC * 2 + 40}`} className="shrink-0">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <polygon
            key={f}
            points={Array.from({ length: axes }, (_, i) => {
              const deg = (360 / axes) * i;
              return polar(RC + 20, RC + 20, radarR * f, deg).join(",");
            }).join(" ")}
            fill="none"
            stroke={pal.grid}
            strokeWidth={0.7}
            strokeDasharray={f === 1 ? undefined : "2 4"}
          />
        ))}
        {Array.from({ length: axes }, (_, i) => {
          const deg = (360 / axes) * i;
          const [x, y] = polar(RC + 20, RC + 20, radarR, deg);
          return <line key={i} x1={RC + 20} y1={RC + 20} x2={x} y2={y} stroke={pal.grid} strokeWidth={0.7} />;
        })}
        <polygon
          points={agg.kinds
            .map((k, i) => {
              const deg = (360 / axes) * i;
              return polar(RC + 20, RC + 20, Math.max(3, radarR * k.pct), deg).join(",");
            })
            .join(" ")}
          fill="rgba(16,185,129,0.22)"
          stroke="#10b981"
          strokeWidth={2}
        />
        {agg.kinds.map((k, i) => {
          const deg = (360 / axes) * i;
          const [lx, ly] = polar(RC + 20, RC + 20, radarR + 16, deg);
          return (
            <text key={k.key} x={lx} y={ly + 3} textAnchor="middle" fontSize={9} fill={pal.sub}>
              {k.label}
            </text>
          );
        })}
        <text x={RC + 20} y={RC + 16} textAnchor="middle" fontSize={22} fontWeight={700} fill={pal.text}>
          {pctText(agg.pct)}
        </text>
        <text x={RC + 20} y={RC + 32} textAnchor="middle" fontSize={9} fill={pal.sub}>
          整体覆盖
        </text>
      </svg>
    </div>
  );
}

// ── 方案清单 ────────────────────────────────────────────────────────────────

export const COVERAGE_VARIANTS = [
  {
    id: 1,
    name: "星环 · Orbit",
    oneLiner: "总覆盖率主环 + 空间分区副环 + 每个资产一颗星点",
    fit: "延续 ALKAID 太空主题，适合做任务详情主视图",
    Comp: CoverageVariant1,
  },
  {
    id: 2,
    name: "覆盖矩阵 · Matrix",
    oneLiner: "资产类型 × 空间分区的热力格，空格子就是缺口",
    fit: "最适合“哪里没测”的排查，表格式信息密度",
    Comp: CoverageVariant2,
  },
  {
    id: 3,
    name: "流量桑基 · Sankey",
    oneLiner: "分区 → 类型 → 已测/未测 的带宽流动",
    fit: "汇报与讲解最直观，能看出覆盖漏斗",
    Comp: CoverageVariant3,
  },
  {
    id: 4,
    name: "磁贴树图 · Treemap",
    oneLiner: "面积 = 资产数量，色深 = 该分区覆盖率",
    fit: "资产类型不均衡时最能体现“大头在哪”",
    Comp: CoverageVariant4,
  },
  {
    id: 5,
    name: "蜂巢 HUD · Honeycomb",
    oneLiner: "每类一个六边形，液面高度 = 覆盖率 + 雷达图",
    fit: "科幻 HUD 感最强，适合大屏/演示",
    Comp: CoverageVariant5,
  },
] as const;
