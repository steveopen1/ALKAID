/**
 * use-persisted-number.ts：带白名单校验的 localStorage 数字状态。
 *
 * 用途：表格「每页条数」。用户把审计表调到 100 行后，希望下次进来还是 100，
 * 而不是每换一页都要重选。白名单防止历史脏值/手工改 localStorage 把请求打爆。
 */
"use client";

import * as React from "react";

export function usePersistedNumber(key: string, fallback: number, allowed: readonly number[]) {
  const [value, setValue] = React.useState<number>(fallback);

  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      const n = raw ? Number(raw) : NaN;
      if (allowed.includes(n)) setValue(n);
    } catch {
      // 隐私模式：用默认值。
    }
    // key/allowed 是模块级常量，不随渲染变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  React.useEffect(() => {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      // ignore
    }
  }, [key, value]);

  return [value, setValue] as const;
}
