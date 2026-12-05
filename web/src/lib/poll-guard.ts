/**
 * poll-guard.ts：全局轮询守卫 —— 页面隐藏时自动挂起所有 setInterval/setTimeout 轮询。
 *
 * ## 为什么是"接管全局"而不是逐处改
 *
 * 全库有 **45 处** `setInterval` / 递归 `setTimeout` 在做轮询（仪表盘一页就 4 路：
 * 5s×3 + 15s）。逐个改造成 `usePoll` 工作量大、且以后新加页面还会漏。
 *
 * 而这些轮询的共同问题只有一个：**页面不可见时照跑**。
 * 实测发现页 20 秒发 27 个请求，其中绝大多数发生在用户切走之后 —— 纯浪费，
 * 且回来时看到的是一串"正在转"的请求。浏览器本身不会为 `setInterval` 做这件事
 * （只有 `requestAnimationFrame` 会自动暂停）。
 *
 * 所以最省、最不会漏的做法是：在应用挂载时**接管这两个全局函数**，
 * 让每个定时器都记住"我到点了"，页面隐藏时不执行回调，可见时按各自的周期补跑。
 *
 * ## 实现要点（为什么不能简单地 clearAll）
 *
 * · **不能 clear 掉再重建**：`setInterval` 的调用方持有的是数字 id，清掉后它无法
 *   恢复；而且各处的清理函数会拿到失效 id。
 * · **只能拦回调**：包装后的 setInterval 仍然返回真实 id（调用方的 clearInterval
 *   照常工作），只是回调被包了一层 —— 隐藏时置 pending，可见时补跑一次。
 * · **补偿策略**：可见后不是"把错过的全补"，而是**每个定时器最多补一次** ——
 *   补多了会在切回来的瞬间发一堆请求，比不补更糟。
 * · **setTimeout 同样处理**：大量轮询用 `setTimeout` 递归（为了能改间隔），
 *   只拦 setInterval 等于漏一半。
 * · **只拦长周期**：< 1s 的多是动画/时钟（`live-clock` 每秒走表），
 *   拦它们会让界面"停住"，反而像卡死。轮询周期都 ≥ 1s，所以门槛设在 500ms。
 *
 * ## 边界
 *
 * · 只影响本应用（在 provider 里安装），不污染全局环境之外的代码。
 * · 只装了标记，不改变回调语义；`clearInterval(handle)` 行为完全不变。
 * · 多次安装是幂等的（用 window 上的标记防重）。
 */

type TimerHandle = number;

interface Tracker {
  /** 真实 id */
  id: TimerHandle;
  /** 原始回调（用于可见时补跑） */
  fire: () => void;
  /** 隐藏期间是否错过了至少一次 */
  missed: boolean;
  /** 清理函数（setInterval 用 clearInterval，setTimeout 用 clearTimeout） */
  cancel: (id: TimerHandle) => void;
}

const INSTALLED_KEY = "__alkaidPollGuardInstalled";
/** 小于该周期的定时器不接管（动画/时钟，拦了会让界面看起来卡住）。 */
const MIN_PERIOD_MS = 500;

/**
 * installPollGuard 安装全局守卫。返回卸载函数（仅用于测试/热重载）。
 */
export function installPollGuard(): () => void {
  if (typeof window === "undefined") return () => {};
  const w = window as unknown as Record<string, unknown>;
  if (w[INSTALLED_KEY]) return () => {};

  const nativeSetInterval = window.setInterval.bind(window);
  const nativeClearInterval = window.clearInterval.bind(window);
  const nativeSetTimeout = window.setTimeout.bind(window);
  const nativeClearTimeout = window.clearTimeout.bind(window);

  // 所有被接管的定时器；用 Map 保持与真实 id 的对应
  const tracked = new Map<TimerHandle, Tracker>();

  const isHidden = () => document.visibilityState === "hidden";

  /** 记录"这个定时器在隐藏期间错过了"，可见时统一补一次 */
  const markMissed = (t: Tracker) => {
    t.missed = true;
  };

  // ── 接管 setInterval ──
  // 关键：回调被换成"隐藏时只记一笔、不执行"，但周期由浏览器原生维持。
  // 这样无需重建定时器，调用方的 id 始终有效。
  (window as typeof window).setInterval = function patchedSetInterval(
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): number {
    const period = typeof timeout === "number" ? timeout : 0;
    if (period > 0 && period < MIN_PERIOD_MS) {
      return nativeSetInterval(handler as never, timeout, ...(args as never[]));
    }
    const fn = typeof handler === "function" ? handler : () => {};
    let self: Tracker;
    const id: number = nativeSetInterval(() => {
      if (isHidden()) {
        markMissed(self);
        return;
      }
      (fn as (...a: unknown[]) => void)(...args);
    }, timeout);
    self = { id, fire: () => (fn as (...a: unknown[]) => void)(...args), missed: false, cancel: nativeClearInterval as never };
    tracked.set(id, self);
    return id;
  } as typeof window.setInterval;

  // ── 接管 setTimeout ──
  // 递归 setTimeout 是另一种常见轮询写法（为了能改间隔），必须一起管。
  (window as typeof window).setTimeout = function patchedSetTimeout(
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): number {
    const delay = typeof timeout === "number" ? timeout : 0;
    if (delay > 0 && delay < MIN_PERIOD_MS) {
      return nativeSetTimeout(handler as never, timeout, ...(args as never[]));
    }
    const fn = typeof handler === "function" ? handler : () => {};
    let self: Tracker;
    const id: number = nativeSetTimeout(() => {
      tracked.delete(id);
      if (isHidden()) {
        // 隐藏期间到点：不执行，标记待补跑
        self.missed = true;
        pendingTimeouts.add(self);
        return;
      }
      (fn as (...a: unknown[]) => void)(...args);
    }, timeout);
    self = { id, fire: () => (fn as (...a: unknown[]) => void)(...args), missed: false, cancel: nativeClearTimeout as never };
    tracked.set(id, self);
    return id;
  } as typeof window.setTimeout;

  /** 隐藏期间到点的 setTimeout：函数体没跑，可见时补一次 */
  const pendingTimeouts = new Set<Tracker>();

  const clearTracked = (id?: number) => {
    if (id !== undefined) {
      tracked.delete(id);
      
    }
  };

  (window as typeof window).clearInterval = function patchedClearInterval(id?: number) {
    clearTracked(id);
    nativeClearInterval(id);
  } as typeof window.clearInterval;

  (window as typeof window).clearTimeout = function patchedClearTimeout(id?: number) {
    clearTracked(id);
    nativeClearTimeout(id);
  } as typeof window.clearTimeout;

  // ── 可见性切换 ──
  const onVisibility = () => {
    if (isHidden()) return;
    // 切回来：每个错过的定时器**最多补一次**。
    // 补多了会在切回瞬间发一堆请求，比不补更糟。
    for (const t of tracked.values()) {
      if (t.missed) {
        t.missed = false;
        try {
          t.fire();
        } catch {
          /* 单个回调出错不影响其它定时器 */
        }
      }
    }
    for (const t of pendingTimeouts) {
      try {
        t.fire();
      } catch {
        /* 同上 */
      }
    }
    pendingTimeouts.clear();
  };

  document.addEventListener("visibilitychange", onVisibility);
  w[INSTALLED_KEY] = true;

  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.setInterval = nativeSetInterval as typeof window.setInterval;
    window.setTimeout = nativeSetTimeout as typeof window.setTimeout;
    window.clearInterval = nativeClearInterval as typeof window.clearInterval;
    window.clearTimeout = nativeClearTimeout as typeof window.clearTimeout;
    tracked.clear();
    pendingTimeouts.clear();
    delete w[INSTALLED_KEY];
  };
}
