/**
 * task-timer-panel.tsx：任务配置里的「定时开关」一节 + 空调式定时弹窗。
 * 主要函数/类型：
 *   - TaskTimerSection：左侧导航的一节内容，显示当前定时状态并提供入口。
 *   - TaskTimerDialog：选定时长的弹窗（+/- 小时、+/- 分钟），确认后设定。
 *
 * 交互参考空调的「定时开/关」：
 *   - 任务当前在跑 → 只能「定时关」（到点暂停）
 *   - 任务当前停着 → 只能「定时开」（到点恢复）
 * 这样按钮文案永远是用户当下真正想做的那个动作，不需要他理解 pause/resume。
 */
"use client";

import * as React from "react";

import { AlarmClockIcon, Loader2Icon, MinusIcon, PlusIcon, TimerIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import type { TaskTimer } from "@/lib/types";
import { cn } from "@/lib/utils";

const MAX_HOURS = 720; // 30 天，与后端上限一致

// 把剩余秒数说成人话。定时器最长 30 天，所以只需要「天/小时/分钟」三档。
export function formatRemaining(seconds: number): string {
  if (seconds <= 0) return "即将执行";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return h > 0 ? `${d} 天 ${h} 小时` : `${d} 天`;
  if (h > 0) return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
  return `${Math.max(1, m)} 分钟`;
}

// 到点时刻。显示「09:53」这种绝对时间，用户能对上表。
const clockFmt = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatAt(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : clockFmt.format(t);
}

export function TaskTimerSection({
  taskId,
  running,
  terminal,
}: {
  taskId: string;
  running: boolean;
  terminal: boolean;
}) {
  const [timer, setTimer] = React.useState<TaskTimer | null>(null);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  // 本地秒数递减：每 30 秒对一次服务端，中间靠本地跑秒避免数字卡住不动。
  const [tick, setTick] = React.useState(0);

  const load = React.useCallback(() => {
    api
      .getTaskTimer(taskId)
      .then(setTimer)
      .catch(() => setTimer(null));
  }, [taskId]);

  React.useEffect(() => {
    load();
  }, [load]);

  React.useEffect(() => {
    if (!timer?.scheduled_at) return;
    const t = setInterval(() => setTick((v) => v + 1), 30000);
    return () => clearInterval(t);
  }, [timer?.scheduled_at]);

  // tick 变化时重新对服务端，同时触发一次重渲染让剩余时间刷新。
  React.useEffect(() => {
    if (tick === 0) return;
    load();
  }, [tick, load]);

  const active = Boolean(timer?.scheduled_at && timer.action);
  const willPause = timer?.action === "pause";
  // 已在跑 → 定时关；否则 → 定时开。
  // 终态任务（已完成/失败/超时）只能「定时开启」——到点等价于点一下「继续扫描」
  // 重新 admit 回运行态；对已完成任务做「定时关闭」毫无意义。
  const nextAction: "pause" | "resume" = running && !terminal ? "pause" : "resume";
  const verb = nextAction === "pause" ? "关闭" : "开启";

  const clear = async () => {
    setBusy(true);
    setError("");
    try {
      await api.setTaskTimer(taskId, { action: "" });
      setTimer({ remaining_seconds: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "取消失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <TimerIcon className="size-4 text-primary" /> 定时开关
          <span className="text-muted-foreground text-xs font-normal">
            （类似空调定时：到点自动开启或关闭本任务）
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {active ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
            <AlarmClockIcon className="size-4 shrink-0 text-primary" />
            <div className="min-w-0 flex-1 text-sm">
              <span>
                任务将于 <span className="font-medium">{formatRemaining(timer!.remaining_seconds)}</span> 后
                <span className={cn("font-medium", willPause ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400")}>
                  {willPause ? "关闭" : "开启"}
                </span>
              </span>
              {formatAt(timer!.scheduled_at) && (
                <span className="text-muted-foreground ml-2 text-xs">（{formatAt(timer!.scheduled_at)}）</span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button variant="outline" size="sm" className="h-7" onClick={() => setOpen(true)} disabled={busy}>
                修改
              </Button>
              <Button variant="ghost" size="sm" className="h-7" onClick={clear} disabled={busy}>
                {busy ? <Loader2Icon className="size-3.5 animate-spin" /> : <XIcon className="size-3.5" />}
                取消定时
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-3 py-2.5">
            <AlarmClockIcon className="text-muted-foreground size-4 shrink-0" />
            <p className="text-muted-foreground min-w-0 flex-1 text-sm">
              {terminal
                ? "任务已结束。可设「定时开启」，到点自动重新开始扫描（等价于点「继续扫描」）。"
                : "未设置定时。到点自动开启或关闭本任务。"}
            </p>
            <Button
              size="sm"
              className="h-7 shrink-0"
              onClick={() => setOpen(true)}
            >
              设置定时{verb}
            </Button>
          </div>
        )}
        {error && <p className="text-destructive text-xs">{error}</p>}
      </CardContent>

      <TaskTimerDialog
        open={open}
        onOpenChange={setOpen}
        taskId={taskId}
        action={nextAction}
        onSaved={(t) => {
          setTimer(t);
          setError("");
        }}
      />
    </Card>
  );
}

function TaskTimerDialog({
  open,
  onOpenChange,
  taskId,
  action,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  taskId: string;
  action: "pause" | "resume";
  onSaved: (t: TaskTimer) => void;
}) {
  const [hours, setHours] = React.useState(0);
  const [minutes, setMinutes] = React.useState(30);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  const verb = action === "pause" ? "关闭" : "开启";
  const totalSeconds = hours * 3600 + minutes * 60;

  // 打开时重置成默认 30 分钟，避免上次的值残留造成误设。
  React.useEffect(() => {
    if (open) {
      setHours(0);
      setMinutes(30);
      setError("");
    }
  }, [open]);

  const clampMinutes = (v: number) => Math.max(0, Math.min(59, v));

  const submit = async () => {
    if (totalSeconds < 60) {
      setError("定时时长至少 1 分钟");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const t = await api.setTaskTimer(taskId, { action, after_seconds: totalSeconds });
      onSaved(t);
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "设置失败");
    } finally {
      setBusy(false);
    }
  };

  // 预计触发时刻：用本地时间粗算，仅供预览。真正的触发以服务端时钟为准。
  const at = new Date(Date.now() + totalSeconds * 1000);
  const atText = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>请选定时间</DialogTitle>
        </DialogHeader>

        <p className="text-muted-foreground text-center text-sm">
          请选定时间后，按下「定时{verb}」按钮
        </p>

        {/* 空调式加减器：小时 + 分钟两段，中间用大号数字，两侧 - / + */}
        <div className="mx-auto flex w-full max-w-sm items-stretch overflow-hidden rounded-xl border">
          <button
            type="button"
            onClick={() => setHours((h) => Math.max(0, h - 1))}
            disabled={hours <= 0}
            aria-label="减少一小时"
            className="flex w-14 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
          >
            <MinusIcon className="size-5" />
          </button>
          <div className="flex flex-1 items-baseline justify-center gap-1 border-x py-3">
            <span className="text-2xl font-light tabular-nums">{hours}</span>
            <span className="text-muted-foreground text-xs">小时</span>
            <span className="ml-2 text-2xl font-light tabular-nums">{String(minutes).padStart(2, "0")}</span>
            <span className="text-muted-foreground text-xs">分钟</span>
          </div>
          <button
            type="button"
            onClick={() => {
              // 分钟满 60 进位到小时，避免出现「0 小时 75 分钟」这种读数。
              const next = minutes + 5;
              if (next >= 60) {
                setMinutes(clampMinutes(next - 60));
                setHours((h) => Math.min(MAX_HOURS, h + 1));
              } else {
                setMinutes(next);
              }
            }}
            disabled={hours >= MAX_HOURS}
            aria-label="增加五分钟"
            className="flex w-14 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
          >
            <PlusIcon className="size-5" />
          </button>
        </div>

        {/* 快捷预设：常用时长一键到位，比连点 +/- 快。 */}
        <div className="flex flex-wrap justify-center gap-1.5">
          {[
            { label: "15 分钟", h: 0, m: 15 },
            { label: "30 分钟", h: 0, m: 30 },
            { label: "1 小时", h: 1, m: 0 },
            { label: "2 小时", h: 2, m: 0 },
            { label: "8 小时", h: 8, m: 0 },
          ].map((p) => {
            const on = hours === p.h && minutes === p.m;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setHours(p.h);
                  setMinutes(p.m);
                }}
                className={cn(
                  "rounded-md border px-2 py-0.5 text-xs transition-colors",
                  on ? "border-primary/40 bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted",
                )}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <p className="text-muted-foreground text-center text-sm">
          将会在 <span className="text-foreground font-medium">{atText}</span> {verb}您的任务
        </p>

        {error && <p className="text-destructive text-center text-xs">{error}</p>}

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => onOpenChange(false)} disabled={busy}>
            退出
          </Button>
          <Button className="flex-1" onClick={submit} disabled={busy || totalSeconds < 60}>
            {busy && <Loader2Icon className="size-3.5 animate-spin" />}
            定时{verb}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
