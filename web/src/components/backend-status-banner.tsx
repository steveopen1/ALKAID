/**
 * backend-status-banner.tsx：后端不可达时的全局细条提示。
 *
 * 为什么需要：接口挂了以后，页面各自表现不同 —— 有的停在旧数据、有的空列表、
 * 有的只弹一次 toast。用户很难判断是「真的没有数据」还是「连不上服务」。
 * http 层在 fetch 网络错误/恢复时各发一次事件，这里统一显示/收起。
 *
 * 只处理**网络层失败**（fetch reject）。500/401 是业务/鉴权错误，另有处理路径。
 */
"use client";

import * as React from "react";

import { RefreshCwIcon, WifiOffIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

export function BackendStatusBanner() {
  const [down, setDown] = React.useState(false);

  React.useEffect(() => {
    const onDown = () => setDown(true);
    const onUp = () => setDown(false);
    window.addEventListener("alkaid:backend-down", onDown);
    window.addEventListener("alkaid:backend-up", onUp);
    return () => {
      window.removeEventListener("alkaid:backend-down", onDown);
      window.removeEventListener("alkaid:backend-up", onUp);
    };
  }, []);

  if (!down) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex shrink-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-600 dark:text-amber-400"
    >
      <WifiOffIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">与后端的连接已中断，页面数据可能不是最新。</span>
      <Button
        size="xs"
        variant="outline"
        className="ml-auto h-6 shrink-0"
        onClick={() => window.location.reload()}
      >
        <RefreshCwIcon className="size-3" />
        重新连接
      </Button>
    </div>
  );
}
