/**
 * task-exploration-policy-panel.tsx：任务配置里的「探索策略」一节。
 * 主要函数/类型：
 *   - ExplorationPolicySection：档位选择 + 高级阈值（可调）。
 *
 * 为什么做成任务级而不是全局设置：一个只有单站点的任务最优策略是「打穿为止」，
 * 一个 300 资产的大范围任务最优策略是「先把面铺开」。同一套阈值套在所有任务上
 * 必然有一半是错的。
 */
"use client";

import * as React from "react";

import { ChevronDownIcon, CompassIcon, Loader2Icon, RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { ExplorationPolicy, ExplorationPolicyConfig, PolicyThresholds } from "@/lib/types";
import { cn } from "@/lib/utils";

const POLICIES: {
  value: ExplorationPolicy;
  label: string;
  hint: string;
  detail: string;
}[] = [
  {
    value: "default",
    label: "默认（原版）",
    hint: "ALKAID 行为",
    detail: "不注入任何量化仲裁，完全依赖原版提示词的软规则（深度优先 / 路线多样）。不改变既有行为。",
  },
  {
    value: "balanced",
    label: "均衡",
    hint: "默认",
    detail: "允许深挖，但未测资产超过阈值时必须先补测。适合大多数多资产任务。",
  },
  {
    value: "depth",
    label: "深度优先",
    hint: "打穿",
    detail: "找到高价值入口就往深打穿，广覆盖只在明显失控时让位。适合范围小、目标明确的任务。",
  },
  {
    value: "breadth",
    label: "广度优先",
    hint: "铺开",
    detail: "先把范围内资产都过一遍基础测试，再回头深挖。适合资产多、要求覆盖完整的任务。",
  },
];

// 阈值的展示与编辑元数据。顺序也是 UI 里的顺序。
const THRESHOLD_FIELDS: {
  key: keyof PolicyThresholds;
  label: string;
  unit: string;
  hint: string;
  min: number;
  max: number;
}[] = [
  { key: "untested_min_count", label: "未测资产数达到", unit: "个", hint: "超过这么多个资产没测就算「覆盖不足」", min: 0, max: 10000 },
  { key: "untested_pct", label: "且占比达到", unit: "%", hint: "未测资产占范围内总数的比例", min: 0, max: 100 },
  { key: "stale_minutes", label: "资产陈旧阈值", unit: "分钟", hint: "多久没被触碰算「测到一半晾着」", min: 0, max: 43200 },
  { key: "dry_run_streak", label: "连续空转达到", unit: "条", hint: "连续几条意图没产出新事实就换方向", min: 0, max: 100 },
];

export function ExplorationPolicySection({ taskId }: { taskId: string }) {
  const [cfg, setCfg] = React.useState<ExplorationPolicyConfig | null>(null);
  const [policy, setPolicy] = React.useState<ExplorationPolicy>("balanced");
  const [override, setOverride] = React.useState<PolicyThresholds>({
    untested_min_count: 0,
    untested_pct: 0,
    stale_minutes: 0,
    dry_run_streak: 0,
  });
  const [advanced, setAdvanced] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [saved, setSaved] = React.useState(false);

  const load = React.useCallback(() => {
    api
      .getExplorationPolicy(taskId)
      .then((c) => {
        setCfg(c);
        setPolicy(c.policy);
        setOverride(c.override);
      })
      .catch(() => setErr("读取探索策略失败"));
  }, [taskId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const dirty =
    cfg !== null &&
    (policy !== cfg.policy || JSON.stringify(override) !== JSON.stringify(cfg.override));

  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      const next = await api.setExplorationPolicy(taskId, { policy, override });
      setCfg(next);
      setPolicy(next.policy);
      setOverride(next.override);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const resetAdvanced = () => {
    // 清空覆盖值 = 回到档位默认。effective 会随之更新。
    setOverride({ untested_min_count: 0, untested_pct: 0, stale_minutes: 0, dry_run_streak: 0 });
  };

  const setField = (key: keyof PolicyThresholds, raw: string) => {
    const meta = THRESHOLD_FIELDS.find((f) => f.key === key);
    const n = Number(raw.replace(/[^\d]/g, ""));
    const clamped = Math.max(meta?.min ?? 0, Math.min(meta?.max ?? 999999, Number.isFinite(n) ? n : 0));
    setOverride((cur) => ({ ...cur, [key]: clamped }));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CompassIcon className="size-4 text-primary" /> 探索策略
          <span className="text-muted-foreground text-xs font-normal">
            （决定「深挖一条链」还是「先把资产铺满」——直接约束每轮规划）
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {/* 档位选择 */}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {POLICIES.map((p) => {
            const active = policy === p.value;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => setPolicy(p.value)}
                aria-pressed={active}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors",
                  active
                    ? "border-primary/50 bg-primary/5"
                    : "border-border hover:bg-muted/50",
                )}
              >
                <span className="flex w-full items-center gap-1.5">
                  <span className="text-sm font-medium">{p.label}</span>
                  <span className="text-muted-foreground rounded bg-muted px-1 text-[10px]">{p.hint}</span>
                  {active && <span className="ml-auto text-[10px] font-medium text-primary">当前</span>}
                </span>
                <span className="text-muted-foreground text-[11px] leading-relaxed">{p.detail}</span>
              </button>
            );
          })}
        </div>

        {/* default 档不仲裁，阈值/高级设置全部隐藏 —— 展示无意义的数字只会误导 */}
        {policy === "default" ? (
          <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
            当前为原版行为：不做量化仲裁，也不会因覆盖率停滞而强制转向。
            若希望「未测资产过多时自动优先补测」，请选择后三档之一。
          </div>
        ) : (
          <>
        {/* 生效阈值总览：直接显示后端算好的 effective，用户不用自己推 */}
        {cfg && (
          <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs">
            <span className="text-muted-foreground">当前生效：</span>
            <span className="ml-1">
              未测 ≥ <b className="tabular-nums">{cfg.effective.untested_min_count}</b> 个且 ≥
              <b className="ml-1 tabular-nums">{cfg.effective.untested_pct}%</b>
              ，或陈旧 ≥ <b className="tabular-nums">{cfg.effective.stale_minutes}</b> 分钟，
              或连续空转 ≥ <b className="tabular-nums">{cfg.effective.dry_run_streak}</b> 条
              <span className="text-muted-foreground"> 时，强制先补测</span>
            </span>
          </div>
        )}

        {/* 高级阈值 */}
        <div>
          <button
            type="button"
            onClick={() => setAdvanced((v) => !v)}
            aria-expanded={advanced}
            className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs"
          >
            <ChevronDownIcon className={cn("size-3.5 transition-transform", advanced && "rotate-180")} />
            高级：手动调整阈值
            <span className="text-muted-foreground/60">（留空 = 用档位默认）</span>
          </button>
          {advanced && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {THRESHOLD_FIELDS.map((f) => (
                <label key={f.key} className="flex flex-col gap-1">
                  <span className="text-xs">
                    {f.label}
                    <span className="text-muted-foreground ml-1">({f.unit})</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Input
                      className="h-7 w-24 text-sm"
                      inputMode="numeric"
                      value={override[f.key] === 0 ? "" : String(override[f.key])}
                      placeholder="默认"
                      onChange={(e) => setField(f.key, e.target.value)}
                    />
                    <span className="text-muted-foreground text-[11px]">{f.hint}</span>
                  </span>
                </label>
              ))}
              <div className="sm:col-span-2">
                <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" onClick={resetAdvanced}>
                  <RotateCcwIcon className="size-3" />
                  全部恢复默认
                </Button>
              </div>
            </div>
          )}
        </div>

          </>
        )}

        {err && <p className="text-destructive text-xs">{err}</p>}

        <div className="flex items-center gap-2">
          <Button size="sm" onClick={save} disabled={!dirty || busy}>
            {busy && <Loader2Icon className="size-3.5 animate-spin" />}
            保存
          </Button>
          {dirty && !busy && <span className="text-muted-foreground text-xs">有未保存的修改</span>}
          {saved && <span className="text-xs text-emerald-600 dark:text-emerald-400">已保存，下一轮规划生效</span>}
        </div>

        <p className="text-muted-foreground text-[11px] leading-relaxed">
          改动在下一轮规划时生效（planner 每轮现读）。策略只影响「先深挖还是先铺开」的取舍，
          不改变授权范围与拦截规则。
        </p>
      </CardContent>
    </Card>
  );
}
