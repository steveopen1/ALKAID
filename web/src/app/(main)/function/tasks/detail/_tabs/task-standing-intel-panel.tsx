/**
 * task-standing-intel-panel.tsx：任务配置里的「信息收集常驻」一节。
 * 主要函数/类型：
 *   - StandingIntelSection：任务运行中随时开关「信息收集常驻」。
 *
 * 为什么要有运行中开关：建任务时的勾选只在创建那一刻生效，而「要不要留一路
 * 专门扫基础信息」往往是跑起来看到资产面之后才判断得准的。
 */
"use client";

import * as React from "react";

import { Loader2Icon, RadarIcon } from "lucide-react";
import { toast } from "sonner";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import type { Agent } from "@/lib/types";

export function StandingIntelSection({ taskId }: { taskId: string }) {
  const [on, setOn] = React.useState<boolean | null>(null);
  const [agentKey, setAgentKey] = React.useState("");
  const [agents, setAgents] = React.useState<Agent[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [agentBusy, setAgentBusy] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    api
      .task(taskId)
      .then((t) => {
        if (alive) {
          setOn(!!t.standing_intel);
          setAgentKey(t.standing_agent ?? "");
        }
      })
      .catch(() => {});
    api
      .agents()
      .then((l) => {
        if (alive) setAgents(l.filter((a) => a.executor_key));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [taskId]);

  const changeAgent = async (key: string) => {
    if (agentBusy) return;
    setAgentBusy(true);
    try {
      await api.updateTask(taskId, { standing_agent: key });
      setAgentKey(key);
      // 只影响下一次重排：正在跑的那轮仍由原执行器跑完，说清楚免得以为没生效。
      toast.success(key ? `常驻意图已指定执行器 ${key}` : "常驻意图已回到内置 recon", {
        description: "下一次重排生效；正在跑的这一轮仍由原执行器跑完",
      });
    } catch (e) {
      toast.error(`更新常驻执行器失败：${(e as Error).message}`);
    } finally {
      setAgentBusy(false);
    }
  };

  const toggle = async (v: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.updateTask(taskId, { standing_intel: v });
      setOn(v);
      if (v) toast.success("已开启信息收集常驻：补下发 1 条常驻意图，占 1 个 worker 槽位");
      else toast.info("已关闭信息收集常驻：排队中的常驻意图已撤销，正在跑的那条跑完即止");
    } catch (e) {
      toast.error(`更新信息收集常驻失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <RadarIcon className="size-4 text-sky-500" /> 信息收集常驻
          {busy && <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <Switch
            id="standing-intel"
            checked={!!on}
            disabled={busy || on === null}
            onCheckedChange={(v) => void toggle(!!v)}
          />
          <label htmlFor="standing-intel" className="cursor-pointer text-sm">
            {on ? "开启：始终保持 1 条常驻侦察意图在队列" : "关闭：不占用额外的 worker 槽位"}
          </label>
        </div>
        <p className="text-muted-foreground text-xs">
          开启后始终保持 1 条常驻意图（登录入口／路径清单／公开情报合并成一条），跑完自动重排、最多重排 6 次
          （共 7 轮）。它与其他意图同池竞争 worker 槽位，不会突破 worker 数上限；worker 少于 2 个时不生效。
        </p>
        <div className="flex items-center gap-2">
          <label htmlFor="standing-agent" className="shrink-0 text-xs text-muted-foreground">
            执行器
          </label>
          <select
            id="standing-agent"
            className="h-8 min-w-0 flex-1 rounded-md border bg-card px-2 text-sm"
            value={agentKey}
            disabled={agentBusy}
            onChange={(e) => void changeAgent(e.target.value)}
          >
            <option value="">内置 recon（默认侦察 agent）</option>
            {agents
              .filter((a) => a.executor_key !== "recon")
              .map((a) => (
                <option key={a.key} value={a.executor_key}>
                  {a.executor_key}（{a.name}）
                </option>
              ))}
          </select>
        </div>
      </CardContent>
    </Card>
  );
}
