"use client";

/**
 * error.tsx：功能模块（任务/发现/资产/流量/工具执行等）的错误边界。
 *
 * 比 (main) 级更贴近故障域：这里挂了不影响「系统/能力中心」，提示也更具体。
 */

import { ErrorState } from "@/components/error-state";

export default function FunctionError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorState
      error={error}
      reset={reset}
      title="功能模块加载失败"
      hint="任务、发现或资产数据在渲染时出错，可能是个别数据异常。可以重试；也可以先回到工作台或任务列表继续其他工作。"
      backHref="/dashboard/"
      backLabel="返回工作台"
    />
  );
}
