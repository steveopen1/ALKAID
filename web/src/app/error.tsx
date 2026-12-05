"use client";

/**
 * error.tsx：根级错误边界。
 *
 * 覆盖 (auth) 与任何没有自己 error.tsx 的路由段。根布局本身异常时由
 * global-error.tsx 兜底；这里处理「布局还在、页面内容崩了」的情况。
 */

import { ErrorState } from "@/components/error-state";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState error={error} reset={reset} title="页面加载失败" />;
}
