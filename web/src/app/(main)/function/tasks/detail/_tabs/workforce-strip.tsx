/**
 * workforce-strip.tsx：任务详情的「执行成员」条。
 *
 * 参考 Gatyusha 任务工作台的成员条：一眼看到这一单里有哪些执行者、谁在动、
 * 各自最近做了什么；点开成员看他的工具调用与动态。
 *
 * 数据来源都是现成的：/commands（按 worker 归组）+ /activity（seq 时间线）。
 * 不新增后端接口。默认 10s 刷新，标签页隐藏时暂停。
 */
"use client";

import * as React from "react";

import { ActivityIcon, Bot, Compass, HardHatIcon, WrenchIcon } from "lucide-react";

import { InlineCopy } from "@/components/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import type { Activity, CommandRecord } from "@/lib/types";
import { cn } from "@/lib/utils";

type Member = {
  key: string;
  label: string;
  calls: number;
  errors: number;
  lastTs: number;
  lastSummary: string;
  commands: CommandRecord[];
  activities: Activity[];
};

function isMemberKey(worker: string): boolean {
  return worker === "planner" || worker === "mainagent" || worker.startsWith("work#") || worker.startsWith("worker");
}

function roleLabel(worker: string): string {
  if (worker === "planner") return "规划器";
  if (worker === "mainagent") return "主控";
  if (worker.startsWith("work#")) return `执行器 ${worker.replace(/^work#/, "")}`;
  if (worker.startsWith("worker")) return `执行器 ${worker.replace(/^worker#?/, "")}`;
  return worker;
}

function roleIcon(worker: string) {
  if (worker === "planner") return Compass;
  if (worker === "mainagent") return Bot;
  return HardHatIcon;
}

function roleTone(worker: string): string {
  if (worker === "planner") return "bg-violet-500/10 text-violet-400 border-violet-500/20";
  if (worker === "mainagent") return "bg-cyan-500/10 text-cyan-400 border-cyan-500/20";
  return "bg-blue-500/10 text-blue-400 border-blue-500/20";
}

function tsOf(v: string): number {
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

function fmtRel(ts: number, now: number): string {
  if (!ts) return "—";
  const diff = Math.max(0, now - ts);
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s 前`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m 前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h 前`;
  return `${Math.floor(h / 24)}d 前`;
}

function fmtTime(v: string): string {
  const t = tsOf(v);
  if (!t) return v || "—";
  return new Date(t).toLocaleString("zh-CN", { hour12: false });
}

/** 命令输入只保留一行预览（JSON 的 command 字段优先）。 */
function commandPreview(raw: string): string {
  try {
    const obj = JSON.parse(raw) as { command?: string };
    if (typeof obj?.command === "string") return obj.command;
    return JSON.stringify(obj);
  } catch {
    return raw;
  }
}

export function WorkforceStrip({ taskId, taskStatus }: { taskId: string; taskStatus?: string }) {
  const [members, setMembers] = React.useState<Member[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [now, setNow] = React.useState(0);
  const [selected, setSelected] = React.useState<Member | null>(null);

  React.useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  React.useEffect(() => {
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const [act, cmd] = await Promise.all([
          api.activity(taskId, { limit: 200 }),
          api.commands({ task: taskId, page: 0, size: 200 }),
        ]);
        if (!alive) return;
        const byWorker = new Map<string, Member>();
        const ensure = (key: string): Member => {
          let m = byWorker.get(key);
          if (!m) {
            m = {
              key,
              label: roleLabel(key),
              calls: 0,
              errors: 0,
              lastTs: 0,
              lastSummary: "",
              commands: [],
              activities: [],
            };
            byWorker.set(key, m);
          }
          return m;
        };
        for (const a of act.items) {
          // activity 里还混着 guard / scope_check 这类系统事件，它们不是执行成员。
          if (!isMemberKey(a.worker)) continue;
          const m = ensure(a.worker);
          m.activities.push(a);
          const ts = tsOf(a.ts);
          if (ts > m.lastTs) m.lastTs = ts;
        }
        for (const c of cmd.commands) {
          if (!isMemberKey(c.worker)) continue;
          const m = ensure(c.worker);
          m.commands.push(c);
          m.calls += 1;
          if (c.is_error) m.errors += 1;
          const ts = tsOf(c.created_at);
          if (ts > m.lastTs) m.lastTs = ts;
        }
        // 最近一条动态作为成员条上的「在做的事」。
        for (const m of byWorker.values()) {
          m.commands.sort((a, b) => tsOf(b.created_at) - tsOf(a.created_at));
          m.activities.sort((a, b) => b.seq - a.seq);
          const latestCmd = m.commands[0];
          const latestAct = m.activities[0];
          if (m.key.startsWith("work#") || m.key.startsWith("worker")) {
            // 执行器：显示「最近在跑什么工具」，比模型自述更可核对。
            if (latestCmd) {
              m.lastSummary = `${latestCmd.tool} · ${commandPreview(latestCmd.command).split("\n")[0].slice(0, 60)}`;
            } else if (latestAct) {
              m.lastSummary = latestAct.summary || latestAct.tool || latestAct.kind;
            }
          } else if (latestAct) {
            m.lastSummary = latestAct.summary || latestAct.tool || latestAct.kind;
          } else if (latestCmd) {
            m.lastSummary = latestCmd.tool;
          }
        }
        const order = (k: string) => (k === "planner" ? 0 : k === "mainagent" ? 1 : 2);
        const list = [...byWorker.values()].sort(
          (a, b) => order(a.key) - order(b.key) || b.lastTs - a.lastTs,
        );
        setMembers(list);
      } catch {
        // 失败保留上一次结果；下一次轮询重试。
      } finally {
        if (alive) setLoaded(true);
      }
    };
    void load();
    const t = setInterval(load, 10000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [taskId]);

  const running = taskStatus === "running";
  const liveCount = members.filter((m) => running && now - m.lastTs < 90_000).length;

  return (
    <>
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ActivityIcon className="size-4 text-primary" />
            执行成员
            <span className="text-muted-foreground text-xs font-normal">
              {members.length > 0 ? `${members.length} 位 · 运行中 ${liveCount}` : "任务尚未产生执行记录"}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {members.length === 0 ? (
            <p className="text-muted-foreground py-2 text-xs">
              {loaded ? "还没有成员产生工具调用或动态。" : "加载中…"}
            </p>
          ) : (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {members.map((m) => {
                const Icon = roleIcon(m.key);
                const live = running && now - m.lastTs < 90_000;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setSelected(m)}
                    className="hover:bg-muted/40 flex min-w-[190px] max-w-[280px] items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors"
                    title={`${m.label} · 最近 ${fmtRel(m.lastTs, now)}`}
                  >
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-full border",
                        roleTone(m.key),
                      )}
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="text-xs font-medium">{m.label}</span>
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            live ? "animate-pulse bg-emerald-500" : "bg-muted-foreground/40",
                          )}
                          title={live ? "运行中" : "空闲"}
                        />
                      </span>
                      <span className="text-muted-foreground block truncate text-[11px]">
                        {m.lastSummary || "暂无动作"}
                      </span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-right text-[11px] tabular-nums">
                      {m.calls} 次
                      {m.errors > 0 && <span className="block text-rose-400">失败 {m.errors}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Sheet open={selected !== null} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
          {selected ? (
            <>
              <SheetHeader className="border-b px-4 py-3">
                <SheetTitle className="flex items-center gap-2">
                  {React.createElement(roleIcon(selected.key), { className: "size-4 text-primary" })}
                  {selected.label}
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {selected.key}
                  </Badge>
                </SheetTitle>
                <SheetDescription>
                  工具调用 {selected.calls} 次 · 失败 {selected.errors} 次 · 最近活动{" "}
                  {fmtRel(selected.lastTs, now)}
                </SheetDescription>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
                <div className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                  <WrenchIcon className="size-3.5" /> 最近工具调用
                </div>
                {selected.commands.length === 0 ? (
                  <p className="text-muted-foreground py-2 text-xs">没有工具调用记录。</p>
                ) : (
                  <div className="flex flex-col divide-y rounded-md border">
                    {selected.commands.slice(0, 50).map((c) => (
                      <div key={c.id} className="flex items-start gap-2 px-2.5 py-1.5 text-xs">
                        <span
                          className={cn(
                            "mt-1 size-1.5 shrink-0 rounded-full",
                            c.is_error ? "bg-rose-500" : "bg-emerald-500",
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-medium">{c.tool}</span>
                            <span className="text-muted-foreground text-[10px] tabular-nums">
                              {fmtTime(c.created_at)}
                            </span>
                          </div>
                          <div className="text-muted-foreground group mt-0.5 flex items-center gap-1">
                            <code className="truncate font-mono text-[11px]">
                              {commandPreview(c.command).slice(0, 200)}
                            </code>
                            <InlineCopy text={commandPreview(c.command)} label="复制命令" />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="text-muted-foreground mt-4 mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                  <ActivityIcon className="size-3.5" /> 最近动态
                </div>
                {selected.activities.length === 0 ? (
                  <p className="text-muted-foreground py-2 text-xs">没有动态记录。</p>
                ) : (
                  <div className="flex flex-col divide-y rounded-md border">
                    {selected.activities.slice(0, 30).map((a) => (
                      <div key={a.seq} className="flex items-start gap-2 px-2.5 py-1.5 text-xs">
                        <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
                          {fmtTime(a.ts)}
                        </span>
                        <span className="min-w-0 flex-1 truncate" title={a.summary}>
                          {a.summary || a.tool || a.kind}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end border-t px-4 py-2">
                <Button variant="outline" size="sm" onClick={() => setSelected(null)}>
                  关闭
                </Button>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
