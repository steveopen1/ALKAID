/**
 * broadcast-timeline.tsx：播报板的「执行者 × 时间」泳道视图。
 * 主要函数/类型：
 *   - BroadcastTimeline：泳道主组件（KPI 条 + 泳道矩阵 + 密度条 + 选中详情 + 类型分布）。
 *   - TimelineStrip：KPI 迷你柱线。
 *   - DensityStrip：按时间窗口的事件密度条。
 *   - PointDetail：选中事件的详情卡（按 id 回取正文）。
 *
 * 与「探索链路」tab 的区别：那边回答「谁派生了谁」（拓扑），这里回答
 * 「什么时间、谁在干活、干了多少」（节奏）。所以这里不画节点连线，只画点。
 */
"use client";

import * as React from "react";

import { InfoIcon, Loader2Icon, MousePointerClickIcon } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { ExplorationTimeline, ExploreKind, TaskNode, TimelineBucket, TimelinePoint } from "@/lib/types";
import { cn } from "@/lib/utils";

const POLL_MS = 10000;

// 泳道点色：与播报流的类型色保持一致（蓝=意图、琥珀=事实、玫红=发现、紫=提示、青=压缩）。
const KIND_DOT: Record<string, string> = {
  begin: "bg-slate-500",
  task: "bg-slate-500",
  goal: "bg-emerald-500",
  intent: "bg-blue-500",
  fact: "bg-amber-500",
  finding: "bg-rose-500",
  hint: "bg-violet-500",
  digest: "bg-teal-500",
};

const KIND_LABEL: Record<string, string> = {
  begin: "起点",
  task: "根任务",
  goal: "目标",
  intent: "意图",
  fact: "事实",
  finding: "漏洞",
  hint: "提示",
  digest: "压缩",
};

const KIND_ORDER: ExploreKind[] = ["goal", "intent", "fact", "finding", "hint", "digest"];

// 执行者的显示名。origin 是后端写入的真实身份（planner/work#N/compactor/human/system），
// 不认识的保持原样——猜错比不猜更糟。
function originLabel(origin: string): { name: string; hint?: string } {
  if (!origin) return { name: "system" };
  if (origin === "planner") return { name: "planner", hint: "规划" };
  if (origin === "compactor") return { name: "compactor", hint: "压缩" };
  if (origin === "human") return { name: "human", hint: "人工" };
  if (origin === "system") return { name: "system", hint: "系统" };
  if (origin === "goals") return { name: "goals", hint: "目标维护" };
  const m = origin.match(/^work#(\d+)$/);
  if (m) return { name: `work#${m[1]}`, hint: "执行器" };
  return { name: origin };
}

const clockFmt = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const monthDayFmt = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });

function hhmm(ts: number): string {
  return Number.isNaN(ts) ? "--:--" : clockFmt.format(ts);
}

/**
 * tickLabel 按刻度步长决定标签粒度。
 *
 * 为什么不能一律显示 HH:MM：跨度超过一天时步长会到「天」级，每个刻度都是同一钟点
 * （实测任务 5 跨 4 天，8 个刻度全显示 08:00），刻度线等于失去意义。
 */
function tickLabel(ts: number, stepMs: number): string {
  if (Number.isNaN(ts)) return "--";
  if (stepMs >= 86_400_000) return monthDayFmt.format(ts);
  if (stepMs >= 3_600_000) {
    // 小时级：跨天时要在 0 点标出日期，否则仍分不清是哪一天。
    const d = new Date(ts);
    if (d.getHours() === 0) return `${monthDayFmt.format(ts)} 00:00`;
    return hhmm(ts);
  }
  return hhmm(ts);
}

// 按刻度数量选一个人类读得懂的步长（1/2/5/10/15/30 分钟，1/2/3/6/12 小时，1 天）。
function niceTickMs(spanMs: number, targetTicks = 6): number {
  const raw = spanMs / targetTicks;
  const candidates = [
    60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000,
    3_600_000, 7_200_000, 10_800_000, 21_600_000, 43_200_000, 86_400_000,
  ];
  for (const c of candidates) if (raw <= c) return c;
  return 86_400_000;
}

/**
 * clusterLane 把落在同一像素列的多个事件合并成一个"簇点"。
 *
 * 为什么不是上下错位：错位只能撑 3 层，第 4 个事件就得叠回去，而且叠回去的那个
 * 被上面的圆点挡住——实测点击直接失效（pointer events 被上层 span 吃掉）。
 * 合并成"一个点 + 条数"既不会重叠，也多了一条信息：这里是几条挤在一起。
 *
 * 判据用像素而不是时间：不重叠是视觉问题，窗口宽度会变，固定时间阈值不可靠。
 */
function clusterLane(
  rows: TimelinePoint[],
  span: { min: number; width: number } | null,
): Array<{ left: number; dots: TimelinePoint[]; newest: TimelinePoint }> {
  if (!span) return [];
  // 假定轨道可用宽度约 1000px（lg 布局下的典型值），只用于判断会不会撞上。
  const TRACK_PX = 1000;
  const DOT_PX = 9;

  const sorted = [...rows]
    .filter((p) => !Number.isNaN(Date.parse(p.ts)))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));

  const clusters: Array<{ left: number; dots: TimelinePoint[]; _px: number }> = [];
  for (const p of sorted) {
    const t = Date.parse(p.ts);
    const left = ((t - span.min) / span.width) * 100;
    const px = (left / 100) * TRACK_PX;
    const last = clusters[clusters.length - 1];
    if (last && px - last._px < DOT_PX) {
      last.dots.push(p);
      // 簇的位置取成员平均，视觉上落在这一小撮的正中间。
      last._px = (last._px * (last.dots.length - 1) + px) / last.dots.length;
      last.left = ((last._px / TRACK_PX) * 100);
    } else {
      clusters.push({ left, dots: [p], _px: px });
    }
  }
  // 时间升序 → 最新的是最后一个成员（数组已按时间排好）。
  return clusters.map((c) => ({ left: c.left, dots: c.dots, newest: c.dots[c.dots.length - 1] }));
}

/**
 * LaneBars 是密集泳道的替代画法：每个时间窗口一根竖条。
 *
 * 高度 = 该窗口事件数（相对本泳道峰值），颜色 = 窗口内主导类型。
 * 点一下不是选单个事件，而是选中该窗口里最新的一条 —— 密集区里精确点中某一点
 * 本来就不可能，给出「这个窗口有什么」比假装能精确点选更诚实。
 */
function LaneBars({
  rows,
  span,
  width,
  onPick,
  selectedID,
}: {
  rows: TimelinePoint[];
  span: { min: number; max: number; width: number } | null;
  width: number;
  onPick: (id: string | null) => void;
  selectedID: string | null;
}) {
  const bars = React.useMemo(() => {
    if (!span || width <= 0) return [];
    const wms = width * 1000;
    const start = Math.floor(span.min / wms) * wms;
    const n = Math.ceil((span.max - start + 1) / wms);
    const cells: Array<{ start: number; rows: TimelinePoint[]; kinds: Record<string, number> }> = [];
    for (let i = 0; i < n; i++) cells.push({ start: start + i * wms, rows: [], kinds: {} });
    for (const p of rows) {
      const t = Date.parse(p.ts);
      if (Number.isNaN(t)) continue;
      const idx = Math.floor((t - start) / wms);
      if (idx < 0 || idx >= n) continue;
      cells[idx].rows.push(p);
      cells[idx].kinds[p.type] = (cells[idx].kinds[p.type] ?? 0) + 1;
    }
    const peak = Math.max(1, ...cells.map((c) => c.rows.length));
    return cells.map((c) => {
      const dominant = Object.entries(c.kinds).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      const latest = c.rows[c.rows.length - 1];
      return {
        ...c,
        width: wms,
        h: c.rows.length > 0 ? Math.max(8, (c.rows.length / peak) * 100) : 0,
        dominant,
        latestID: latest?.id,
        latestType: latest?.type,
      };
    });
  }, [rows, span, width]);

  const cellPct = (start: number) => ((start - span!.min) / span!.width) * 100;

  return (
    <>
      {bars.map((b) => {
        if (!b.latestID) return null;
        const isSel = b.latestID === selectedID;
        return (
          <button
            key={b.start}
            type="button"
            onClick={() => onPick(isSel ? null : b.latestID!)}
            title={`${new Date(b.start).toLocaleString("zh-CN")} · ${b.rows.length} 条`}
            className="absolute bottom-0 -translate-x-1/2 rounded-t-[2px] transition-opacity hover:opacity-100 hover:z-10"
            style={{
              left: `${cellPct(b.start)}%`,
              // 每个窗口占宽 = 窗口时长 / 总跨度。留 15% 间隙，柱子之间才分得开。
              width: `${(b.width / span!.width) * 100}%`,
              maxWidth: 14,
              height: `${b.h}%`,
              opacity: isSel ? 1 : 0.7,
              outline: isSel ? "1.5px solid var(--foreground)" : undefined,
            }}
            aria-label={`${b.rows.length} 条事件`}
          >
            <span
              className={cn(
                "block size-full rounded-t-sm",
                KIND_DOT[b.dominant] ?? "bg-slate-500",
              )}
            />
          </button>
        );
      })}
    </>
  );
}

export function BroadcastTimeline({ taskId }: { taskId: string }) {
  const [kinds, setKinds] = React.useState<ExploreKind[]>([]);
  const [data, setData] = React.useState<ExplorationTimeline | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [live, setLive] = React.useState(true);
  const [selectedID, setSelectedID] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<TaskNode | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    let rendered = false;
    const load = () =>
      api
        .explorationTimeline(taskId, { kinds })
        .then((r) => {
          if (!alive) return;
          // 只有首轮或用户在直播位时才替换数据。泳道是一次性快照，
          // 每轮都整体替换会让悬停中的点跳位；但有新事件时必须能看见。
          if (!rendered || live) {
            rendered = true;
            setData(r);
          }
          setLoaded(true);
        })
        .catch(() => {
          // 轮询尽力而为：保留上一份快照，下一轮重试。
        });
    void load();
    if (!live) {
      return () => {
        alive = false;
      };
    }
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [taskId, kinds, live]);

  // 选中事件的正文要单独回取：时间轴投影里没有 payload。
  React.useEffect(() => {
    if (!selectedID) {
      setDetail(null);
      return;
    }
    let alive = true;
    setDetailLoading(true);
    api
      .explorationNodes(taskId, { page: 1, size: 1, q: `#${selectedID}` })
      .then((r) => {
        if (!alive) return;
        setDetail(r.items.find((n) => n.id === selectedID) ?? r.items[0] ?? null);
      })
      .catch(() => {
        if (alive) setDetail(null);
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [taskId, selectedID]);

  const points = data?.points ?? [];
  const counts = data?.counts ?? {};

  // 执行者分组：按「事件数降序」排，最忙的排最上——视线第一行就是主力。
  const lanes = React.useMemo(() => {
    const by = new Map<string, TimelinePoint[]>();
    for (const p of points) {
      const key = p.origin || "system";
      const list = by.get(key);
      if (list) list.push(p);
      else by.set(key, [p]);
    }
    return [...by.entries()]
      .map(([origin, rows]) => ({ origin, rows }))
      .sort((a, b) => b.rows.length - a.rows.length);
  }, [points]);

  // 时间窗：取事件真实跨度并留 2% 边距，避免首尾点被裁在边框上。
  const span = React.useMemo(() => {
    if (points.length === 0) return null;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const p of points) {
      const t = Date.parse(p.ts);
      if (Number.isNaN(t)) continue;
      if (t < min) min = t;
      if (t > max) max = t;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    if (min === max) {
      // 只有一个瞬间（刚建的任务）：给 10 分钟窗口，否则除零。
      min -= 5 * 60_000;
      max += 5 * 60_000;
    }
    return { min, max, width: max - min };
  }, [points]);

  // ticks 同时带上步长：标签粒度要按步长决定（天级步长不能只显示时分）。
  const ticks = React.useMemo(() => {
    if (!span) return { step: 0, at: [] as number[] };
    const step = niceTickMs(span.width);
    const first = Math.ceil(span.min / step) * step;
    const at: number[] = [];
    for (let t = first; t <= span.max; t += step) at.push(t);
    return { step, at };
  }, [span]);

  const selected = React.useMemo(
    () => points.find((p) => p.id === selectedID) ?? null,
    [points, selectedID],
  );

  const toggleKind = (k: ExploreKind) =>
    setKinds((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));

  if (!loaded) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (points.length === 0) {
    return (
      <div className="rounded-lg border border-dashed py-16 text-center">
        <p className="text-sm text-muted-foreground">
          {kinds.length > 0 ? "当前筛选下没有事件。" : "这个任务还没有产生探索节点。"}
        </p>
        {kinds.length > 0 && (
          <button
            type="button"
            onClick={() => setKinds([])}
            className="mt-2 text-xs text-primary hover:underline"
          >
            清除筛选
          </button>
        )}
      </div>
    );
  }

  const totalCount = KIND_ORDER.reduce((sum, k) => sum + (counts[k] ?? 0), 0) || points.length;
  const buckets = data?.buckets ?? [];

  return (
    <div className="flex flex-col gap-3">
      {/* 筛选 + 直播开关 */}
      <div className="flex flex-wrap items-center gap-1.5">
        {KIND_ORDER.map((k) => {
          const active = kinds.includes(k);
          return (
            <button
              key={k}
              type="button"
              onClick={() => toggleKind(k)}
              aria-pressed={active}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors",
                active
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-accent",
              )}
            >
              <span className={cn("size-1.5 rounded-full", KIND_DOT[k])} />
              {KIND_LABEL[k]}
              <span className="text-muted-foreground tabular-nums">{counts[k] ?? 0}</span>
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {points.length} / {totalCount} 条
          </span>
          <button
            type="button"
            onClick={() => setLive((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs",
              live ? "border-border text-muted-foreground" : "border-transparent bg-muted text-foreground",
            )}
          >
            <span className={cn("size-1.5 rounded-full", live ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground")} />
            {live ? "实时" : "已暂停"}
          </button>
        </div>
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
        {/* 泳道主体 */}
        <div className="min-w-0 rounded-xl border bg-card">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="text-xs font-medium">执行者 × 时间</span>
            <span className="text-[11px] text-muted-foreground">
              圆点 = 事件（数字 = 并列条数）· 密处改为竖条 · 点击看详情
            </span>
          </div>

          <div className="px-3 pt-2 pb-3">
            {/* 时间刻度：绝对定位到各自真实位置。用 justify-between 均分会把标签
                摊到等分点上，和轨道里的点对不上——读数就是错的。 */}
            <div className="relative ml-[5.5rem] h-3.5">
              {span &&
                ticks.at.map((t, i) => (
                  <span
                    key={t}
                    className="absolute -translate-x-1/2 text-[10px] whitespace-nowrap text-muted-foreground tabular-nums"
                    style={{
                      left: `${((t - span.min) / span.width) * 100}%`,
                      // 首尾标签会顶出容器，各自向内收一点。
                      transform:
                        i === 0
                          ? "translateX(0)"
                          : i === ticks.at.length - 1
                            ? "translateX(-100%)"
                            : "translateX(-50%)",
                    }}
                  >
                    {tickLabel(t, ticks.step)}
                  </span>
                ))}
            </div>

            {/* 泳道 */}
            <div className="mt-1 flex flex-col">
              {lanes.map((lane) => {
                const { name, hint } = originLabel(lane.origin);
                return (
                  <div
                    key={lane.origin}
                    className="group flex items-center border-t border-border/40 first:border-t-0"
                  >
                    <div className="flex w-[5.5rem] shrink-0 items-center gap-1 py-2 pl-0.5 text-[11px]">
                      <span className="truncate font-medium">{name}</span>
                      {hint && <span className="shrink-0 text-[10px] text-muted-foreground">{hint}</span>}
                    </div>
                    <div className="relative min-w-0 flex-1 py-1" style={{ height: 38 }}>
                      {/* 刻度竖线：也按真实位置画，和上面的标签、下面的点共用同一套坐标 */}
                      {span &&
                        ticks.at.map((t) => (
                          <span
                            key={t}
                            className="pointer-events-none absolute inset-y-0 w-px bg-border/60"
                            style={{ left: `${((t - span.min) / span.width) * 100}%` }}
                          />
                        ))}
                      {/* 密度自适应：一条泳道超过 60 个事件时圆点必然互相压住，
                          改画「每窗口一根竖条」——高度=条数、颜色=主导类型，
                          这样读的是密度形态而不是一锅点阵汤。稀疏泳道仍给可点的圆点。 */}
                      {lane.rows.length > 60 ? (
                        <LaneBars
                          rows={lane.rows}
                          span={span}
                          width={data?.bucket_seconds ?? 1800}
                          onPick={setSelectedID}
                          selectedID={selectedID}
                        />
                      ) : (
                        clusterLane(lane.rows, span).map(({ left, dots, newest }) => {
                          const isSel = dots.some((d) => d.id === selectedID);
                          const t = Date.parse(newest.ts);
                          // 簇里多种类型时取占比最高的那种上色，和密度条同一套规则。
                          const tally: Record<string, number> = {};
                          for (const d of dots) tally[d.type] = (tally[d.type] ?? 0) + 1;
                          const dominant =
                            Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] ?? newest.type;
                          const multi = dots.length > 1;
                          return (
                            <button
                              key={newest.id}
                              type="button"
                              onClick={() => setSelectedID((cur) => (cur === newest.id ? null : newest.id))}
                              title={
                                multi
                                  ? `${dots.length} 条事件（${new Date(t).toLocaleString("zh-CN")}）· 点击看最新一条`
                                  : `${KIND_LABEL[newest.type] ?? newest.type} · ${newest.title || `#${newest.id}`}\n${hhmm(t)} · ${name}`
                              }
                              aria-label={
                                multi
                                  ? `${dots.length} 条事件，最新：${KIND_LABEL[newest.type] ?? newest.type}`
                                  : `${KIND_LABEL[newest.type] ?? newest.type} ${newest.title}`
                              }
                              className={cn(
                                "absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full transition-transform hover:z-20 hover:scale-125 focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-ring",
                                multi ? "size-[13px] text-[8px] font-semibold text-white" : "size-[7px]",
                              )}
                              style={{ left: `${left}%` }}
                            >
                              {multi ? (
                                // 簇点画成带数字的实心圆，一眼看出"这里挤了 N 条"。
                                <span
                                  className={cn(
                                    "flex size-full items-center justify-center rounded-full",
                                    KIND_DOT[dominant] ?? "bg-slate-500",
                                    isSel && "ring-2 ring-foreground ring-offset-1 ring-offset-card",
                                  )}
                                >
                                  {dots.length > 9 ? "9+" : dots.length}
                                </span>
                              ) : (
                                <span
                                  className={cn(
                                    "block size-full rounded-full",
                                    KIND_DOT[dominant] ?? "bg-slate-500",
                                    isSel && "ring-2 ring-foreground ring-offset-1 ring-offset-card",
                                  )}
                                />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 密度条 */}
            <DensityStrip buckets={buckets} />
          </div>
        </div>

        {/* 右侧：选中详情 + 类型分布 */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-col rounded-xl border bg-card p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium">
              <MousePointerClickIcon className="size-3.5 text-muted-foreground" />
              选中事件
            </div>
            {!selected ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                点击左侧任意圆点查看事件详情
              </p>
            ) : (
              <SelectedDetail
                point={selected}
                detail={detail}
                loading={detailLoading}
                onClose={() => setSelectedID(null)}
              />
            )}
          </div>

          <div className="rounded-xl border bg-card p-3">
            <div className="mb-2 flex items-center justify-between text-xs font-medium">
              <span>类型分布</span>
              <span className="text-muted-foreground tabular-nums">{totalCount}</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {KIND_ORDER.map((k) => {
                const n = counts[k] ?? 0;
                const pct = totalCount > 0 ? (n / totalCount) * 100 : 0;
                return (
                  <div key={k} className="flex items-center gap-2 text-[11px]">
                    <span className="w-8 shrink-0 text-muted-foreground">{KIND_LABEL[k]}</span>
                    <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                      <span
                        className={cn("block h-full rounded-full", KIND_DOT[k])}
                        style={{ width: `${Math.max(pct, n > 0 ? 2 : 0)}%` }}
                      />
                    </span>
                    <span className="w-6 shrink-0 text-right tabular-nums">{n}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border bg-muted/30 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
            <p className="flex gap-1.5">
              <InfoIcon className="mt-0.5 size-3 shrink-0" />
              <span>
                一行是一个执行者（<code className="font-mono">origin</code> 字段），
                横向是时间。空白 = 那段时间没干活。
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* 汇总只留一行脚注：顶部的类型筛选器已经把每个类型的条数写在按钮上了，
          这里再摆一遍四张卡就是同一组数字出现两次，纯占地方。 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-0.5 text-[11px] text-muted-foreground">
        <span>{lanes.length} 个执行者</span>
        <span className="text-border">·</span>
        <span>{buckets.length} 个时间窗口</span>
        {buckets.length > 0 && (
          <>
            <span className="text-border">·</span>
            <span>
              峰值 {Math.max(...buckets.map((b) => b.total))} 条 / 窗口
            </span>
          </>
        )}
        <span className="text-border">·</span>
        <span>{points.length} 条已载入</span>
      </div>
    </div>
  );
}

// 密度条：每格 = 一个时间窗口，高度按该窗口事件数。
// 颜色取窗口内占比最高的类型——一眼能看出「这段在派发」还是「这段在出漏洞」。
function DensityStrip({ buckets }: { buckets: TimelineBucket[] }) {
  if (buckets.length === 0) return null;
  const max = Math.max(1, ...buckets.map((b) => b.total));

  return (
    <div className="mt-2 border-t pt-2">
      <div className="mb-1 flex items-baseline justify-between text-[10px] text-muted-foreground">
        <span>全部执行者合计</span>
        <span className="tabular-nums">
          峰值 {max} 条 / 窗口
        </span>
      </div>
      <div className="flex h-10 items-end gap-[2px]">
        {buckets.map((b) => {
          const h = Math.max(b.total > 0 ? 8 : 2, (b.total / max) * 100);
          const dominant = Object.entries(b.kinds).sort((a, c) => c[1] - a[1])[0]?.[0] ?? "";
          return (
            <div
              key={b.start}
              title={`${new Date(b.start).toLocaleString("zh-CN")} · ${b.total} 条`}
              className={cn(
                "min-w-[2px] flex-1 rounded-sm transition-all",
                b.total === 0 ? "bg-muted" : (KIND_DOT[dominant] ?? "bg-slate-500"),
                b.total === 0 && "opacity-40",
              )}
              style={{ height: `${h}%`, opacity: b.total === 0 ? 0.25 : 0.85 }}
            />
          );
        })}
      </div>
    </div>
  );
}

// 选中事件的详情。正文由 explorationNodes 按 id 回取（时间轴投影不含 payload）。
function SelectedDetail({
  point,
  detail,
  loading,
  onClose,
}: {
  point: TimelinePoint;
  detail: TaskNode | null;
  loading: boolean;
  onClose: () => void;
}) {
  const t = Date.parse(point.ts);
  const { name } = originLabel(point.origin);
  const summary = detail ? payloadSummary(detail) : "";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", kindChip(point.type))}>
          {KIND_LABEL[point.type] ?? point.type}
        </span>
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          #{point.id}
        </code>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto text-[10px] text-muted-foreground hover:text-foreground"
        >
          关闭
        </button>
      </div>

      {/* break-words 对连续串（URL/IP:port、JSON key）不生效，必须 break-all
          才能把长串压回栏内；否则整张卡会被撑宽并顶出横向滚动。 */}
      <p className="text-xs leading-relaxed font-medium break-all">
        {point.title || `节点 #${point.id}`}
      </p>

      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
        <span>{hhmm(t)}</span>
        <span>{name}</span>
        {point.priority > 0 && <span>P{point.priority}</span>}
        {point.severity && <span>{severityLabel(point.severity)}</span>}
      </div>

      {loading ? (
        <div className="flex items-center gap-1.5 py-2 text-[11px] text-muted-foreground">
          <Loader2Icon className="size-3 animate-spin" />
          加载正文…
        </div>
      ) : summary && summary !== point.title ? (
        // 事件正文可能几千字（实测单条 3~5KB）。限高 + 内部滚动，
        // 否则右栏会被撑到几千像素，把「类型分布」顶出首屏。
        <p className="max-h-52 overflow-y-auto border-t pt-2 text-[11px] leading-relaxed break-all text-muted-foreground">
          {summary}
        </p>
      ) : null}
    </div>
  );
}

function kindChip(kind: string): string {
  switch (kind) {
    case "goal":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";
    case "intent":
      return "bg-blue-500/15 text-blue-600 dark:text-blue-400";
    case "fact":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400";
    case "finding":
      return "bg-rose-500/15 text-rose-600 dark:text-rose-400";
    case "hint":
      return "bg-violet-500/15 text-violet-600 dark:text-violet-400";
    case "digest":
      return "bg-teal-500/15 text-teal-600 dark:text-teal-400";
    default:
      return "bg-slate-500/15 text-slate-600 dark:text-slate-300";
  }
}

function severityLabel(s: string): string {
  const map: Record<string, string> = {
    critical: "严重",
    high: "高危",
    medium: "中危",
    low: "低危",
  };
  return map[s] ?? s;
}

// payloadSummary 从节点 payload 里抽一段正文：finding 用 summary，其余依次退化。
// 与播报流那边的 summaryOf 同义，但这里只需要一段，不做结构化拆分。
function payloadSummary(n: TaskNode): string {
  const raw = n.payload ?? "";
  if (!raw.trim()) return "";
  try {
    const obj: unknown = JSON.parse(raw);
    if (obj && typeof obj === "object") {
      const rec = obj as Record<string, unknown>;
      for (const key of ["summary", "text", "body", "description"]) {
        const v = rec[key];
        if (typeof v === "string" && v.trim()) return v;
      }
    }
  } catch {
    return raw.slice(0, 400);
  }
  return "";
}
