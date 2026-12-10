/**
 * judge-fallback-switch.tsx：模型兜底审批的全局开关（放在「拦截与审批」页 tab 行右侧）。
 *
 * 为什么单独抽出来并挪到 tab 行：
 *   - 它是**全局**开关（对所有任务生效），放在「拦截规则 → 模型配置」tab 深处，
 *     用户要先点两下才能看到状态；放到页头 tab 行右侧，一眼可见、一键可切。
 *   - 参考任务页「拦截审批」把「意图审核 / 自动处置」两个开关放在页头右侧的做法。
 *
 * 交互：切换即保存（PUT /intercept/judge），不做"改了还要点保存"的隐式状态，
 * 否则用户会以为已经生效了。
 *
 * 主要组件：JudgeFallbackSwitch
 */
"use client";

import * as React from "react";

import { toast } from "sonner";
import { BotIcon, Loader2Icon } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import type { JudgeConfig } from "@/lib/types";
import { cn } from "@/lib/utils";

export function JudgeFallbackSwitch() {
  const [cfg, setCfg] = React.useState<JudgeConfig | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let alive = true;
    api
      .interceptGetJudgeConfig()
      .then((c) => alive && setCfg(c))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  async function toggle(next: boolean) {
    if (!cfg || busy) return;
    setBusy(true);
    const prev = cfg;
    setCfg({ ...cfg, enabled: next }); // 乐观更新，失败回滚
    try {
      await api.interceptSetJudgeConfig({ ...cfg, enabled: next });
      toast.success(next ? "模型兜底审批已开启" : "模型兜底审批已关闭", {
        description: next
          ? "命中范围内且没有规则命中的命令，交由模型做语义判定"
          : "关闭后未命中规则的命令直接放行（不再走模型判断）",
      });
    } catch (e) {
      setCfg(prev);
      toast.error("切换失败：" + (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const enabled = !!cfg?.enabled;
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5",
        enabled ? "border-violet-400/60 bg-violet-500/10" : "border-border bg-muted/40",
      )}
      title="全局开关：作用于所有任务。开启后，命中拦截范围但没有规则命中的命令由模型判定 放行/转人工/拦截"
    >
      {busy || !cfg ? (
        <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <BotIcon className={cn("size-4 shrink-0", enabled ? "text-violet-600 dark:text-violet-400" : "text-muted-foreground")} />
      )}
      <div className="leading-tight">
        <p className="text-xs font-medium">模型兜底</p>
        <p className="text-[10px] text-muted-foreground">{error ? "读取失败" : enabled ? "已启用" : "未启用"}</p>
      </div>
      <Switch
        checked={enabled}
        disabled={busy || !cfg}
        onCheckedChange={(v) => void toggle(v)}
        aria-label="模型兜底审批开关"
      />
    </div>
  );
}
