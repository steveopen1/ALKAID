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

export function StandingIntelSection({ taskId }: { taskId: string }) {
  const [on, setOn] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    api
      .task(taskId)
      .then((t) => {
        if (alive) setOn(!!t.standing_intel);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [taskId]);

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
          开启后始终保持 1 条常驻意图（登录入口／路径清单／公开情报合并成一条），跑完自动重排、最多 6 次。
          它与其他意图同池竞争 worker 槽位，不会突破 worker 数上限；worker 少于 2 个时不生效。
        </p>
      </CardContent>
    </Card>
  );
}
