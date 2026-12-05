"use client";

/**
 * error.tsx：(main) 路由组的错误边界。
 *
 * 关键点：它嵌在 (main)/layout.tsx 内部，所以侧边栏、顶栏、主题都会保留 ——
 * 用户不会「整页白屏连导航都没了」，可以直接重试或切到别的模块。
 * 更细的模块边界在 function/ 与 system/ 下。
 */

import { ErrorState } from "@/components/error-state";

export default function MainError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorState
      error={error}
      reset={reset}
      title="页面渲染失败"
      hint="当前页面遇到异常，其他模块仍可正常使用。可以先重试；若反复出现，请把下面的错误 ID 提供给支持人员。"
    />
  );
}
