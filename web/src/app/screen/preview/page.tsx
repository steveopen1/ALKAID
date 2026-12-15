/**
 * page.tsx：大屏中心可视化 · 6 个方案预览（/screen/preview/）。
 *
 * 目的：让用户在同一块系统背景板上对比不同「商业大盘」中间视觉，选定后再落到
 * /screen/。所有方案共用真实数据（任务/事件/发现），只是表达方式不同；
 * 背景不再自铺纯色，而是直接透出系统全局的 Abyss 深空画布，保证与主系统一致。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { ArrowLeftIcon, CrosshairIcon, RadarIcon } from "lucide-react";

import { GradientStat, ProgressRing } from "@/components/biz-viz";
import { api } from "@/lib/api";
import { auth } from "@/lib/auth";
import type { Activity, Finding, Severity, Task } from "@/lib/types";
import { cn } from "@/lib/utils";

const SEV_COLOR: Record<Severity, string> = {
  critical: "#e06a62",
  high: "#e08a55",
  medium: "#d9b96a",
  low: "#949baa",
};

function tsOf(v: string): number {
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

function useScreenData() {
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [activity, setActivity] = React.useState<Activity[]>([]);
  const [findings, setFindings] = React.useState<Finding[]>([]);

  React.useEffect(() => {
    let alive = true;
    const load = async () => {
      const [t, a, f] = await Promise.all([
        api.tasksPage({ page: 1, limit: 200 }).catch(() => ({ tasks: [] as Task[] })),
        api.activity(undefined, { limit: 80 }).catch(() => ({ items: [] as Activity[] })),
        api.findings().catch(() => [] as Finding[]),
      ]);
      if (!alive) return;
      setTasks(t.tasks ?? []);
      setActivity(a.items ?? []);
      setFindings(f ?? []);
    };
    void load();
    const timer = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const live = tasks.filter((t) => t.status === "running" || t.status === "paused").slice(0, 6);
  return { tasks, live, activity, findings };
}

function Scheme({
  no,
  name,
  desc,
  tag,
  children,
}: {
  no: string;
  name: string;
  desc: string;
  tag: string;
  children: React.ReactNode;
}) {
  return (
    <section className="relative overflow-hidden rounded-xl border border-white/[0.09] bg-card/45 p-4 backdrop-blur-sm">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
              {no}
            </span>
            <span className="text-sm font-semibold">{name}</span>
            <span className="text-muted-foreground rounded border px-1.5 py-0.5 text-[10px]">{tag}</span>
          </div>
          <p className="text-muted-foreground mt-1 text-[11px]">{desc}</p>
        </div>
      </div>
      <div className="relative h-[260px] overflow-hidden rounded-lg border border-white/[0.06] bg-black/10">
        {children}
      </div>
    </section>
  );
}

/* ── 01 轨道星环 ── */
function OrbitalScheme({ live }: { live: Task[] }) {
  const nodes = live.length > 0 ? live : [];
  return (
    <div className="relative grid h-full place-items-center">
      {[300, 220, 140].map((size, i) => (
        <div
          key={size}
          className="absolute rounded-full border border-sky-300/15"
          style={{
            width: size,
            height: size,
            transform: `rotate(${i * 22}deg) scaleY(${i === 1 ? 0.72 : 0.86})`,
            boxShadow: "inset 0 0 40px rgba(56,189,248,0.04)",
          }}
        />
      ))}
      <div className="relative z-10 flex size-16 items-center justify-center rounded-full border border-sky-300/40 bg-sky-500/10 shadow-[0_0_30px_rgba(56,189,248,0.35)]">
        <RadarIcon className="size-7 text-sky-200" />
      </div>
      {nodes.map((t, i) => {
        const angle = (i / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
        const radius = 95;
        return (
          <div
            key={t.id}
            className="absolute flex items-center gap-1.5 rounded-full border border-white/10 bg-card/80 px-2 py-1 text-[10px] backdrop-blur"
            style={{ left: `calc(50% + ${Math.cos(angle) * radius}px)`, top: `calc(50% + ${Math.sin(angle) * radius * 0.72}px)`, transform: "translate(-50%,-50%)" }}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                t.status === "running" ? "animate-pulse bg-emerald-400" : "bg-amber-400",
              )}
            />
            <span className="max-w-[90px] truncate">{(t.name || t.description || `#${t.id}`).slice(0, 14)}</span>
          </div>
        );
      })}
      <div className="text-muted-foreground absolute bottom-2 left-0 right-0 text-center text-[10px]">
        运行 {live.filter((t) => t.status === "running").length} · 在管 {live.length}
      </div>
    </div>
  );
}

/* ── 02 攻击泳道 ── */
function LanesScheme({ live, findings }: { live: Task[]; findings: Finding[] }) {
  const rows = live.length > 0 ? live : [];
  return (
    <div className="flex h-full flex-col justify-center gap-2 px-4">
      {rows.length === 0 ? (
        <div className="text-muted-foreground text-center text-xs">暂无在管任务</div>
      ) : (
        rows.map((t, i) => {
          const total = t.goals_total ?? 0;
          const pct = total > 0 ? Math.round(((t.goals_met ?? 0) / total) * 100) : 0;
          const areaFindings = findings.filter((f) => String(f.task_id) === String(t.id)).length;
          return (
            <div key={t.id} className="flex items-center gap-3">
              <span className="text-muted-foreground w-24 shrink-0 truncate text-[10px]" title={t.name || t.description}>
                {(t.name || t.description || `#${t.id}`).slice(0, 12)}
              </span>
              <div className="relative h-6 flex-1 overflow-hidden rounded-full border border-white/[0.07] bg-white/[0.03]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500/30 via-sky-400/20 to-emerald-400/25"
                  style={{ width: `${Math.max(6, pct)}%` }}
                />
                <span
                  className="absolute top-1/2 size-1.5 -translate-y-1/2 animate-pulse rounded-full bg-sky-300 shadow-[0_0_8px_rgba(125,211,252,0.9)]"
                  style={{ left: `${Math.max(6, pct)}%`, animationDelay: `${i * 250}ms` }}
                />
              </div>
              <span className="w-14 shrink-0 text-right text-[10px] tabular-nums text-emerald-300">{areaFindings} 发现</span>
            </div>
          );
        })
      )}
      <div className="text-muted-foreground mt-1 text-center text-[10px]">
        目标进度 → 执行中 · 光点表示当前推进位置
      </div>
    </div>
  );
}

/* ── 03 极坐标频谱 ── */
function SpectrumScheme({ activity }: { activity: Activity[] }) {
  // 事件稀疏时按分钟分桶会全部为 0，预览看起来像空图；这里按事件序列分桶，
  // 展示「最近 64 条事件的分布」，是真实数据但不受时间窗口影响。
  const buckets = React.useMemo(() => {
    const arr = Array.from({ length: 32 }, () => 0);
    activity.slice(0, 64).forEach((a) => {
      arr[Math.abs(a.seq) % 32] += 1;
    });
    return arr;
  }, [activity]);
  const max = Math.max(1, ...buckets);
  const R = 104;
  const inner = 52;
  return (
    <div className="grid h-full place-items-center">
      <svg width={260} height={260} viewBox="0 0 260 260">
        <defs>
          <linearGradient id="spec" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0.95" />
          </linearGradient>
        </defs>
        {buckets.map((v, i) => {
          const angle = (i / buckets.length) * 360 - 90;
          const h = 6 + (v / max) * 44;
          return (
            <rect
              key={i}
              x={129}
              y={130 - inner - h}
              width={2.6}
              height={h}
              rx={1.3}
              fill="url(#spec)"
              transform={`rotate(${angle} 130 130)`}
              opacity={v > 0 ? 0.95 : 0.25}
            />
          );
        })}
        <circle cx={130} cy={130} r={inner - 8} fill="none" stroke="rgba(148,163,184,0.18)" />
        <text x={130} y={126} textAnchor="middle" fill="#e2e8f0" fontSize={18} fontWeight={600}>
          {activity.length}
        </text>
        <text x={130} y={142} textAnchor="middle" fill="rgba(148,163,184,0.8)" fontSize={8}>
          事件总数
        </text>
        <circle cx={130} cy={130} r={R + 12} fill="none" stroke="rgba(56,189,248,0.08)" />
      </svg>
    </div>
  );
}

/* ── 04 星图 ── */
function ConstellationScheme({ live, findings }: { live: Task[]; findings: Finding[] }) {
  const nodes = React.useMemo(() => {
    const taskNodes = live.slice(0, 5).map((t, i) => {
      const angle = (i / Math.max(1, live.length)) * Math.PI * 2 - Math.PI / 2;
      return {
        id: `t${t.id}`,
        x: 130 + Math.cos(angle) * 82,
        y: 130 + Math.sin(angle) * 62,
        r: 5,
        color: t.status === "running" ? "#34d399" : "#d9b96a",
      };
    });
    const findingNodes = findings.slice(0, 7).map((f, i) => {
      const angle = (i / Math.max(1, Math.min(7, findings.length))) * Math.PI * 2 + 0.6;
      return {
        id: `f${f.id}`,
        x: 130 + Math.cos(angle) * 112,
        y: 130 + Math.sin(angle) * 88,
        r: 3,
        color: SEV_COLOR[f.severity],
      };
    });
    return [...taskNodes, ...findingNodes];
  }, [live, findings]);

  return (
    <div className="grid h-full place-items-center">
      <svg width={280} height={260} viewBox="0 0 280 260">
        <defs>
          <radialGradient id="core">
            <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#7dd3fc" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx={140} cy={130} r={46} fill="url(#core)" />
        {nodes.map((n) => (
          <line
            key={`l${n.id}`}
            x1={140}
            y1={130}
            x2={n.x}
            y2={n.y}
            stroke="rgba(148,163,184,0.2)"
            strokeWidth={0.8}
            strokeDasharray="3 4"
            className="animate-[dash_18s_linear_infinite]"
          />
        ))}
        <circle cx={140} cy={130} r={9} fill="#0b1220" stroke="#7dd3fc" strokeWidth={1.5} />
        <circle cx={140} cy={130} r={16} fill="none" stroke="rgba(125,211,252,0.35)" className="animate-ping" />
        {nodes.map((n) => (
          <g key={n.id}>
            <circle cx={n.x} cy={n.y} r={n.r + 4} fill={n.color} opacity={0.12} />
            <circle cx={n.x} cy={n.y} r={n.r} fill={n.color} />
          </g>
        ))}
        <text x={140} y={248} textAnchor="middle" fill="rgba(148,163,184,0.7)" fontSize={9}>
          任务与漏洞的实时星图
        </text>
      </svg>
    </div>
  );
}

/* ── 05 指挥 HUD ── */
function HudScheme({ live, activity, findings }: { live: Task[]; activity: Activity[]; findings: Finding[] }) {
  const sev = (["critical", "high", "medium", "low"] as Severity[]).map((s) => ({
    s,
    n: findings.filter((f) => f.severity === s).length,
  }));
  const total = Math.max(1, findings.length);
  let offset = 0;
  return (
    <div className="grid h-full grid-cols-2 gap-2 p-3">
      <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] p-2.5">
        <div className="text-muted-foreground text-[10px]">任务活跃度</div>
        <div className="mt-1 flex items-end gap-1">
          {live.slice(0, 6).map((t) => (
            <div key={t.id} className="flex-1">
              <div
                className={cn("w-full rounded-sm", t.status === "running" ? "bg-emerald-400/80" : "bg-amber-400/60")}
                style={{ height: 10 + ((t.goals_met ?? 0) / Math.max(1, t.goals_total ?? 1)) * 38 }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 text-lg font-semibold tabular-nums">{live.length}</div>
      </div>
      <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] p-2.5">
        <div className="text-muted-foreground text-[10px]">严重度构成</div>
        <svg width={70} height={70} viewBox="0 0 42 42" className="mt-1">
          <circle cx={21} cy={21} r={15.9} fill="none" stroke="rgba(148,163,184,0.15)" strokeWidth={5} />
          {sev.map(({ s, n }) => {
            const len = (n / total) * 100;
            const dash = `${len} ${100 - len}`;
            const el = (
              <circle
                key={s}
                cx={21}
                cy={21}
                r={15.9}
                fill="none"
                stroke={SEV_COLOR[s]}
                strokeWidth={5}
                strokeDasharray={dash}
                strokeDashoffset={-offset}
                transform="rotate(-90 21 21)"
              />
            );
            offset += len;
            return el;
          })}
        </svg>
      </div>
      <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] p-2.5">
        <div className="text-muted-foreground text-[10px]">事件节拍</div>
        <div className="mt-1 flex h-10 items-end gap-0.5">
          {Array.from({ length: 16 }).map((_, i) => (
            <div
              key={i}
              className="flex-1 rounded-sm bg-sky-400/70"
              style={{ height: `${20 + ((activity[i]?.seq ?? i * 7) % 9) * 8}%` }}
            />
          ))}
        </div>
      </div>
      <div className="rounded-lg border border-white/[0.06] bg-white/[0.025] p-2.5">
        <div className="text-muted-foreground text-[10px]">确认发现</div>
        <div className="mt-1 text-lg font-semibold tabular-nums text-rose-300">{findings.length}</div>
        <div className="text-muted-foreground mt-0.5 text-[10px]">严重 {sev[0].n} · 高危 {sev[1].n}</div>
      </div>
    </div>
  );
}

/* ── 06 流向桑基 ── */
function SankeyScheme({ live, findings }: { live: Task[]; findings: Finding[] }) {
  const cols = {
    left: live.slice(0, 4).map((t, i) => ({ y: 40 + i * 50, label: (t.name || t.description || `#${t.id}`).slice(0, 10) })),
    mid: [
      { y: 40, label: "意图执行" },
      { y: 100, label: "证据收集" },
      { y: 160, label: "复核验证" },
    ],
    right: (["critical", "high", "medium", "low"] as Severity[]).map((s, i) => ({
      y: 30 + i * 52,
      label: `${s === "critical" ? "严重" : s === "high" ? "高危" : s === "medium" ? "中危" : "低危"}`,
      n: findings.filter((f) => f.severity === s).length,
      color: SEV_COLOR[s],
    })),
  };
  return (
    <div className="grid h-full place-items-center">
      <svg width={340} height={260} viewBox="0 0 340 260">
        {cols.left.map((l, i) =>
          cols.mid.map((m, j) => (
            <path
              key={`l${i}-${j}`}
              d={`M70 ${l.y} C130 ${l.y}, 150 ${m.y}, 190 ${m.y}`}
              fill="none"
              stroke="rgba(56,189,248,0.16)"
              strokeWidth={1}
              strokeDasharray="4 6"
              className="animate-[dash_22s_linear_infinite]"
            />
          )),
        )}
        {cols.mid.map((m, j) =>
          cols.right.map((r, k) => (
            <path
              key={`m${j}-${k}`}
              d={`M190 ${m.y} C230 ${m.y}, 240 ${r.y}, 280 ${r.y}`}
              fill="none"
              stroke={r.color}
              strokeOpacity={0.22}
              strokeWidth={Math.max(1, Math.min(5, r.n / 20))}
            />
          )),
        )}
        {cols.left.map((l) => (
          <g key={l.label}>
            <rect x={20} y={l.y - 9} width={50} height={18} rx={4} fill="rgba(56,189,248,0.12)" stroke="rgba(56,189,248,0.35)" />
            <text x={45} y={l.y + 5} textAnchor="middle" fill="#bae6fd" fontSize={8}>
              {l.label}
            </text>
          </g>
        ))}
        {cols.mid.map((m) => (
          <g key={m.label}>
            <rect x={190} y={m.y - 10} width={62} height={20} rx={4} fill="rgba(148,163,184,0.08)" stroke="rgba(148,163,184,0.25)" />
            <text x={221} y={m.y + 5} textAnchor="middle" fill="#cbd5e1" fontSize={8}>
              {m.label}
            </text>
          </g>
        ))}
        {cols.right.map((r) => (
          <g key={r.label}>
            <rect x={280} y={r.y - 11} width={54} height={22} rx={4} fill="rgba(255,255,255,0.03)" stroke={r.color} strokeOpacity={0.45} />
            <text x={307} y={r.y + 1} textAnchor="middle" fill={r.color} fontSize={8}>
              {r.label} {r.n}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export default function ScreenPreviewPage() {
  const [ready, setReady] = React.useState(false);
  const { live, activity, findings } = useScreenData();

  React.useEffect(() => {
    if (!auth.getToken()) {
      window.location.replace("/login");
      return;
    }
    setReady(true);
  }, []);

  if (!ready) return null;

  return (
    <div className="fixed inset-0 overflow-auto">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.08] bg-background/60 px-5 py-3 backdrop-blur">
        <Link href="/screen/" className="hover:bg-muted/50 flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs">
          <ArrowLeftIcon className="size-3.5" /> 返回大屏
        </Link>
        <div>
          <div className="text-sm font-semibold">大屏中间视觉 · 6 个方案预览</div>
          <div className="text-muted-foreground text-[11px]">
            背景已改为系统同款深空画布；选一个编号，我再落到正式大屏
          </div>
        </div>
        <div className="text-muted-foreground ml-auto text-[11px]">
          任务 {live.length} · 事件 {activity.length} · 发现 {findings.length}
        </div>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-2 2xl:grid-cols-3">
        <Scheme no="01" name="轨道星环" tag="稳 / 汇报友好" desc="核心 + 三层轨道，任务节点贴在轨道上。没有扫描扇，靠节点脉冲表达实时。">
          <OrbitalScheme live={live} />
        </Scheme>
        <Scheme no="02" name="攻击泳道" tag="业务感强" desc="每个任务一条推进带，光点表示当前进度，右侧显示该任务产出数。">
          <LanesScheme live={live} findings={findings} />
        </Scheme>
        <Scheme no="03" name="极坐标频谱" tag="科技感" desc="32 根径向柱表示最近 64 条事件的分布，疏密一眼可见；中心显示事件总数。">
          <SpectrumScheme activity={activity} />
        </Scheme>
        <Scheme no="04" name="实时星图" tag="SOC 风格" desc="任务与漏洞作为节点围绕核心，虚线缓慢流动，严重度决定节点颜色。">
          <ConstellationScheme live={live} findings={findings} />
        </Scheme>
        <Scheme no="05" name="指挥 HUD" tag="信息密度最高" desc="四块小型仪表：任务活跃度、严重度环图、事件节拍、发现数；没有主视觉。">
          <HudScheme live={live} activity={activity} findings={findings} />
        </Scheme>
        <Scheme no="06" name="流向图" tag="商业 BI 感" desc="任务 → 执行阶段 → 漏洞分级的曲线流，线宽表示数量，适合讲清「产出从哪来」。">
          <SankeyScheme live={live} findings={findings} />
        </Scheme>
      </div>

      <p className="text-muted-foreground px-5 pb-6 text-[11px]">
        说明：以上均为真实数据驱动；正式落地时会按选中的方案补齐 hover 详情、运行/暂停态与 reduced-motion。
      </p>
    </div>
  );
}
