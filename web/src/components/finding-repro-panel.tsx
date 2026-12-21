"use client";

// finding-repro-panel.tsx：漏洞详情页右栏的「桌面复现」面板（外挂 repro-platform）。
// 复现进行中 → 实时桌面 iframe（noVNC，经 ALKAID 同源代理）；复现完成 → 录屏回放＋复现截图画廊。
// 支持放大。低耦合：直接用 http 助手，不改 api facade/types 锚定。
import * as React from "react";
import { createPortal } from "react-dom";

import { ImagesIcon, Loader2Icon, Maximize2Icon, MonitorIcon, PlayIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authFetch, get, post } from "@/lib/api/http";

type ReproJob = {
  id: number;
  finding_id: string;
  run_id: string;
  status: string;
  verdict: string;
  confidence: number | null;
  summary: string;
  recording_file: string;
  recording_bytes: number;
  recording_duration_s: number | null;
  error: string;
  created_at: string;
  finished_at: string | null;
};

type ReproState = {
  job: ReproJob | null;
  enabled: boolean;
  harness_available: boolean;
  can_start?: boolean;
  target_url?: string;
  view_url?: string;
  recording_url?: string;
};

type Shot = { url: string; caption: string; step: number };

const ACTIVE = new Set(["queued", "running"]);

// 录屏回放倍速：桌面复现的操作节奏偏慢，默认 1.5 倍速；可选 1 / 1.5 / 2 / 2.5 / 3（上限 3 倍速）。
// 选过的倍速记在 localStorage，下次打开沿用；没选过一律 1.5。
const PLAYBACK_RATES = [1, 1.5, 2, 2.5, 3];
const DEFAULT_PLAYBACK_RATE = 1.5;
const RATE_STORAGE_KEY = "alkaid_repro_playback_rate";

function loadPlaybackRate(): number {
  try {
    const v = Number(localStorage.getItem(RATE_STORAGE_KEY));
    if (PLAYBACK_RATES.includes(v)) return v;
  } catch {
    /* 隐私模式/禁用存储：用默认倍速 */
  }
  return DEFAULT_PLAYBACK_RATE;
}

/** 带倍速的录屏 <video>：rate 变化与元数据就绪时都重设 playbackRate（换源/重载会把速率重置回 1）。 */
function RecordingVideo({ src, rate, className }: { src: string; rate: number; className?: string }) {
  const ref = React.useRef<HTMLVideoElement | null>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [rate, src]);
  return (
    <video
      ref={ref}
      src={src}
      controls
      playsInline
      className={className}
      onLoadedMetadata={(e) => {
        e.currentTarget.playbackRate = rate;
      }}
    />
  );
}

function verdictMeta(verdict: string): { label: string; className: string } {
  switch (verdict) {
    case "reproduced":
      return { label: "已复现", className: "bg-red-500/15 text-red-600 dark:text-red-400" };
    case "not_reproduced":
      return { label: "未复现", className: "bg-muted text-muted-foreground" };
    case "inconclusive":
      return { label: "未定论", className: "bg-amber-500/15 text-amber-600 dark:text-amber-400" };
    default:
      return { label: verdict || "—", className: "bg-muted text-muted-foreground" };
  }
}

/**
 * 实时桌面 iframe（§13.46）：控制令牌下鼠标移入 noVNC 画布即聚焦（无需点击），移出则失焦、
 * 触发 iframe window blur 让 noVNC Keyboard._allKeysUp() 释放按键，并把焦点还给本页；
 * 本地输入框/拖拽/非鼠标指针不抢焦点。iframe 与页面同源（/api/repro/view/<token>）。
 */
function LiveViewFrame({ src, className }: { src: string; className: string }) {
  const ref = React.useRef<HTMLIFrameElement | null>(null);
  React.useEffect(() => {
    const iframe = ref.current;
    if (!iframe) return;
    let canvas: HTMLElement | null = null;
    let dwell = 0;
    let inside = false;
    const editable = (el: Element | null) =>
      !!el && ((el as HTMLElement).isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA");
    const onEnter = (ev: PointerEvent) => {
      if (ev.pointerType && ev.pointerType !== "mouse") return;
      if (editable(document.activeElement)) return;
      const d = iframe.contentDocument;
      if (!d || editable(d.activeElement) || ev.buttons) return;
      inside = true;
      window.clearTimeout(dwell);
      dwell = window.setTimeout(() => {
        if (!inside || !canvas) return;
        const dd = iframe.contentDocument;
        if (editable(document.activeElement) || (dd && editable(dd.activeElement))) return;
        try {
          canvas.focus({ preventScroll: true });
        } catch {
          canvas.focus();
        }
      }, 140);
    };
    const onLeave = () => {
      inside = false;
      window.clearTimeout(dwell);
      const d = iframe.contentDocument;
      if (!d || d.activeElement !== canvas) return;
      try {
        canvas?.blur();
      } catch {
        /* ignore */
      }
      try {
        iframe.contentWindow?.dispatchEvent(new Event("blur")); // noVNC Keyboard._allKeysUp()
      } catch {
        /* ignore */
      }
      try {
        iframe.blur(); // 焦点还给 ALKAID 页面
      } catch {
        /* ignore */
      }
    };
    const attach = () => {
      const d = iframe.contentDocument;
      const c = (d?.querySelector("canvas") as HTMLElement | null) || null;
      if (!c || c === canvas) return;
      if (canvas) {
        canvas.removeEventListener("pointerenter", onEnter as EventListener);
        canvas.removeEventListener("pointerleave", onLeave);
      }
      canvas = c;
      canvas.addEventListener("pointerenter", onEnter as EventListener);
      canvas.addEventListener("pointerleave", onLeave);
    };
    attach();
    const timer = window.setInterval(attach, 400); // noVNC 连接后创建 canvas / iframe 重挂后重绑
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(dwell);
      if (canvas) {
        canvas.removeEventListener("pointerenter", onEnter as EventListener);
        canvas.removeEventListener("pointerleave", onLeave);
        const d = iframe.contentDocument;
        if (d && d.activeElement === canvas) {
          try {
            canvas.blur();
            iframe.contentWindow?.dispatchEvent(new Event("blur"));
            iframe.blur();
          } catch {
            /* ignore */
          }
        }
      }
    };
  }, [src]);
  return (
    <iframe
      ref={ref}
      src={src}
      title="桌面复现实时画面"
      className={className}
      allow="clipboard-read; clipboard-write"
    />
  );
}

export function FindingReproPanel({ findingId }: { findingId: string }) {
  const [state, setState] = React.useState<ReproState | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [enlarged, setEnlarged] = React.useState(false);
  const [videoUrl, setVideoUrl] = React.useState<string>("");
  const [videoLoading, setVideoLoading] = React.useState(false);
  const [shots, setShots] = React.useState<Shot[]>([]);
  const [lightbox, setLightbox] = React.useState<string>("");
  const [realOpen, setRealOpen] = React.useState(false);
  const [realTarget, setRealTarget] = React.useState("");
  const [realGoal, setRealGoal] = React.useState("");
  const [realAuthorized, setRealAuthorized] = React.useState(false);
  const [templates, setTemplates] = React.useState<{ name: string; image: string; description: string }[]>([]);
  const [tpl, setTpl] = React.useState("default");
  const [rate, setRate] = React.useState<number>(DEFAULT_PLAYBACK_RATE);
  const blobRef = React.useRef<string>("");
  const shotBlobsRef = React.useRef<string[]>([]);

  // 录屏倍速：默认 1.5，挂载后读回上次选择（放在 effect 里，避免静态导出水合不一致）。
  React.useEffect(() => {
    setRate(loadPlaybackRate());
  }, []);
  const changeRate = (r: number) => {
    setRate(r);
    try {
      localStorage.setItem(RATE_STORAGE_KEY, String(r));
    } catch {
      /* ignore */
    }
  };

  // 沙箱模板（管理端「模板 / 镜像」维护）：随复现事件 policy.template 下发，决定沙箱镜像。
  React.useEffect(() => {
    (async () => {
      try {
        const d = await get<{ default: string; templates: { name: string; image: string; description: string }[] }>(
          "/findings/repro/templates",
        );
        const list = d.templates || [];
        setTemplates(list);
        setTpl((prev) => (prev && list.some((t) => t.name === prev) ? prev : d.default || "default"));
      } catch {
        /* 模板列表不可用时按网关默认模板 */
      }
    })();
  }, []);

  const load = React.useCallback(async () => {
    try {
      const data = await get<ReproState>(`/findings/${findingId}/repro`);
      setState(data);
    } catch {
      /* 面板非关键路径，静默 */
    }
  }, [findingId]);

  React.useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [load]);

  const job = state?.job ?? null;
  const active = job ? ACTIVE.has(job.status) : false;
  const done = job ? !ACTIVE.has(job.status) && job.status !== "error" : false;
  const recordingUrl = state?.recording_url ?? "";

  // 录屏经 authFetch 取 blob（带 JWT）→ object URL，供 <video> 播放与拖动。
  React.useEffect(() => {
    if (!done || !recordingUrl) return;
    let cancelled = false;
    setVideoLoading(true);
    (async () => {
      try {
        const resp = await authFetch(recordingUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        if (cancelled) return;
        if (blobRef.current) URL.revokeObjectURL(blobRef.current);
        const url = URL.createObjectURL(blob);
        blobRef.current = url;
        setVideoUrl(url);
      } catch {
        if (!cancelled) setVideoUrl("");
      } finally {
        if (!cancelled) setVideoLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [done, recordingUrl]);

  // 复现截图画廊：取原生证据列表，过滤本次复现作业截图，逐张 authFetch→blob（确保鉴权显示）。
  const jobId = job?.id;
  React.useEffect(() => {
    if (!done || !jobId) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await get<{ items: { evidence: { filename: string; caption: string; step_index: number }; url: string }[] }>(
          `/exploration/findings/${findingId}/evidence`,
        );
        const mine = (data.items || [])
          .filter((it) => it.evidence.filename.startsWith(`repro-${jobId}-`))
          .sort((a, b) => a.evidence.step_index - b.evidence.step_index)
          .slice(0, 24);
        const out: Shot[] = [];
        for (const it of mine) {
          if (cancelled) return;
          try {
            const resp = await authFetch(it.url);
            if (!resp.ok) continue;
            const blob = await resp.blob();
            const url = URL.createObjectURL(blob);
            shotBlobsRef.current.push(url);
            out.push({ url, caption: it.evidence.caption, step: it.evidence.step_index });
          } catch {
            /* 单张失败跳过 */
          }
        }
        if (!cancelled) setShots(out);
      } catch {
        /* 静默 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [done, jobId, findingId]);

  React.useEffect(() => () => {
    if (blobRef.current) URL.revokeObjectURL(blobRef.current);
    shotBlobsRef.current.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const startReplica = async () => {
    setStarting(true);
    try {
      await post(`/findings/${findingId}/repro`, tpl ? { template: tpl } : {});
      toast.success("已发起桌面复现");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "发起失败");
    } finally {
      setStarting(false);
    }
  };

  const startReal = async () => {
    if (!realAuthorized || !realTarget.trim()) {
      toast.error("需勾选授权确认并填写目标 URL");
      return;
    }
    setStarting(true);
    try {
      await post(`/findings/${findingId}/repro`, {
        mode: "real",
        target_url: realTarget.trim(),
        goal: realGoal.trim() || undefined,
        authorized: true,
        template: tpl || undefined,
      });
      toast.success("已发起真实目标复现");
      setRealOpen(false);
      setShots([]);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "发起失败");
    } finally {
      setStarting(false);
    }
  };

  const liveView = active && state?.view_url ? state.view_url : "";
  const canEnlarge = Boolean(liveView || videoUrl);

  // 倍速切换条：只对录屏回放显示（实时画面没有倍速概念）。
  const rateBar = (
    <div className="inline-flex items-center gap-0.5 rounded-md border bg-background p-0.5 shadow-sm" role="group" aria-label="录屏回放倍速">
      <span className="px-1 text-[11px] text-muted-foreground">倍速</span>
      {PLAYBACK_RATES.map((r) => (
        <button
          key={r}
          type="button"
          onClick={() => changeRate(r)}
          aria-pressed={rate === r}
          title={`${r} 倍速`}
          className={`rounded px-1.5 py-0.5 text-[11px] tabular-nums transition-colors ${
            rate === r ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
          }`}
        >
          {r}x
        </button>
      ))}
    </div>
  );

  const media = (big: boolean) => {
    if (liveView) {
      return (
        <LiveViewFrame
          src={liveView}
          className={big ? "h-full w-full border-0" : "aspect-video w-full rounded-md border bg-black"}
        />
      );
    }
    if (videoUrl) {
      return (
        <RecordingVideo
          src={videoUrl}
          rate={rate}
          className={big ? "h-full w-full bg-black" : "aspect-video w-full rounded-md border bg-black"}
        />
      );
    }
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded-md border bg-muted text-muted-foreground text-xs">
        {videoLoading ? <Loader2Icon className="size-4 animate-spin" /> : active ? "正在连接实时桌面…" : "暂无录屏"}
      </div>
    );
  };

  return (
    <Card className="h-fit">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-1.5 text-sm">
          <MonitorIcon className="size-4" />
          桌面复现
        </CardTitle>
        {canEnlarge ? (
          <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setEnlarged(true)} title="放大">
            <Maximize2Icon className="size-3.5" />
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {state === null ? (
          <div className="flex aspect-video items-center justify-center rounded-md border bg-muted">
            <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
          </div>
        ) : !state.enabled ? (
          <p className="text-muted-foreground text-xs">桌面复现未配置（缺少复现网关凭据）。</p>
        ) : (
          <>
            {media(false)}
            <div className="flex flex-wrap items-center gap-2">
              {active ? (
                <Badge variant="outline" className="gap-1">
                  <Loader2Icon className="size-3 animate-spin" />
                  {job?.status === "queued" ? "排队中" : "复现中"}
                </Badge>
              ) : done && job ? (
                <Badge variant="outline" className={verdictMeta(job.verdict).className}>
                  {verdictMeta(job.verdict).label}
                </Badge>
              ) : job?.status === "error" ? (
                <Badge variant="outline" className="bg-red-500/15 text-red-600">失败</Badge>
              ) : null}
              {done && job?.recording_duration_s ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {job.recording_duration_s.toFixed(1)}s · {(job.recording_bytes / 1024).toFixed(0)} KB
                </span>
              ) : null}
              {videoUrl && !liveView ? <span className="ml-auto">{rateBar}</span> : null}
            </div>
            {done && job?.summary ? (
              <p className="line-clamp-3 text-muted-foreground text-xs leading-relaxed">{job.summary}</p>
            ) : null}
            {job?.status === "error" && job.error ? (
              <p className="text-red-600 text-xs dark:text-red-400">{job.error}</p>
            ) : null}

            {shots.length > 0 ? (
              <div className="flex flex-col gap-1">
                <span className="flex items-center gap-1 text-muted-foreground text-xs">
                  <ImagesIcon className="size-3.5" />
                  复现截图（{shots.length}）
                </span>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {shots.map((s) => (
                    <button
                      key={s.url}
                      type="button"
                      className="shrink-0 overflow-hidden rounded border bg-muted"
                      title={s.caption || `步骤 ${s.step}`}
                      onClick={() => setLightbox(s.url)}
                    >
                      <img src={s.url} alt={s.caption || `步骤 ${s.step}`} className="h-16 w-24 object-cover" />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {active ? (
              <p className="text-muted-foreground text-xs">复现进行中，上方为实时桌面（鼠标移入即可键入，移出归还；分享链接仍只读）。</p>
            ) : (
              <div className="flex flex-col gap-2">
                {state.target_url ? (
                  <p className="truncate text-[11px] text-muted-foreground" title={state.target_url}>
                    复现目标：{state.target_url}
                  </p>
                ) : null}
                {templates.length > 0 ? (
                  <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>沙箱模板</span>
                    <select
                      value={tpl}
                      onChange={(e) => setTpl(e.target.value)}
                      className="rounded-md border bg-background px-1.5 py-1 text-xs text-foreground outline-none focus:border-primary"
                      title={templates.find((t) => t.name === tpl)?.image}
                    >
                      {templates.map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name}
                          {t.description ? ` · ${t.description}` : ""}
                        </option>
                      ))}
                    </select>
                    <span className="truncate font-mono text-[10px] opacity-70">
                      {templates.find((t) => t.name === tpl)?.image}
                    </span>
                  </label>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {state.can_start ?? state.harness_available ? (
                    <Button size="sm" variant="outline" onClick={() => void startReplica()} disabled={starting}>
                      {starting ? <Loader2Icon data-icon="inline-start" className="animate-spin" /> : done ? <RefreshCwIcon data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                      {done ? "重新复现" : "发起复现"}
                    </Button>
                  ) : (
                    <p className="text-muted-foreground text-xs">未能从该漏洞自动推导目标 URL，请用「真实目标复现」手动填写。</p>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setRealOpen(true)} disabled={starting}>
                    <PlayIcon data-icon="inline-start" />
                    真实目标复现
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>

      {realOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-lg border bg-background p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-semibold text-sm">真实目标复现</span>
              <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setRealOpen(false)}>
                <XIcon className="size-4" />
              </Button>
            </div>
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">目标 URL（你自有/已授权的受控实例）</span>
                <input
                  className="rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:border-primary"
                  placeholder="https://your-controlled-instance.example.com"
                  value={realTarget}
                  onChange={(e) => setRealTarget(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">复现目标（可选，留空按漏洞类别非破坏性默认）</span>
                <textarea
                  className="min-h-[64px] rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:border-primary"
                  placeholder="例如：只读打开某未授权接口并截图实证；不写不改。"
                  value={realGoal}
                  onChange={(e) => setRealGoal(e.target.value)}
                />
              </label>
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" className="mt-0.5" checked={realAuthorized} onChange={(e) => setRealAuthorized(e.target.checked)} />
                <span className="text-muted-foreground">我确认对该目标已获授权，且仅做非破坏性复现（不写 webshell/可执行文件、不覆盖站点、不做账号锁定/DoS）。</span>
              </label>
              <Button size="sm" onClick={() => void startReal()} disabled={starting || !realAuthorized || !realTarget.trim()}>
                {starting ? <Loader2Icon data-icon="inline-start" className="animate-spin" /> : <PlayIcon data-icon="inline-start" />}
                发起复现
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {enlarged
        ? createPortal(
            // 挂到 document.body：面板所在列有祖先创建了 fixed 包含块，直接 fixed inset-0 只能盖住右栏，
            // 顶部栏还会挡住遮罩里的按钮（倍速/关闭点不到）。
            <div className="fixed inset-0 z-50 flex flex-col bg-black/90 p-4" role="dialog" aria-modal="true">
              <div className="mb-2 flex items-center justify-between gap-2 text-white">
                <span className="text-sm">桌面复现 · {liveView ? "实时画面" : "录屏回放"}</span>
                <div className="flex items-center gap-2">
                  {videoUrl && !liveView ? rateBar : null}
                  <Button variant="ghost" size="sm" className="text-white hover:bg-white/10" onClick={() => setEnlarged(false)}>
                    <XIcon className="size-4" />
                    关闭
                  </Button>
                </div>
              </div>
              <div className="min-h-0 flex-1">{media(true)}</div>
            </div>,
            document.body,
          )
        : null}

      {lightbox ? (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4" role="dialog" aria-modal="true" onClick={() => setLightbox("")}>
          <div className="mb-2 flex w-full items-center justify-end text-white">
            <Button variant="ghost" size="sm" className="text-white hover:bg-white/10" onClick={() => setLightbox("")}>
              <XIcon className="size-4" />
              关闭
            </Button>
          </div>
          <img src={lightbox} alt="复现截图" className="max-h-full max-w-full rounded-md object-contain shadow-2xl" />
        </div>
      ) : null}
    </Card>
  );
}
