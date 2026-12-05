"use client";

/**
 * error.tsx：系统管理模块（配置/审计/拦截/能力中心等）的错误边界。
 */

import { ErrorState } from "@/components/error-state";

export default function SystemError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorState
      error={error}
      reset={reset}
      title="系统模块加载失败"
      hint="系统配置、审计或能力中心页面在渲染时出错。可以重试；已保存的配置不会因此丢失。"
    />
  );
}
