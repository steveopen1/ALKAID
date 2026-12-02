/**
 * poll-guard-mount.tsx：在应用根节点安装全局轮询守卫。
 *
 * 为什么不直接在 layout 里调 installPollGuard()：
 *   layout 是 Server Component（有 metadata、SSR 偏好注入），而守卫要碰
 *   `window`。必须放在客户端组件的 effect 里，且要在**任何业务组件挂载之前**
 *   生效 —— 所以放在 body 的第一个子元素，effect 先于子树执行。
 */
"use client";

import * as React from "react";

import { installPollGuard } from "@/lib/poll-guard";

export function PollGuardMount() {
  React.useEffect(() => {
    // 安装失败（比如环境不支持）不该影响页面：守卫只是省电优化。
    try {
      return installPollGuard();
    } catch {
      return undefined;
    }
  }, []);
  return null;
}
