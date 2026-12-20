/**
 * policy-view-tab.tsx：任务「目标 / 约束 / 策略 × 意图」三视图。
 * 主要函数/类型：
 *   - PolicyViewTab：容器，负责取数 + 视图切换。
 *   - BoardView：沙盘视图 —— 目标/约束/策略三栏 + 意图流。
 *   - FlowView：流向视图 —— 意图 → 产出 → 资产 的联线。
 *   - LedgerView：台账视图 —— 逐条意图的真实关联与空转标记。
 *
 * 设计原则：**只画真实存在的关系**。
 * 意图与目标/约束之间没有结构化边（意图只有 summary / asset_ids / source_finding_id），
 * 所以这里不臆造"这条意图推进了哪个目标"——那需要 LLM 判定，会引入成本和不确定性。
 * 能画的是：意图 ↔ 资产、意图 ↔ 上层、意图 → 产出，以及"空转/越界"这些可计算状态。
 */
"use client";

import * as React from "react";

import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BanIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  CompassIcon,
  TargetIcon,
} from "lucide-react";

import { GlowPanel, GradientStat, ProgressRing } from "@/components/biz-viz";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { PolicyView } from "@/lib/types";
import { cn } from "@/lib/utils";

type ViewMode = "board" | "flow" | "ledger";

const STATE_TONE: Record<string, string> = {
  open: "text-slate-600 dark:text-slate-300",
  running: "text-blue-600 dark:text-blue-400",
  done: "text-emerald-600 dark:text-emerald-400",
  exhausted: "text-violet-600 dark:text-violet-400",
  blocked: "text-red-600 dark:text-red-400",
  stopped: "text-slate-500",
  deleted: "text-slate-400",
};

const STATE_LABEL: Record<string, string> = {
  open: "待领",
  running: "执行中",
  done: "已完成",
  exhausted: "预算耗尽",
  blocked: "执行出错",
  stopped: "已停止",
  deleted: "已删除",
  proposed: "待审",
  paused: "已暂停",
  cancelled: "已取消",
};

const POLICY_HINT: Record<string, string> = {
  default: "原版 · 不做量化仲裁，全凭提示词软规则",
  balanced: "均衡 · 覆盖不足时强制先补测",
  depth: "深度优先 · 打穿为止，极少让位",
  breadth: "广度优先 · 先铺满资产再深挖",
};

export function PolicyViewTab({ taskId }: { taskId: string }) {
  const [data, setDataRaw] = React.useState<PolicyView | null>(null);
  // 兜底归一：后端某些字段可能是 null（Go nil slice 序列化成 null），
  // 前端直接 .length 会崩。这里统一成数组，避免页面白屏。
  const setData = React.useCallback((d: PolicyView) => {
    setDataRaw({
      ...d,
      goals: d.goals ?? [],
      constraints: d.constraints ?? [],
      intents: (d.intents ?? []).map((it) => ({
        ...it,
        asset_ids: it.asset_ids ?? [],
        upstream: it.upstream ?? [],
        yields: it.yields ?? [],
      })),
      assets: d.assets ?? {},
      status: { ...d.status, reasons: d.status?.reasons ?? [] },
    });
  }, []);
  const [error, setError] = React.useState("");
  const [view, setView] = React.useState<ViewMode>("board");

  React.useEffect(() => {
    let alive = true;
    api
      .policyView(taskId)
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "加载失败");
      });
    return () => {
      alive = false;
    };
  }, [taskId, setData]);

  if (error) {
    return <div className="rounded-lg border border-destructive/30 p-4 text-destructive text-sm">{error}</div>;
  }
  if (!data) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const goalsMet = data.goals.filter((g) => g.state === "met").length;
  const goalsTotal = data.goals.length;
  const settledIntents = data.intents.filter(isFinishedState);
  const dryIntents = settledIntents.filter((i) => i.dry_run).length;
  const activeIntents = data.intents.filter((i) => i.state === "open" || i.state === "running").length;
  const dryPct = settledIntents.length > 0 ? Math.round((dryIntents / settledIntents.length) * 100) : 0;

  return (
    <div className="flex flex-col gap-3">
      {/* 策略态势：把「目标达成 / 约束 / 活跃意图 / 空转」先放在一屏顶部，
          让沙盘/流向/台账切换之前就有全局判断。 */}
      <GlowPanel tone="violet">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-6">
          <ProgressRing
            value={goalsTotal > 0 ? (goalsMet / goalsTotal) * 100 : 0}
            label="目标达成"
            sublabel={`${goalsMet}/${goalsTotal}`}
            tone="emerald"
          />
          <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-4">
            <GradientStat label="操作约束" value={data.constraints.length} hint="硬边界，不得越界" tone="rose" />
            <GradientStat label="活跃意图" value={activeIntents} hint={`共 ${data.intents.length} 条`} tone="violet" />
            <GradientStat label="已结束意图" value={settledIntents.length} hint="已完成/失败/停止" tone="blue" />
            <GradientStat label="空转占比" value={`${dryPct}%`} hint={`${dryIntents} 条无产出`} tone="amber" />
          </div>
        </div>
      </GlowPanel>

      {/* 视图切换 + 状态摘要 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border p-0.5">
          {(
            [
              { v: "board", label: "沙盘" },
              { v: "flow", label: "流向" },
              { v: "ledger", label: "台账" },
            ] as const
          ).map((t) => (
            <button
              key={t.v}
              type="button"
              onClick={() => setView(t.v)}
              aria-pressed={view === t.v}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium text-xs transition-colors",
                view === t.v ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="text-muted-foreground text-xs">
          {data.intents.length} 条意图 · {Object.keys(data.assets).length} 个关联资产
        </span>
      </div>

      <OverdueBanner status={data.status} policy={data.policy} />

      {view === "board" && <BoardView data={data} />}
      {view === "flow" && <FlowView data={data} />}
      {view === "ledger" && <LedgerView data={data} />}
    </div>
  );
}

// 分钟数说成人话：不足 1 小时用分钟，超过用小时+分钟。
function formatMinutes(m: number): string {
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest > 0 ? `${h} 小时 ${rest} 分钟` : `${h} 小时`;
}

// 越界横幅：把"现在处于策略压力下"说清楚，而不是让用户自己看数字。
function OverdueBanner({ status, policy }: { status: PolicyView["status"]; policy: PolicyView["policy"] }) {
  // default 档没有仲裁机制：即使未测数很高也不会强制转向，横幅要说清这点，
  // 否则用户看到"未测 259 个"会以为系统会自己处理。
  if (policy.policy === "default") {
    return (
      <div className="flex items-start gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
        <CompassIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <span className="font-medium">原版行为（不仲裁）</span>
          <span className="text-muted-foreground">
            ：当前未测资产 {status.untested} 个{status.untested_pct > 0 && `（${status.untested_pct}%）`}
            、零接口站点 {status.sites_without_endpoints} 个，但系统不会因此强制转向——
            是否去补测完全由模型按原版软规则自行判断。
          </span>
          <p className="mt-1 text-muted-foreground">
            需要「未测过多时自动优先补测」，请在任务配置 → 探索策略里选择均衡/深度/广度之一。
          </p>
        </div>
      </div>
    );
  }
  if (!status.overdue) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
        <CheckCircle2Icon className="size-4 text-emerald-600 dark:text-emerald-400" />
        <span>未触发策略阈值。当前档位「{policy.label}」，调度按深挖优先。</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs">
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <div className="min-w-0 flex-1">
        <span className="font-medium text-amber-700 dark:text-amber-300">
          已触发「{policy.label}」的让位条件
          {status.debt_minutes > 0 && `（已连续 ${formatMinutes(status.debt_minutes)} 未补测）`}
        </span>
        <ul className="mt-1 flex flex-col gap-0.5 text-muted-foreground">
          {status.reasons.map((r) => (
            <li key={r}>· {r}</li>
          ))}
        </ul>
        <p className="mt-1 text-muted-foreground">
          下一轮规划应优先补测未覆盖资产；但目标未达成且无在跑意图时，推进目标的意图优先于本策略。
        </p>
      </div>
    </div>
  );
}

// ── 沙盘视图：三栏（目标 / 约束 / 策略）+ 意图流 ──
function BoardView({ data }: { data: PolicyView }) {
  // 「已跑完」才谈得上空转。deleted/cancelled 是人为取消的，没跑完不算空转。
  const settled = data.intents.filter(isFinishedState);
  const dry = settled.filter((i) => i.dry_run);
  const active = data.intents.filter((i) => i.state === "open" || i.state === "running");

  return (
    <div className="grid gap-3 lg:grid-cols-3">
      {/* 目标 */}
      <Column
        icon={<TargetIcon className="size-4 text-emerald-600 dark:text-emerald-400" />}
        title="目标"
        count={data.goals.length}
        hint="最终可核验的结果，优先级最高"
      >
        {data.goals.length === 0 ? (
          <Empty text="无目标" />
        ) : (
          data.goals.map((g) => (
            <div key={g.id} className="rounded-md border bg-card px-2.5 py-2 text-xs">
              <div className="mb-1 flex items-center gap-1.5">
                <Badge variant={g.state === "met" ? "default" : "outline"} className="text-[10px]">
                  {g.state === "met" ? "已达成" : "未达成"}
                </Badge>
                <code className="font-mono text-[10px] text-muted-foreground">#{g.id}</code>
              </div>
              <p className="line-clamp-4 leading-relaxed">{g.text || "（无文本）"}</p>
            </div>
          ))
        )}
      </Column>

      {/* 约束 */}
      <Column
        icon={<BanIcon className="size-4 text-red-600 dark:text-red-400" />}
        title="操作约束"
        count={data.constraints.length}
        hint="硬边界，任何意图都不得越界"
      >
        {data.constraints.length === 0 ? (
          <Empty text="无约束" />
        ) : (
          data.constraints.map((c) => (
            <div key={c.id} className="rounded-md border bg-card px-2.5 py-2 text-xs">
              <div className="mb-1">
                <Badge variant="outline" className="text-[10px]">
                  {c.kind === "deny" ? "禁止" : "允许"}
                </Badge>
              </div>
              <p className="line-clamp-3 leading-relaxed">{c.text}</p>
            </div>
          ))
        )}
      </Column>

      {/* 策略 */}
      <Column
        icon={<CompassIcon className="size-4 text-violet-600 dark:text-violet-400" />}
        title="探索策略"
        count={null}
        hint="可让步的调度偏好，优先级最低"
      >
        <div className="rounded-md border bg-card px-2.5 py-2 text-xs">
          <div className="mb-1.5 font-medium">{data.policy.label}</div>
          <p className="mb-2 text-muted-foreground text-xs">{POLICY_HINT[data.policy.policy]}</p>
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
            <dt className="text-muted-foreground">未测数</dt>
            <dd className="tabular-nums">≥ {data.policy.effective.untested_min_count}</dd>
            <dt className="text-muted-foreground">占比</dt>
            <dd className="tabular-nums">≥ {data.policy.effective.untested_pct}%</dd>
            <dt className="text-muted-foreground">陈旧</dt>
            <dd className="tabular-nums">≥ {data.policy.effective.stale_minutes}m</dd>
            <dt className="text-muted-foreground">空转</dt>
            <dd className="tabular-nums">≥ {data.policy.effective.dry_run_streak}</dd>
          </dl>
        </div>

        {/* 实时状态：与阈值对照，让人一眼看出差多少 */}
        <div className="mt-1 rounded-md border bg-muted/30 px-2.5 py-2 text-xs">
          <div className="mb-1 text-muted-foreground">实时状态</div>
          <StatRow
            label="未测资产"
            value={`${data.status.untested} 个 (${data.status.untested_pct}%)`}
            over={
              data.status.untested >= data.policy.effective.untested_min_count &&
              data.status.untested_pct >= data.policy.effective.untested_pct
            }
          />
          <StatRow
            label="零接口站点"
            value={`${data.status.sites_without_endpoints} 个`}
            over={data.status.sites_without_endpoints >= data.policy.effective.untested_min_count}
          />
          <StatRow
            label="连续空转"
            value={`${data.status.dry_run_streak} 条`}
            over={data.status.dry_run_streak >= data.policy.effective.dry_run_streak}
          />
        </div>
      </Column>

      {/* 意图流：横跨三栏下方 */}
      <div className="lg:col-span-3">
        <div className="mb-2 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium">意图 {data.intents.length}</span>
          <span className="text-muted-foreground">在执行 {active.length}</span>
          <span className="text-muted-foreground">已结束 {settled.length}</span>
          {dry.length > 0 && (
            <span className="text-amber-600 dark:text-amber-400">其中空转 {dry.length}（无任何产出）</span>
          )}
        </div>
        <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
          {data.intents.slice(0, 60).map((it) => (
            <IntentChip key={it.id} intent={it} />
          ))}
        </div>
        {data.intents.length > 60 && (
          <p className="mt-2 text-muted-foreground text-xs">仅显示最近 60 条；完整台账见「台账」视图。</p>
        )}
      </div>
    </div>
  );
}

function Column({
  icon,
  title,
  count,
  hint,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  count: number | null;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-none border bg-transparent p-2.5">
      <div className="mb-2 flex items-center gap-1.5">
        {icon}
        <span className="font-medium text-sm">{title}</span>
        {count !== null && <span className="text-muted-foreground text-xs tabular-nums">{count}</span>}
      </div>
      <p className="mb-2 text-[10px] text-muted-foreground">{hint}</p>
      <div className="flex flex-col gap-1.5">{children}</div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-dashed px-2 py-3 text-center text-muted-foreground/70 text-xs">{text}</div>
  );
}

function StatRow({ label, value, over }: { label: string; value: string; over: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("tabular-nums", over ? "font-medium text-amber-600 dark:text-amber-400" : "")}>
        {over && "● "}
        {value}
      </span>
    </div>
  );
}

// 与后端 isSettledIntent 同口径：只有跑完的意图才谈得上空转。
function isFinishedState(i: PolicyView["intents"][number]): boolean {
  return ["done", "exhausted", "blocked", "stopped"].includes(i.state);
}

/** 分值 → 文字色调。>=70 高价值（调度优先领），<35 低价值（会被延后）。 */
function scoreToneClass(score: number): string {
  if (score >= 70) return "text-sky-600 dark:text-sky-300";
  if (score < 35) return "text-muted-foreground";
  return "text-foreground/80";
}

function IntentChip({ intent }: { intent: PolicyView["intents"][number] }) {
  const [showFactors, setShowFactors] = React.useState(false);
  const hasScore = typeof intent.score === "number";
  const factors = intent.score_factors ?? [];
  return (
    <div
      className={cn(
        "min-w-0 rounded-md border px-2 py-1.5 text-xs",
        intent.dry_run && "border-amber-500/40 bg-amber-500/5",
        // 高价值意图描边强调：调度会优先领它，界面上也要能看出来。
        intent.score_policy === "priority" && "border-sky-500/40 bg-sky-500/5",
      )}
    >
      <div className="flex items-center gap-1.5">
        <CircleDotIcon className={cn("size-2.5 shrink-0", STATE_TONE[intent.state] ?? "text-slate-400")} />
        <code className="font-mono text-[10px] text-muted-foreground">#{intent.id}</code>
        <span className={cn("text-[10px]", STATE_TONE[intent.state] ?? "text-muted-foreground")}>
          {STATE_LABEL[intent.state] ?? intent.state}
        </span>
        {intent.dry_run && (
          <span className="ml-auto rounded bg-amber-500/20 px-1 text-[10px] text-amber-700 dark:text-amber-300">
            空转
          </span>
        )}
        {/* 探索价值分：调度就是按它排序的，所以必须能在界面上看到。
            点开可以看「这 100 分怎么来的」——每一分都有依据，不含猜测。 */}
        {hasScore && (
          <button
            type="button"
            onClick={() => setShowFactors((v) => !v)}
            className={cn(
              "ml-auto flex shrink-0 items-center gap-0.5 rounded px-1 text-[10px] tabular-nums transition-colors",
              "hover:bg-muted/60",
              scoreToneClass(intent.score ?? 0),
            )}
            title="点击查看这个分值由哪些因素构成"
          >
            <span className="font-medium">{intent.score}</span>
            {typeof intent.score_delta === "number" && intent.score_delta !== 0 && (
              <span className={intent.score_delta > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}>
                {intent.score_delta > 0 ? "↑" : "↓"}
                {Math.abs(intent.score_delta)}
              </span>
            )}
            <span className="text-[8px] opacity-60">{showFactors ? "▾" : "▸"}</span>
          </button>
        )}
      </div>
      <p className="mt-0.5 line-clamp-2 leading-relaxed">{intent.summary || "（无摘要）"}</p>
      {showFactors && factors.length > 0 && (
        <div className="mt-1 space-y-0.5 rounded bg-muted/40 px-1.5 py-1">
          <div className="text-[9px] text-muted-foreground">价值分构成</div>
          {factors.map((f) => (
            <div key={f.label} className="flex items-baseline justify-between gap-2 text-[10px]">
              <span className="min-w-0 truncate text-muted-foreground">{f.label}</span>
              <span
                className={cn(
                  "shrink-0 font-medium tabular-nums",
                  f.points > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500",
                )}
              >
                {f.points > 0 ? "+" : ""}
                {f.points}
              </span>
            </div>
          ))}
        </div>
      )}
      {/* 真实关联：资产 / 上层 / 产出。没有就不显示，不留空占位。 */}
      {(intent.asset_ids.length > 0 || intent.upstream.length > 0 || intent.yields.length > 0) && (
        <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
          {intent.asset_ids.length > 0 && <span>资产 {intent.asset_ids.length}</span>}
          {intent.upstream.length > 0 && <span>上层 {intent.upstream.length}</span>}
          {intent.yields.length > 0 && <span>产出 {intent.yields.length}</span>}
        </div>
      )}
    </div>
  );
}

// ── 流向视图：产出 / 空转两组，直观看"多少在空转" ──
function FlowView({ data }: { data: PolicyView }) {
  const settled = data.intents.filter(isFinishedState);
  const productive = settled.filter((i) => i.yields.length > 0);
  const dry = settled.filter((i) => i.dry_run);
  const total = settled.length || 1;

  return (
    <div className="flex flex-col gap-3">
      {/* 产出 vs 空转 的条形对比 —— 比列表更直观 */}
      <div className="rounded-none border bg-transparent p-3">
        <div className="mb-2 flex items-baseline justify-between text-xs">
          <span className="font-medium">已结束意图的产出分布</span>
          <span className="text-muted-foreground tabular-nums">
            有产出 {productive.length} · 空转 {dry.length} · 合计 {settled.length}
          </span>
        </div>
        <div className="flex h-6 overflow-hidden rounded-md border">
          <div
            className="flex items-center justify-center bg-emerald-500/25 text-[10px] text-emerald-800 dark:text-emerald-300"
            style={{ width: `${(productive.length / total) * 100}%` }}
          >
            {productive.length > 0 && productive.length}
          </div>
          <div
            className="flex items-center justify-center bg-amber-500/25 text-[10px] text-amber-800 dark:text-amber-300"
            style={{ width: `${(dry.length / total) * 100}%` }}
          >
            {dry.length > 0 && dry.length}
          </div>
        </div>
        <p className="mt-1.5 text-muted-foreground text-xs">
          空转占比 {Math.round((dry.length / total) * 100)}%
          {dry.length / total > 0.5 && "——超过一半的意图没有产出，说明当前路线已到瓶颈"}
        </p>
      </div>

      {/* 产出流向：意图 → 产出节点 */}
      <div className="rounded-none border bg-transparent p-3">
        <div className="mb-2 font-medium text-xs">有产出的意图（意图 → 产出）</div>
        {productive.length === 0 ? (
          <Empty text="没有产生任何事实或发现的意图" />
        ) : (
          <div className="flex flex-col gap-1">
            {productive.slice(0, 40).map((it) => (
              <div key={it.id} className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs">
                <code className="shrink-0 font-mono text-[10px] text-muted-foreground">#{it.id}</code>
                <span className="min-w-0 flex-1 truncate">{it.summary || "（无摘要）"}</span>
                <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" />
                <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                  {it.yields.length} 个产出
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── 台账视图：逐条意图的完整真实关联 ──
function LedgerView({ data }: { data: PolicyView }) {
  const [onlyDry, setOnlyDry] = React.useState(false);
  const rows = onlyDry ? data.intents.filter((i) => i.dry_run) : data.intents;

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <input type="checkbox" checked={onlyDry} onChange={(e) => setOnlyDry(e.target.checked)} className="size-3.5" />
        只看空转（无任何产出）
      </label>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[56rem] text-xs">
          <thead className="bg-muted/40">
            <tr className="border-b text-left">
              <th className="px-2 py-1.5 font-medium">意图</th>
              <th className="px-2 py-1.5 font-medium">状态</th>
              <th className="px-2 py-1.5 font-medium">关联资产</th>
              <th className="px-2 py-1.5 font-medium">上层</th>
              <th className="px-2 py-1.5 font-medium">产出</th>
              <th className="px-2 py-1.5 font-medium">摘要</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((it) => (
              <tr key={it.id} className={cn("border-b last:border-0", it.dry_run && "bg-amber-500/5")}>
                <td className="whitespace-nowrap px-2 py-1.5 font-mono text-[10px]">#{it.id}</td>
                <td className={cn("whitespace-nowrap px-2 py-1.5", STATE_TONE[it.state])}>
                  {STATE_LABEL[it.state] ?? it.state}
                  {it.dry_run && <span className="ml-1 text-[10px] text-amber-600 dark:text-amber-400">空转</span>}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{it.asset_ids.length || "—"}</td>
                <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{it.upstream.length || "—"}</td>
                <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{it.yields.length || "—"}</td>
                <td className="max-w-md px-2 py-1.5">
                  <span className="line-clamp-2 [overflow-wrap:anywhere]">{it.summary || "（无摘要）"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
