/**
 * animated-number.tsx：数值变化时"闪一下"的小组件。
 *
 * 为什么不做数字滚动（tween 插值到目标值）：
 *   在这个系统里数字来源是**轮询**（5s/10s 一次），不是用户操作的结果。
 *   滚动数字会让人以为"一直在变"，而实际上多数轮询拿回来的是同一个值 ——
 *   反而制造焦虑。真正需要传达的是"**它刚才变了**"，一次 600ms 的底色闪动
 *   信息量更高，成本更低（无 JS 插值、无额外渲染）。
 *
 * 实现：值变化时给容器加 `.mo-flash` 类，动画结束自动移除。
 *   用 key 也做不到（同值重渲染不该闪），所以必须比对前后值。
 */
"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export function AnimatedNumber({
  value,
  className,
  format,
}: {
  value: number;
  className?: string;
  /** 可选格式化（千分位/单位换算）；不传则原样 toString。 */
  format?: (n: number) => string;
}) {
  const [flash, setFlash] = React.useState(false);
  const prev = React.useRef(value);

  React.useEffect(() => {
    if (prev.current === value) return;
    prev.current = value;
    setFlash(true);
    // 与 CSS 里的 mo-flash 时长一致（600ms）。
    const t = window.setTimeout(() => setFlash(false), 620);
    return () => window.clearTimeout(t);
  }, [value]);

  return (
    <span className={cn("inline-block tabular-nums", flash && "mo-flash", className)}>
      {format ? format(value) : value.toLocaleString()}
    </span>
  );
}
