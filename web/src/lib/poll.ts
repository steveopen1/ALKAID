type Job = { timer: number | null; running: boolean; failures: number; fn: () => void | Promise<void>; base: number };

const jobs = new Map<string, Job>();

function visible() {
  return typeof document === "undefined" || !document.hidden;
}

function stop(key: string) {
  const job = jobs.get(key);
  if (!job) return;
  if (job.timer !== null) window.clearTimeout(job.timer);
  jobs.delete(key);
}

function schedule(key: string, job: Job, delay: number) {
  if (job.timer !== null) window.clearTimeout(job.timer);
  job.timer = window.setTimeout(() => tick(key), delay);
}

async function tick(key: string) {
  const job = jobs.get(key);
  if (!job) return;
  if (!visible()) {
    schedule(key, job, job.base);
    return;
  }
  if (job.running) return;
  job.running = true;
  try {
    await job.fn();
    job.failures = 0;
  } catch {
    job.failures = Math.min(job.failures + 1, 4);
  } finally {
    const current = jobs.get(key);
    if (current) {
      current.running = false;
      const delay = Math.min(current.base * 2 ** current.failures, Math.max(current.base, 60000));
      schedule(key, current, delay);
    }
  }
}

export function poll(key: string, fn: () => void | Promise<void>, intervalMs: number) {
  stop(key);
  const job: Job = { timer: null, running: false, failures: 0, fn, base: Math.max(intervalMs, 500) };
  jobs.set(key, job);
  void tick(key);
  return () => stop(key);
}

export function pausePolling() {
  for (const job of jobs.values()) {
    if (job.timer !== null) window.clearTimeout(job.timer);
    job.timer = null;
  }
}

export function resumePolling() {
  for (const key of jobs.keys()) {
    const job = jobs.get(key);
    if (job) void tick(key);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pausePolling();
    else resumePolling();
  });
}

let guardInstalled = false;

export function installIntervalGuard() {
  if (guardInstalled || typeof window === "undefined") return;
  guardInstalled = true;
  const nativeSet = window.setInterval.bind(window);
  const nativeClear = window.clearInterval.bind(window);
  let nextId = 1;
  const entries = new Map<number, { fn: TimerHandler; ms: number; native: number | null }>();
  window.setInterval = ((fn: TimerHandler, ms?: number) => {
    const id = nextId++;
    entries.set(id, { fn, ms: Math.max(Number(ms) || 1000, 500), native: nativeSet(fn, ms) });
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = ((id?: number) => {
    const entry = entries.get(Number(id));
    if (entry) {
      if (entry.native !== null) nativeClear(entry.native);
      entries.delete(Number(id));
      return;
    }
    nativeClear(Number(id));
  }) as typeof window.clearInterval;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      for (const entry of entries.values()) {
        if (entry.native !== null) nativeClear(entry.native);
        entry.native = null;
      }
      return;
    }
    for (const entry of entries.values()) {
      if (entry.native === null) entry.native = nativeSet(entry.fn, entry.ms);
    }
  });
}
