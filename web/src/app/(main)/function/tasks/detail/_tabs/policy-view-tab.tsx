/**
 * policy-view-tab.tsx：任务「策略判定 × 目标约束 × 意图」三视图。
 * 主要函数/类型：
 *   - PolicyViewTab：容器，负责取数 + 视图切换。
 *   - PolicyVerdict：顶部结论卡 —— 当前策略判定、原因与规则阈值。
 *   - BoardView：概览视图 —— 目标/约束 + 可展开的意图清单。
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
  ChevronDownIcon,
  CircleDotIcon,
  CompassIcon,
  TargetIcon,
} from "lucide-react";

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

  return (
    <div className="flex flex-col gap-3">
      <PolicyVerdict data={data} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border p-0.5">
          {(
            [
              { v: "board", label: "概览" },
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

      {view === "board" && <BoardView data={data} />}
      {view === "flow" && <FlowView data={data} />}
      {view === "ledger" && <LedgerView data={data} />}
    </div>
  );
}

function formatDebtMinutes(m: number): string {
  const mins = Math.max(0, Math.round(m));
  if (mins < 60) return `${mins} 分钟`;
  if (mins < 1440) return `${Math.floor(mins / 60)} 小时 ${mins % 60} 分钟`;
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  return hours ? `${days} 天 ${hours} 小时` : `${days} 天`;
}

function RuleHit({ hit, children }: { hit: boolean; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 tabular-nums",
        hit ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground",
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", hit ? "bg-amber-500" : "bg-muted-foreground/35")} />
      {children}
    </span>
  );
}

/** 顶部先给结论：现在是否该补测、为什么、当前策略是什么。规则与数字压成一行，避免彩色卡片墙。 */
function PolicyVerdict({ data }: { data: PolicyView }) {
  const { policy, status, goals } = data;
  const th = policy.effective;
  const isDefault = policy.policy === "default";
  const triggered = !isDefault && status.overdue;
  const goalsMet = goals.filter((g) => g.state === "met").length;
  const untestedOver = status.untested >= th.untested_min_count && status.untested_pct >= th.untested_pct;
  const sitesOver = status.sites_without_endpoints >= th.untested_min_count;
  const dryOver = status.dry_run_streak >= th.dry_run_streak;
  const reasons = status.reasons.join("；");
  const debt = triggered && status.debt_minutes > 0 ? `，已连续让位 ${formatDebtMinutes(status.debt_minutes)}` : "";

  return (
    <section
      className={cn(
        "border border-l-2 bg-transparent",
        isDefault ? "border-border" : triggered ? "border-amber-500/40" : "border-emerald-500/35",
      )}
    >
      <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-[11px] font-medium tracking-wide">策略判定</span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                isDefault
                  ? "text-muted-foreground"
                  : triggered
                    ? "border-amber-500/40 text-amber-700 dark:text-amber-300"
                    : "border-emerald-500/40 text-emerald-700 dark:text-emerald-300",
              )}
            >
              {isDefault ? (
                <CompassIcon className="size-3" />
              ) : triggered ? (
                <AlertTriangleIcon className="size-3" />
              ) : (
                <CheckCircle2Icon className="size-3" />
              )}
              {isDefault ? "原版模式" : triggered ? "策略已触发" : "策略未触发"}
            </span>
          </div>
          <h3 className="mt-2 text-lg font-semibold tracking-tight">
            {isDefault
              ? "原版调度：不做量化仲裁"
              : triggered
                ? "下一轮优先补测未覆盖资产"
                : "继续按目标深挖"}
          </h3>
          <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
            {isDefault
              ? "系统不会强制让位；是否补测由模型按原版提示词判断。可在任务配置 → 探索策略中切换为均衡、深度或广度。"
              : triggered
                ? `${reasons || "当前已越过策略阈值"}${debt}。`
                : "当前未越过策略阈值，调度按深挖优先继续。"}
          </p>
          {triggered ? (
            <p className="text-muted-foreground mt-1 text-xs">
              目标未达成且当前没有在跑意图时，推进目标优先于补测。
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs">
          <CompassIcon className="text-muted-foreground size-3.5" />
          <span className="text-muted-foreground">探索策略</span>
          <span
            className="rounded-full border px-2.5 py-1 font-medium"
            title={POLICY_HINT[policy.policy]}
          >
            {policy.label}
          </span>
        </div>
      </div>

      {isDefault ? (
        <div className="border-border/70 text-muted-foreground flex flex-wrap items-center gap-x-4 border-t px-4 py-2.5 text-xs">
          <span>未测资产 {status.untested} 个（{status.untested_pct}%）</span>
          <span>零接口站点 {status.sites_without_endpoints}</span>
          <span>连续空转 {status.dry_run_streak}</span>
          <span className="ml-auto tabular-nums">目标 {goalsMet}/{goals.length}</span>
        </div>
      ) : (
        <div className="border-border/70 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t px-4 py-2.5 text-xs">
          <span className="text-muted-foreground">策略规则</span>
          <RuleHit hit={untestedOver}>
            未测资产 {status.untested} 个 · 占比 {status.untested_pct}%
            <span className="text-muted-foreground">阈值 ≥{th.untested_min_count} 个且 ≥{th.untested_pct}%</span>
          </RuleHit>
          <RuleHit hit={sitesOver}>
            零接口站点 {status.sites_without_endpoints}
            <span className="text-muted-foreground">阈值 ≥{th.untested_min_count}</span>
          </RuleHit>
          <RuleHit hit={dryOver}>
            连续空转 {status.dry_run_streak}
            <span className="text-muted-foreground">阈值 ≥{th.dry_run_streak}</span>
          </RuleHit>
          <span className="text-muted-foreground">陈旧判定 ≥{th.stale_minutes} 分钟</span>
          <span className="text-muted-foreground ml-auto tabular-nums">目标 {goalsMet}/{goals.length}</span>
        </div>
      )}
    </section>
  );
}

// ── 概览：先看目标与约束，再看意图；意图默认只露一行，点开才展开细节 ──
function BoardView({ data }: { data: PolicyView }) {
  const settled = data.intents.filter(isFinishedState);
  const dry = settled.filter((i) => i.dry_run);
  const active = data.intents.filter((i) => i.state === "open" || i.state === "running");
  const productive = settled.filter((i) => i.yields.length > 0);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [showAll, setShowAll] = React.useState(false);
  const visible = showAll ? data.intents : data.intents.slice(0, 6);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <PolicyGoals goals={data.goals} />
        <PolicyConstraints constraints={data.constraints} />
      </div>

      <section className="border bg-transparent">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
          <span className="text-sm font-medium">意图</span>
          <span className="text-muted-foreground text-xs tabular-nums">{data.intents.length} 条</span>
          {active.length > 0 ? <span className="text-xs text-blue-600 dark:text-blue-400">在跑 {active.length}</span> : null}
          {productive.length > 0 ? (
            <span className="text-xs text-emerald-600 dark:text-emerald-400">有产出 {productive.length}</span>
          ) : null}
          {dry.length > 0 ? <span className="text-xs text-amber-600 dark:text-amber-400">空转 {dry.length}</span> : null}
          <span className="text-muted-foreground ml-auto text-[11px]">点击展开详情</span>
        </div>
        <div className="border-t">
          {visible.length === 0 ? (
            <div className="text-muted-foreground px-4 py-6 text-center text-xs">暂无意图</div>
          ) : (
            <div className="divide-border/60 divide-y">
              {visible.map((it) => (
                <IntentRow
                  key={it.id}
                  intent={it}
                  assets={data.assets}
                  open={expandedId === it.id}
                  onToggle={() => setExpandedId((cur) => (cur === it.id ? null : it.id))}
                />
              ))}
            </div>
          )}
        </div>
        {data.intents.length > 6 ? (
          <div className="border-t px-4 py-2">
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="text-muted-foreground hover:text-foreground text-xs transition-colors"
            >
              {showAll ? "收起" : `展开其余 ${data.intents.length - 6} 条`}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function PolicyGoals({ goals }: { goals: PolicyView["goals"] }) {
  const met = goals.filter((g) => g.state === "met").length;
  return (
    <section className="border bg-transparent">
      <div className="flex items-center gap-2 px-4 py-2.5">
        <TargetIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
        <span className="text-sm font-medium">目标</span>
        <span className="text-muted-foreground text-xs tabular-nums">{met}/{goals.length} 达成</span>
      </div>
      <div className="border-t px-4 py-3">
        {goals.length === 0 ? (
          <p className="text-muted-foreground text-xs">无目标</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {goals.map((g) => (
              <div key={g.id} className="flex items-start gap-2 text-sm leading-relaxed">
                <span
                  className={cn(
                    "mt-1.5 size-1.5 shrink-0 rounded-full",
                    g.state === "met" ? "bg-emerald-500" : "bg-muted-foreground/40",
                  )}
                />
                <span className="min-w-0 flex-1">{g.text || "（无文本）"}</span>
                <span
                  className={cn(
                    "mt-0.5 shrink-0 text-[11px]",
                    g.state === "met" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
                  )}
                >
                  {g.state === "met" ? "已达成" : "未达成"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function PolicyConstraints({ constraints }: { constraints: PolicyView["constraints"] }) {
  return (
    <section className="border bg-transparent">
      <div className="flex items-center gap-2 px-4 py-2.5">
        <BanIcon className="size-4 text-red-600 dark:text-red-400" />
        <span className="text-sm font-medium">操作约束</span>
        <span className="text-muted-foreground text-xs tabular-nums">{constraints.length}</span>
      </div>
      <div className="border-t px-4 py-3">
        {constraints.length === 0 ? (
          <p className="text-muted-foreground text-xs">未设置操作约束</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {constraints.map((c) => (
              <div key={c.id} className="flex items-start gap-2 text-sm leading-relaxed">
                <span
                  className={cn(
                    "mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                    c.kind === "deny"
                      ? "bg-red-500/10 text-red-600 dark:text-red-400"
                      : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {c.kind === "deny" ? "禁止" : "允许"}
                </span>
                <span className="min-w-0 flex-1">{c.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function IntentRow({
  intent,
  assets,
  open,
  onToggle,
}: {
  intent: PolicyView["intents"][number];
  assets: PolicyView["assets"];
  open: boolean;
  onToggle: () => void;
}) {
  const stateTone = STATE_TONE[intent.state] ?? "text-muted-foreground";
  const hasScore = typeof intent.score === "number";
  const factors = intent.score_factors ?? [];

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="group hover:bg-muted/25 focus-visible:ring-ring/50 flex w-full items-start gap-2 px-4 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <CircleDotIcon className={cn("mt-0.5 size-3 shrink-0", stateTone)} />
        <span className={cn("mt-0.5 w-16 shrink-0 text-[11px]", stateTone)}>
          {STATE_LABEL[intent.state] ?? intent.state}
        </span>
        <span className="line-clamp-1 min-w-0 flex-1 text-sm leading-5">{intent.summary || "（无摘要）"}</span>
        <span className="text-muted-foreground mt-0.5 flex shrink-0 items-center gap-2 text-[11px]">
          {intent.dry_run ? (
            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">空转</span>
          ) : null}
          {intent.yields.length > 0 ? <span className="hidden sm:inline">产出 {intent.yields.length}</span> : null}
          {hasScore ? (
            <span className={cn("hidden tabular-nums sm:inline", scoreToneClass(intent.score ?? 0))}>
              分 {intent.score}
            </span>
          ) : null}
          <ChevronDownIcon className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open ? (
        <div className="border-border/70 mx-4 mb-3 border-l pl-3 text-xs">
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{intent.summary || "（无摘要）"}</p>
          <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            <span className="font-mono">#{intent.id}</span>
            {intent.asset_ids.length > 0 ? (
              <span>关联资产：{intent.asset_ids.map((id) => assets[String(id)] ?? `#${id}`).join("、")}</span>
            ) : null}
            {intent.upstream.length > 0 ? (
              <span>上游：{intent.upstream.map((id) => `#${id}`).join("、")}</span>
            ) : null}
            {intent.yields.length > 0 ? (
              <span>产出：{intent.yields.map((id) => `#${id}`).join("、")}</span>
            ) : null}
            {hasScore ? (
              <span className="tabular-nums">
                价值分 {intent.score}
                {typeof intent.score_delta === "number" && intent.score_delta !== 0
                  ? `（${intent.score_delta > 0 ? "+" : ""}${intent.score_delta}）`
                  : ""}
              </span>
            ) : null}
          </div>
          {hasScore && factors.length > 0 ? (
            <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
              {factors.map((f) => (
                <span key={f.label}>
                  {f.label}{" "}
                  <b
                    className={cn(
                      "tabular-nums",
                      f.points > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500",
                    )}
                  >
                    {f.points > 0 ? `+${f.points}` : f.points}
                  </b>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-dashed px-2 py-3 text-center text-muted-foreground/70 text-xs">{text}</div>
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
