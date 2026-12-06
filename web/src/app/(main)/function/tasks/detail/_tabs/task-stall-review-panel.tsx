/**
 * task-stall-review-panel.tsx：任务配置里的「停滞反思」一节。
 *
 * 为什么做成任务级：
 *   不同目标的最优观察窗口差别很大——一个只有 3 个页面的小站，20 分钟没产出
 *   就该换方向；一个大型系统，40 分钟可能还在正常摸底。写死一个值必然有一边
 *   不合适，所以档位与阈值都放到任务级。
 *
 * 三个值都是 0/空 = 用默认，与「探索策略」四列的约定保持一致。
 */
"use client";

import * as React from "react";

import { BrainIcon, Loader2Icon, RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { StallPolicyConfig } from "@/lib/types";
import { cn } from "@/lib/utils";

const MODES: { value: string; label: string; hint: string; detail: string }[] = [
  {
    value: "",
    label: "默认",
    hint: "20 分钟 / 3 轮",
    detail: "运行 20 分钟且完成 3 轮规划、期间没有新增已验证高危发现时，插入一次反思提示。",
  },
  {
    value: "balanced",
    label: "看高危",
    hint: "推荐",
    detail: "只有出现已验证的高危 / 严重漏洞才算「有成果」，否则判定为停滞。适合大多数任务。",
  },
  {
    value: "strict",
    label: "严格",
    hint: "更少触发",
    detail: "连已验证的中危漏洞也算「有成果」，因此更不容易判定停滞。适合范围大、节奏慢的任务。",
  },
  {
    value: "off",
    label: "关闭",
    hint: "不反思",
    detail: "完全关闭停滞反思。适合已有明确剧本、不希望模型中途改变研究方向的任务。",
  },
];

function modeLabel(mode: string): string {
  return MODES.find((m) => m.value === mode)?.label ?? mode;
}

export function StallReviewSection({ taskId }: { taskId: string }) {
  const [cfg, setCfg] = React.useState<StallPolicyConfig | null>(null);
  const [mode, setMode] = React.useState("");
  const [minutes, setMinutes] = React.useState(0);
  const [rounds, setRounds] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [saved, setSaved] = React.useState(false);

  const load = React.useCallback(() => {
    api
      .getStallPolicy(taskId)
      .then((c) => {
        setCfg(c);
        setMode(c.mode ?? "");
        setMinutes(c.min_minutes ?? 0);
        setRounds(c.min_rounds ?? 0);
      })
      .catch(() => setErr("读取停滞反思配置失败"));
  }, [taskId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const dirty = cfg !== null && (mode !== cfg.mode || minutes !== cfg.min_minutes || rounds !== cfg.min_rounds);

  const save = () => {
    setBusy(true);
    setErr("");
    setSaved(false);
    api
      .setStallPolicy(taskId, { mode, min_minutes: minutes, min_rounds: rounds })
      .then((c) => {
        setCfg(c);
        setSaved(true);
        window.setTimeout(() => setSaved(false), 2200);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "保存失败"))
      .finally(() => setBusy(false));
  };

  const reset = () => {
    setMode(cfg?.mode ?? "");
    setMinutes(cfg?.min_minutes ?? 0);
    setRounds(cfg?.min_rounds ?? 0);
  };

  const effective = cfg?.effective;

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2 text-sm">
          <BrainIcon className="size-4" />
          停滞反思
        </CardTitle>
        <div className="flex items-center gap-2">
          {saved && <span className="text-[10px] text-emerald-600 dark:text-emerald-400">已保存</span>}
          {dirty && (
            <Button size="xs" variant="ghost" onClick={reset} disabled={busy}>
              <RotateCcwIcon className="size-3" />
              撤销
            </Button>
          )}
          <Button size="xs" onClick={save} disabled={!dirty || busy}>
            {busy && <Loader2Icon className="size-3 animate-spin" />}
            保存
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground text-xs leading-relaxed">
          长时间没有产出时，系统会插入一次自我反思，要求模型先质疑已有假设、再提出机制上不同的新方向。
          这能避免「一直在跑、日志正常、但产出为零」的惯性空转。
        </p>

        {/* 档位 */}
        <div className="grid gap-1.5 sm:grid-cols-2">
          {MODES.map((m) => (
            <button
              key={m.value || "default"}
              type="button"
              onClick={() => setMode(m.value)}
              className={cn(
                "min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors",
                mode === m.value ? "border-primary/50 bg-primary/5" : "hover:bg-muted/40",
              )}
            >
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-xs">{m.label}</span>
                <span className="text-[10px] text-muted-foreground">{m.hint}</span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground leading-relaxed">{m.detail}</p>
            </button>
          ))}
        </div>

        {/* 阈值 */}
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="font-medium text-[11px]" htmlFor="stall-minutes">
              最短运行时长（分钟）
            </label>
            <Input
              id="stall-minutes"
              type="number"
              min={0}
              max={1440}
              value={minutes || ""}
              placeholder={String(effective?.min_minutes ?? 20)}
              onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))}
            />
            <p className="text-[10px] text-muted-foreground">0 = 用默认。按有效运行时长算，暂停期间不计。</p>
          </div>
          <div className="space-y-1">
            <label className="font-medium text-[11px]" htmlFor="stall-rounds">
              最少规划轮次
            </label>
            <Input
              id="stall-rounds"
              type="number"
              min={0}
              max={200}
              value={rounds || ""}
              placeholder={String(effective?.min_rounds ?? 3)}
              onChange={(e) => setRounds(Math.max(0, Number(e.target.value) || 0))}
            />
            <p className="text-[10px] text-muted-foreground">0 = 用默认。轮次太少时模型还没形成惯性，反思没意义。</p>
          </div>
        </div>

        {/* 生效值提示：表单显示的是"覆盖值"，这里说明真正会执行什么 */}
        {effective && (
          <p className="rounded-md bg-muted/40 px-2 py-1.5 text-[10px] text-muted-foreground">
            当前生效：
            <span className="font-medium text-foreground/90"> {modeLabel(effective.mode)}</span>
            {" · "}
            {effective.min_minutes} 分钟
            {" · "}
            {effective.min_rounds} 轮{effective.mode === "off" && "（已关闭，不会触发）"}
          </p>
        )}

        {err && <p className="text-[11px] text-destructive">{err}</p>}
      </CardContent>
    </Card>
  );
}
