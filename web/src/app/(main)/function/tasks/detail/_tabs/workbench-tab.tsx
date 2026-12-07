/**
 * workbench-tab.tsx：任务工作台（合并视图）。
 *
 * 参考 Gatyusha 的任务工作台：把「路径画布 + 执行成员 + 实时动态」放在同一屏，
 * 而不是在三个 tab 之间来回切。右侧栏宽度可拖拽；底部提供进入完整团队会话的入口。
 *
 * 刻意没有把 SessionsTab 直接嵌进来：它自身是「会话列表 + 对话」双栏，塞进
 * 窄栏会把两栏都压坏。这里用实时动态承担「看」的部分，聊天保留在会话 tab。
 */
"use client";

import * as React from "react";

import { ChevronRightIcon, MessageSquareIcon } from "lucide-react";

import { GlowPanel, GradientStat } from "@/components/biz-viz";
import { EngineerAvatar } from "@/components/engineer-avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import type { Task } from "@/lib/types";
import type { Activity } from "@/lib/types";
import { cn } from "@/lib/utils";
import { workerRoleInfo } from "@/lib/worker-role";

import { GraphTab } from "./graph-tab";
import { WorkforceStrip } from "./workforce-strip";

function fmtRel(ts: number, now: number): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
}

function LiveFeed({ taskId }: { taskId: string }) {
  const [items, setItems] = React.useState<Activity[]>([]);
  const [now, setNow] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    const load = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      api
        .activity(taskId, { limit: 40 })
        .then((r) => {
          if (!alive) return;
          setItems(r.items ?? []);
          setNow(Date.now());
        })
        .catch(() => {});
    };
    void load();
    const t = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [taskId]);

  if (items.length === 0) {
    return <p className="text-muted-foreground px-4 py-6 text-center text-xs">暂无动态。</p>;
  }
  return (
    <div className="min-h-0 flex-1 divide-y overflow-auto">
      {items.map((a) => {
        const info = workerRoleInfo(a.worker, a.intent_id);
        return (
          <div key={a.seq} className="flex items-start gap-2 px-3 py-2 text-xs">
            <span className="flex w-28 shrink-0 items-start gap-1.5">
              <EngineerAvatar seed={info.seed} role={info.role} size={18} title={info.label} />
              <span className="min-w-0 truncate text-[10px] text-muted-foreground">{info.label}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 leading-snug">{a.summary || a.tool || a.kind}</span>
            </span>
            <span className="text-muted-foreground/70 shrink-0 text-[10px] tabular-nums">
              {fmtRel(Date.parse(a.ts), now)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function WorkbenchTab({ taskId, onOpenTab }: { taskId: string; onOpenTab?: (tab: string) => void }) {
  // 右栏宽度可拖拽，记住用户偏好。
  const [rightW, setRightW] = React.useState(420);
  const dragRef = React.useRef(false);
  const [task, setTask] = React.useState<Task | null>(null);
  const [coverage, setCoverage] = React.useState<{
    enabled: boolean;
    pct: number | null;
    tested: number;
    denominator: number;
  } | null>(null);
  const [runningIntents, setRunningIntents] = React.useState(0);
  const [openIntents, setOpenIntents] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const [t, c, intents] = await Promise.all([
        api.task(taskId).catch(() => null),
        api.taskCoverage(taskId).catch(() => null),
        api.intents(taskId).catch(() => []),
      ]);
      if (!alive) return;
      if (t) setTask(t);
      if (c) setCoverage(c);
      setRunningIntents(intents.filter((i) => i.state === "running").length);
      setOpenIntents(intents.filter((i) => i.state === "open").length);
    };
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [taskId]);

  React.useEffect(() => {
    try {
      const saved = Number(localStorage.getItem("alkaid_workbench_right_w"));
      if (saved >= 320 && saved <= 720) setRightW(saved);
    } catch {
      // ignore
    }
  }, []);

  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    dragRef.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const move = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const next = Math.min(720, Math.max(320, window.innerWidth - ev.clientX));
      setRightW(next);
    };
    const up = () => {
      dragRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      try {
        localStorage.setItem("alkaid_workbench_right_w", String(rightW));
      } catch {
        // ignore
      }
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  };

  const running = task?.status === "running";
  const goalsPct =
    task && (task.goals_total ?? 0) > 0 ? Math.round(((task.goals_met ?? 0) / (task.goals_total ?? 1)) * 100) : 0;
  const coveragePct = coverage?.enabled && coverage.pct != null ? Math.round(coverage.pct * 100) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <GlowPanel tone={running ? "emerald" : "blue"} className="shrink-0 p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex shrink-0 items-center gap-2">
            <span
              className={cn(
                "size-1.5 rounded-full",
                running
                  ? "animate-pulse bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.8)]"
                  : "bg-muted-foreground/40",
              )}
            />
            <span className="font-medium text-xs">{running ? "执行中" : "实时态势"}</span>
            <span className="text-muted-foreground text-[9px]">15s</span>
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
            <GradientStat
              compact
              label="目标达成"
              value={`${goalsPct}%`}
              hint={`${task?.goals_met ?? 0}/${task?.goals_total ?? 0}`}
              tone="emerald"
            />
            <GradientStat
              compact
              label="资产覆盖"
              value={coveragePct != null ? `${coveragePct}%` : "—"}
              hint={coverage?.enabled ? `已测 ${coverage.tested}/${coverage.denominator}` : "未启用"}
              tone="blue"
            />
            <GradientStat
              compact
              label="运行中意图"
              value={runningIntents}
              hint={`待领 ${openIntents}`}
              tone="violet"
            />
            <GradientStat
              compact
              label="任务状态"
              value={running ? "运行" : task?.status === "paused" ? "暂停" : "结束"}
              hint={`#${taskId}`}
              tone="amber"
            />
          </div>
        </div>
      </GlowPanel>

      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        {/* 路径画布 */}
        <div className="min-h-[60vh] min-w-0 flex-1 overflow-hidden rounded-xl shadow-[0_0_45px_-18px_rgba(99,102,241,0.5)]">
          <GraphTab taskId={taskId} />
        </div>

        {/* 拖拽分隔条 */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整工作台侧栏宽度"
          onPointerDown={startDrag}
          className="hover:bg-primary/30 hidden w-1.5 shrink-0 cursor-col-resize rounded-full bg-border/60 transition-colors lg:block"
        />

        {/* 右栏：成员 + 动态 */}
        <div
          className="flex min-h-0 shrink-0 flex-col gap-3 lg:w-[var(--wb-right)]"
          style={{ ["--wb-right" as string]: `${rightW}px` }}
        >
          <WorkforceStrip taskId={taskId} />
          <Card className="flex min-h-0 flex-1 flex-col py-0">
            <CardHeader className="flex-row items-center justify-between border-b py-2">
              <CardTitle className="text-sm">实时动态</CardTitle>
              <Button size="xs" variant="ghost" onClick={() => onOpenTab?.("sessions")}>
                <MessageSquareIcon className="size-3.5" />
                团队会话
                <ChevronRightIcon className="size-3" />
              </Button>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col p-0">
              <LiveFeed taskId={taskId} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
