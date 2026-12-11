/**
 * error-state.tsx：错误边界与行内错误态的共用 UI。
 * 主要函数/类型：
 *   - ErrorState：整页级错误（error.tsx 使用）—— 图标 + 标题 + 错误 ID + 重试/返回。
 *   - InlineError：卡片/区块内的错误提示（AsyncState 使用）。
 *
 * 为什么必须有：以前 app/ 下没有任何 error.tsx，任何一个页面组件抛异常
 * （最典型的是后端某个字段从 string 变成 null 后前端 .length 崩溃）都会
 * 整页白屏 —— 连侧边栏都没了，用户只能刷新或退回登录页。商用系统的最低
 * 要求是「页面挂了，壳还在，能重试、能回去、能报错给支持」。
 *
 * 错误 ID：Next 在生产构建里会把服务端错误摘要放进 error.digest。客户端
 * 渲染异常没有 digest，这里生成一个短 ID（时间戳 base36），让用户报障时
 * 有东西可提供。ID 同时写进 console.error，便于对照日志。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import { AlertTriangleIcon, CheckIcon, CopyIcon, HouseIcon, RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type BoundaryError = Error & { digest?: string };

/** 生成一个可读的错误 ID：优先用 Next 的 digest，否则本地生成。 */
export function errorRef(error: BoundaryError): string {
  if (error.digest) return String(error.digest).slice(0, 12).toUpperCase();
  // 时间戳 + 随机后缀，避免同一秒内多次报错撞号。
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${ts}-${rand}`;
}

export function ErrorState({
  error,
  reset,
  title = "页面加载失败",
  hint = "该页面在渲染时遇到异常。可以重试；如果反复出现，请把下面的错误 ID 提供给支持人员。",
  backHref = "/dashboard/",
  backLabel = "返回工作台",
  className,
}: {
  error: BoundaryError;
  reset?: () => void;
  title?: string;
  hint?: string;
  backHref?: string;
  backLabel?: string;
  className?: string;
}) {
  const ref = React.useMemo(() => errorRef(error), [error]);
  // DOM 被外力改写（浏览器翻译、插件、脚本手工改节点）导致的报错：
  // React 的虚拟树与真实 DOM 已经对不上，`reset()` 只是重新渲染同一棵树，
  // 修不好 —— 必须整页重新加载才能恢复干净 DOM。这类错误单独给按钮和解释。
  const domCorrupted = React.useMemo(
    () => /removeChild|insertBefore|replaceChild|appendChild|not a child of this node/i.test(error.message || ""),
    [error],
  );
  const [copied, setCopied] = React.useState(false);

  // 控制台留一份完整信息：错误 ID 是用户能看到的唯一线索，必须能对上日志。
  React.useEffect(() => {
    console.error(`[ui] 页面异常 ref=${ref}`, error);
  }, [error, ref]);

  const copy = async () => {
    try {
      const detail = [`ref: ${ref}`, `message: ${error.message || "（无消息）"}`, error.stack ?? ""].join("\n");
      await navigator.clipboard.writeText(detail);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 剪贴板权限被拒：不打扰用户，ID 本身已经显示在页面上。
    }
  };

  return (
    <div className={cn("flex min-h-[60vh] items-center justify-center p-6", className)}>
      <div className="w-full max-w-lg rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <span className="bg-destructive/10 text-destructive mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full">
            <AlertTriangleIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="font-semibold text-lg tracking-tight">{title}</h1>
            <p className="text-muted-foreground mt-1 text-sm">{hint}</p>
          </div>
        </div>

        {domCorrupted ? (
          <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
            这类报错通常是**浏览器自动翻译或扩展插件改写了页面结构**导致的（本系统已声明
            <code className="mx-1">translate=&quot;no&quot;</code>，但旧版页面缓存或第三方插件仍可能触发）。
            请点「重新加载页面」；若仍反复出现，把浏览器扩展/翻译功能关掉再试。
          </p>
        ) : null}

        {error.message ? (
          <pre className="bg-muted/50 text-muted-foreground mt-4 max-h-32 overflow-auto rounded-md border px-3 py-2 text-xs whitespace-pre-wrap break-all">
            {error.message}
          </pre>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {domCorrupted ? (
            <Button size="sm" onClick={() => window.location.reload()}>
              <RefreshCwIcon className="size-4" />
              重新加载页面
            </Button>
          ) : reset ? (
            <Button size="sm" onClick={reset}>
              <RefreshCwIcon className="size-4" />
              重试
            </Button>
          ) : null}
          <Button size="sm" variant="outline" asChild>
            <Link href={backHref}>
              <HouseIcon className="size-4" />
              {backLabel}
            </Link>
          </Button>
          <Button size="sm" variant="ghost" onClick={copy}>
            {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
            {copied ? "已复制" : "复制错误信息"}
          </Button>
        </div>

        <div className="text-muted-foreground/70 mt-4 border-t pt-3 font-mono text-[10px]">
          错误 ID：<span className="select-all">{ref}</span>
        </div>
      </div>
    </div>
  );
}

/** InlineError：区块级错误提示，嵌入卡片/列表内部，不夺走整个页面。 */
export function InlineError({
  message,
  onRetry,
  className,
}: {
  message?: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "border-destructive/25 bg-destructive/5 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs",
        className,
      )}
      role="alert"
    >
      <AlertTriangleIcon className="text-destructive size-4 shrink-0" />
      <span className="text-muted-foreground min-w-0 flex-1 truncate" title={message ?? undefined}>
        {message || "加载失败"}
      </span>
      {onRetry ? (
        <Button size="xs" variant="outline" onClick={onRetry}>
          重试
        </Button>
      ) : null}
    </div>
  );
}
