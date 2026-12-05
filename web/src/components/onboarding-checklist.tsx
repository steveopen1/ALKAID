/**
 * onboarding-checklist.tsx：首次使用的「到第一份报告」三步引导。
 *
 * 为什么放在工作台而不是 setup 页：setup 只负责设密码，那时连登录态都还没有，
 * 没法调业务接口；而模型是否配好、有没有任务、有没有发现，都必须在登录后
 * 才能判断。工作台是登录后的第一屏，正好承接「配模型 → 建任务 → 看结果」。
 *
 * 设计原则：
 *  - 不假装有「内置靶场」：靶场是否可用取决于部署环境，硬塞一个必然跑不通的
 *    按钮比没有更伤信任。只做真实可完成的步骤。
 *  - 全部完成即自动隐藏，不再占老用户的屏幕；未完成也可手动收起。
 *  - 模型连通性用 /api/llm/test 实测，失败时把原因直接展示出来。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { ArrowRightIcon, CheckCircle2Icon, CircleIcon, Loader2Icon, PlugZapIcon, RocketIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import type { LLMProfile } from "@/lib/types";
import { cn } from "@/lib/utils";

const DISMISS_KEY = "alkaid_onboarding_dismissed";

type Step = {
  key: string;
  title: string;
  desc: string;
  href: string;
  cta: string;
  done: boolean;
};

export function OnboardingChecklist({
  profiles,
  taskCount,
  findingCount,
}: {
  profiles: LLMProfile[];
  taskCount: number;
  findingCount: number;
}) {
  // 静态导出预渲染时拿不到 localStorage —— 先按「已收起」渲染，挂载后再决定，
  // 避免水合前后结构不一致。
  const [mounted, setMounted] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(true);
  const [testing, setTesting] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
    try {
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  const steps: Step[] = [
    {
      key: "model",
      title: "配置模型",
      desc: "添加一个可用的模型服务，并设为默认。Agent 的一切推理都走它。",
      href: "/system/llm/",
      cta: "去配置",
      done: profiles.length > 0,
    },
    {
      key: "task",
      title: "创建第一个任务",
      desc: "填入授权目标与操作约束，启动探索。",
      href: "/function/tasks/",
      cta: "新建任务",
      done: taskCount > 0,
    },
    {
      key: "result",
      title: "查看发现与报告",
      desc: "确认漏洞后即可生成报告，在交付中心导出。",
      href: "/function/findings/",
      cta: "查看发现",
      done: findingCount > 0,
    },
  ];

  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;

  // 全部完成 → 永久收起（目标已达成）；用户手动收起 → 也收起。
  if (!mounted || dismissed || allDone) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // 隐私模式下写不了：本次会话内收起即可。
    }
    setDismissed(true);
  };

  const activeProfile = profiles.find((p) => p.is_default) ?? profiles[0];

  const testModel = async () => {
    if (!activeProfile || testing) return;
    const profileId = Number(activeProfile.id);
    if (!Number.isFinite(profileId)) {
      toast.error("无法识别模型配置 ID，请到系统配置中测试");
      return;
    }
    setTesting(true);
    try {
      const r = await api.testLLM(
        activeProfile.format,
        activeProfile.model,
        activeProfile.base_url ?? "",
        "", // 留空 = 用库里保存的 Key
        activeProfile.proxy ?? "",
        activeProfile.thinking_type ?? "",
        activeProfile.reasoning_effort ?? "",
        profileId,
        activeProfile.streaming ?? true,
      );
      if (r.ok) {
        toast.success(
          r.latency_ms ? `模型连通（${r.latency_ms} ms）` : "模型连通",
          { description: r.reply ? `回复：${r.reply.slice(0, 60)}` : undefined },
        );
      } else {
        toast.error("模型连接失败", { description: r.error?.slice(0, 160) });
      }
    } catch (e) {
      toast.error("模型连接失败", { description: (e as Error).message.slice(0, 160) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="border-primary/20 bg-gradient-to-br from-primary/[0.06] to-transparent py-4">
      <CardHeader className="pb-2">
        <div className="flex items-start gap-2">
          <span className="bg-primary/10 text-primary mt-0.5 flex size-7 items-center justify-center rounded-full">
            <RocketIcon className="size-4" />
          </span>
          <div>
            <CardTitle className="text-sm">开始使用 · {doneCount}/{steps.length}</CardTitle>
            <p className="text-muted-foreground mt-0.5 text-xs">三步建立第一个可交付的测试结果。</p>
          </div>
        </div>
        <CardAction className="flex items-center gap-2">
          {activeProfile ? (
            <Button size="xs" variant="outline" onClick={testModel} disabled={testing}>
              {testing ? <Loader2Icon className="size-3.5 animate-spin" /> : <PlugZapIcon className="size-3.5" />}
              测试模型
            </Button>
          ) : null}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="收起引导"
            title="不再显示"
            onClick={dismiss}
          >
            <XIcon className="size-3.5" />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2 pt-1 sm:grid-cols-3">
        {steps.map((s, i) => (
          <div
            key={s.key}
            className={cn(
              "rounded-lg border px-3 py-2.5 transition-colors",
              s.done ? "border-emerald-500/25 bg-emerald-500/[0.04]" : "bg-background/40",
            )}
          >
            <div className="flex items-center gap-1.5">
              {s.done ? (
                <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
              ) : (
                <CircleIcon className="text-muted-foreground/50 size-4 shrink-0" />
              )}
              <span className={cn("text-xs font-medium", s.done && "text-muted-foreground")}>
                {i + 1}. {s.title}
              </span>
            </div>
            <p className="text-muted-foreground mt-1 min-h-8 text-[11px] leading-relaxed">{s.desc}</p>
            {s.done ? (
              <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-500">
                <CheckCircle2Icon className="size-3" /> 已完成
              </span>
            ) : (
              <Link
                href={s.href}
                className="text-primary mt-1 inline-flex items-center gap-0.5 text-[11px] hover:underline"
              >
                {s.cta}
                <ArrowRightIcon className="size-3" />
              </Link>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
