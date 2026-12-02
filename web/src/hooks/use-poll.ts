/**
 * use-poll.ts：无感轮询（静默刷新）的统一实现。
 *
 * 这个文件解决三类真实问题。它们叠加起来，就是用户说的"一直刷新导致没法正常使用"：
 *
 * 1. **页面不可见时仍在轮询**。
 *    切到别的浏览器标签、或者最小化窗口，`setInterval` 照跑 —— 实测发现页
 *    20 秒发了 27 个请求（6 个接口在轮询，最密 3s 一次）。这些请求在用户回来之前
 *    毫无用处。→ 用 `document.hidden` 暂停，重新可见时立刻补一轮。
 *
 * 2. **请求在飞时又发一轮**。
 *    接口慢的时候（5s 超时 vs 5s 间隔），上一轮没回来下一轮又发，请求越堆越多。
 *    → 用 in-flight 标记跳过重叠的那一轮。
 *
 * 3. **失败后无退避**。
 *    后端挂了时每 5 秒重试一次，日志全是同一个错误。→ 连续失败指数退避
 *    （5s → 10s → 20s，封顶 60s），成功一次立刻复位。
 *
 * 与"用户主动刷新"的区别：
 *   轮询是**静默**的 —— 不置 loading、不闪骨架、不动滚动位置。用户主动点刷新才显示
 *   进度条（各页面自己控制）。这是"无感"的核心：后台更新不该打断正在进行的阅读。
 */
"use client";

import * as React from "react";

export interface UsePollOptions {
  /** 轮询间隔（毫秒）。0 或负数 = 只跑首轮，不循环。 */
  intervalMs: number;
  /** 是否启用（例如"只在某个视图下轮询"）。默认 true。 */
  enabled?: boolean;
}

type PollFn = () => Promise<unknown> | unknown;

/**
 * usePoll 返回 `run(fn)`：调用方用它登记当前的拉取函数。
 *
 * ```tsx
 * const run = usePoll({ intervalMs: 5000 });
 * React.useEffect(() => { run(loadFlat); return () => run(null); }, [run, loadFlat]);
 * ```
 *
 * 为什么拉取函数是参数而不是 hook 的入参：
 *   fn 依赖一堆 state（筛选条件等），每次变化都是新引用。若 hook 持有它，
 *   它就得进 deps —— 每改一次筛选就重建定时器，反而更糟。传参让调用方
 *   自己决定何时重新登记。
 */
export function usePoll({ intervalMs, enabled = true }: UsePollOptions) {
  // 所有可变状态都放 ref：定时器回调里要读到最新值，不能依赖闭包快照
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = React.useRef(false);
  const failures = React.useRef(0);
  const fnRef = React.useRef<PollFn | null>(null);
  const aliveRef = React.useRef(true);
  // 让回调始终能拿到最新的调度器与原始间隔
  const intervalRef = React.useRef(intervalMs);
  intervalRef.current = intervalMs;
  const enabledRef = React.useRef(enabled);
  enabledRef.current = enabled;

  /** 清掉挂起的定时器。 */
  const clear = React.useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  /**
   * 调度下一轮。delay 默认取配置的间隔。
   * 用 setTimeout 而不是 setInterval：需要支持失败退避与"跳过一次"，
   * 这些都必须能改下一次的延迟长度，而 setInterval 的周期是固定的。
   */
  const schedule = React.useCallback(
    (delay?: number) => {
      clear();
      if (!aliveRef.current || !enabledRef.current) return;
      const base = intervalRef.current;
      if (base <= 0) return; // 只跑首轮
      timer.current = setTimeout(() => {
        void tick();
      }, delay ?? base);
    },
    [clear],
  );

  /**
   * 单轮执行。三条跳过规则依次判定：
   *   页面隐藏 → 不拉（等可见时补）；上一轮在飞 → 跳过；没有登记 fn → 跳过。
   */
  const tick = React.useCallback(async () => {
    if (!aliveRef.current) return;
    if (typeof document !== "undefined" && document.hidden) {
      schedule();
      return;
    }
    if (inFlight.current) {
      schedule();
      return;
    }
    const fn = fnRef.current;
    if (!fn) {
      schedule();
      return;
    }
    inFlight.current = true;
    try {
      await fn();
      failures.current = 0;
      schedule();
    } catch {
      // 连续失败指数退避：base → 2x → 4x → 8x，封顶 60s
      failures.current += 1;
      const backoff = Math.min(intervalRef.current * 2 ** Math.min(failures.current - 1, 4), 60_000);
      schedule(backoff);
    } finally {
      inFlight.current = false;
    }
  }, [schedule]);

  /** 登记/更换拉取函数。传 null 停掉轮询。 */
  const run = React.useCallback(
    (fn: PollFn | null) => {
      fnRef.current = fn;
      clear();
      if (!enabled || !fn || intervalMs <= 0) return;
      void tick();
    },
    [clear, enabled, intervalMs, tick],
  );

  // 切回可见时立刻补一轮 —— 用户刚回来就该看到最新数据，而不是等一个间隔。
  React.useEffect(() => {
    const onVisible = () => {
      if (document.hidden || !enabledRef.current || !fnRef.current) return;
      if (inFlight.current) return; // 已经在拉了，别重复
      void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [tick]);

  // 卸载时停表，避免在已卸载组件上 setState
  React.useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      clear();
    };
  }, [clear]);

  // 间隔或启用状态变了：重排一次
  React.useEffect(() => {
    if (!fnRef.current) return;
    if (!enabled) {
      clear();
      return;
    }
    schedule();
  }, [clear, enabled, intervalMs, schedule]);

  return run;
}
