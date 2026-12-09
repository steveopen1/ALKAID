/**
 * sessions-tab.tsx：会话面板，按主 Agent/规划/Worker 分组展示任务活动流水，支持历史分页与直播窗口。
 * 主要函数/类型：
 *   - SessionsTab：会话面板主组件（分组、审核开关、滚动加载）。
 *   - SessionState / SessionStore：会话内存状态结构。
 *   - TokenMetrics / statusIcon / fmtDuration：令牌徽标、状态图标与时长格式化。
 */
"use client";

import * as React from "react";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  Bot,
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleXIcon,
  ClockIcon,
  HistoryIcon,
  Loader2Icon,
  PaperclipIcon,
  PlusIcon,
  RadioIcon,
  RotateCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon, // 【二开·P-INTENT·U3】审核会话图标
  SquareIcon,
  Trash2Icon,
  UserIcon,
  UsersRoundIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { ApprovalExecutionFocus, useApprovalFocus, useApprovalHistory } from "@/components/approval-execution-focus";
import { EngineerAvatar, type EngineerRole } from "@/components/engineer-avatar";
import { MentionTextarea, type MentionMember } from "@/components/mention-textarea";
import { SideQuestionButton, SideQuestionWorkspace } from "@/components/side-question-workspace";
import { TeamHandoffFeed, type TeamIntentInfo } from "@/components/team-handoff-feed";
import { TodoPopover } from "@/components/todo-popover";
import { Transcript } from "@/components/transcript";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useSideQuestions } from "@/hooks/use-side-questions";
import { api, openSSE } from "@/lib/api";
import { shouldSubmitOnKey, useChatSendMode } from "@/lib/chat-send-mode";
import { MOCK } from "@/lib/mock/enabled";
import { useFileIntake } from "@/lib/use-file-intake";
import { isBtwCommand } from "@/lib/side-questions";
import { taskAssetSourceLabel, taskAssetTypeLabel } from "@/lib/task-assets";
import type {
  Activity,
  ChatAttachment,
  IntentAsset,
  InterceptApprovalRow,
  Session,
  SessionStatus,
  SessionTokenUsage,
  TaskLLMResolution,
  TaskLLMResolutions,
  TaskNode,
  TokenTotal,
} from "@/lib/types";
import { cn, fmtBytes, fmtDuration, fmtTokens } from "@/lib/utils";

import { REVIEW_ENABLED_CHANGED_EVENT } from "./review-events";
import { ReviewPanel } from "./review-panel"; // 【二开·P-INTENT·U3】审核会话面板

// resolutionLabel names the LLM a session runs on. The badge shows this alone and
// keeps the model id in its tooltip. Env-backed configs can arrive without a name,
// so fall back to the model id rather than rendering an empty badge.
function resolutionLabel(r: TaskLLMResolution): string {
  return r.name || r.model || "未命名配置";
}

// ── Reliability model (see docs/task-session-history-sse-remediation.md) ──────────
// The task's activity is NO LONGER one unbounded `allActivity` array replayed from
// SSE since=0. Instead:
//   • Each UI session (main | plan | intent:<id>) has its own lazily-loaded, reverse-
//     paginated cache (SessionState below). Opening a session loads only its latest
//     page; scrolling up pages older history in.
//   • A single task-level SSE (opened at since=snapshot_cursor from the first history
//     page) tails ALL agents' new activity; frames are dispatched by session_key.
//   • History + SSE meet gap-free at snapshot_cursor and are merged by seq (dedup),
//     so refresh / tab-switch / sleep / reconnect never drop the newest records.

const PAGE = 200; // history page size
const SYSTEM_SCAN_PAGE = 500; // generic activity pages scanned to recover sparse system audit events
const MAX_KEEP = 4000; // per-session in-memory cap; older pages re-fetched on scroll-up
const STREAM_WINDOW_MS = 5000; // "live" = activity seen within this window
const MAX_WORKER_MESSAGE_CHARS = 4000;

function newWorkerMessageRequestID(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `worker-message-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  );
}

function workerMessageCharCount(value: string): number {
  return Array.from(value).length;
}

// One session's lazily-loaded, reverse-paginated cache. `lastTs`/`unread` are kept
// live even for sessions that were never opened, so the list shows liveness + unread
// without holding their full history.
type SessionState = {
  items: Activity[];
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean; // older history remains above the loaded window
  earliestSeq: number; // earliest loaded id — reverse-pagination anchor
  unread: number;
  lastTs: string; // most-recent activity time (drives live badge; updated even when unloaded)
  error?: string;
};
type SessionStore = Record<string, SessionState>;

function emptyState(): SessionState {
  return {
    items: [],
    loaded: false,
    loading: false,
    loadingMore: false,
    hasMore: false,
    earliestSeq: 0,
    unread: 0,
    lastTs: "",
  };
}

// sessionKeyOf routes an activity to its stable session key. worker="planner" covers
// BOTH the Goal Agent's round-0 decomposition and the Planner (single Plan session).
function sessionKeyOf(a: Activity): string {
  if (a.worker === "system" || a.kind === "llm_switch" || a.kind === "llm_failover") return "system";
  if (a.worker === "mainagent") return `main:${a.main_seg ?? 0}`; // one key per conversation segment
  if (a.worker === "planner") return "plan";
  if (a.intent_id) return `intent:${a.intent_id}`;
  return "unknown";
}

// mergeBySeq unions two activity lists by seq (dedup) in ascending seq order. Every
// data source — latest page, older page, SSE compensation, live tail — goes through
// this, so history responses can never clobber live records received meanwhile.
function mergeBySeq(current: Activity[], incoming: Activity[]): Activity[] {
  if (!incoming.length) return current;
  const bySeq = new Map<number, Activity>();
  for (const a of current) bySeq.set(a.seq, a);
  for (const a of incoming) bySeq.set(a.seq, a);
  return [...bySeq.values()].sort((p, q) => p.seq - q.seq);
}

const TokenMetrics = React.forwardRef<
  HTMLSpanElement,
  React.ComponentPropsWithoutRef<"span"> & {
    input: number;
    cache: number;
    output: number;
    labels?: "short" | "long";
  }
>(({ input, cache, output, labels = "short", className, ...props }, ref) => {
  const names = labels === "short" ? ["入", "缓", "出"] : ["input", "cache", "output"];
  const values = [input, cache, output];
  return (
    <span
      ref={ref}
      className={cn("inline-flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground", className)}
      {...props}
    >
      {values.map((value, index) => (
        <React.Fragment key={names[index]}>
          <span>{names[index]}</span>
          <Badge variant="secondary" className="h-5 px-1.5 font-mono tabular-nums">
            {fmtTokens(value)}
          </Badge>
        </React.Fragment>
      ))}
    </span>
  );
});
TokenMetrics.displayName = "TokenMetrics";

// fmtDuration renders an elapsed milliseconds span compactly (90s → 1m30s).
// 工程师会话的状态分组：跑得越久列表越长（每跑一条意图就多一个会话），
// 平铺列表在几十上百条时没法看，按状态分组 + 默认折叠「已经结束的」才扫得动。
const WORKER_GROUPS: { key: string; label: string; statuses: SessionStatus[]; defaultOpen: boolean }[] = [
  { key: "running", label: "执行中", statuses: ["running"], defaultOpen: true },
  { key: "pending", label: "待领取", statuses: ["pending"], defaultOpen: true },
  { key: "paused", label: "暂停 / 受阻", statuses: ["paused", "blocked"], defaultOpen: false },
  { key: "done", label: "已完成 / 收敛", statuses: ["done", "exhausted"], defaultOpen: false },
  { key: "other", label: "停止 / 删除", statuses: ["stopped", "deleted"], defaultOpen: false },
];

// 「工作中」的三种口径。严格 running 只覆盖真正在跑的；最近活跃把刚结束不久的也算上，
// 避免 worker 交完活、状态已经变 done 但你还在盯这条线时它突然从列表里消失。
type WorkerMode = "all" | "working" | "recent";
const WORKER_MODE_LABEL: Record<WorkerMode, string> = {
  all: "全部",
  working: "仅执行中",
  recent: "最近 5 分钟活跃",
};
const WORKER_MODE_ITEMS: WorkerMode[] = ["all", "working", "recent"];
const RECENT_ACTIVE_MS = 5 * 60 * 1000;

const roleMeta = {
  mainagent: { label: "主 Agent", icon: UserIcon },
  planner: { label: "规划 Planner", icon: BrainIcon },
  // 【二开·P-INTENT·U3】起 —— 审核会话角色（会话列表独立分组）
  review: { label: "审核 Review", icon: ShieldCheckIcon },
  // 【二开·P-INTENT·U3】止
  worker: { label: "工程师", icon: RadioIcon },
  system: { label: "系统审计", icon: HistoryIcon },
} as const;

// 会话角色 → 工程师头像。Worker 用 intent id 作为 seed：同一个 Worker 无论出现在
// 左栏、团队流还是交接卡里，都是同一张脸；不同 Worker 是不同工程师。
function engineerRoleOf(s: Session): EngineerRole {
  if (s.role === "mainagent") return "main";
  if (s.role === "planner") return "planner";
  if (s.role === "review") return "review";
  if (s.role === "system") return "system";
  return "worker";
}

function engineerSeedOf(s: Session): string {
  if (s.role === "worker" && s.intent_id) return `worker-${s.intent_id}`;
  // 与团队流、Agent 清单共用同一份 seed，保证"主控/规划/审核/系统"在各页面
  // 是同一张脸（否则同一个 Agent 在左栏和会话里会像两个人）。
  const key = s.role === "mainagent" ? "main" : s.role;
  return `agent-${key}`;
}

// Worker 状态点在头像右下角：既保留"谁在跑"，又不挡住人像。
function statusDotClass(status: SessionStatus): string {
  switch (status) {
    case "running":
      return "bg-blue-500";
    case "paused":
      return "bg-amber-500";
    case "pending":
      return "bg-slate-400";
    case "done":
      return "bg-emerald-500";
    case "stopped":
      return "bg-amber-500";
    case "blocked":
      return "bg-red-500";
    case "exhausted":
      return "bg-violet-500";
    case "deleted":
      return "bg-muted-foreground";
  }
}

// The main-agent session is the interactive entry point of this tab and has no
// dedicated backend "sessions" endpoint — it is a fixed UI affordance whose
// transcript is the main-agent activity stream (worker="mainagent") for the task.
// A main-agent session is one resettable conversation segment. Segment 0 is the
// original session; "新建会话" creates further segments (seq 1,2,…) so the agent
// starts on a clean transcript while the task's graph/assets/goal stay shared. Each
// segment is a switchable UI session; only the current (highest) one is writable.
const mainSessionId = (seg: number) => `s-main-${seg}`;
const mainSessionKey = (seg: number) => `main:${seg}`;
const mainSessionTitle = (seg: number) => `主 Agent · 会话 #${seg + 1}`;
const MAIN_ID = mainSessionId(0);
const MAIN_SESSION: Session = {
  id: MAIN_ID,
  role: "mainagent",
  title: mainSessionTitle(0),
  status: "running",
  live: true,
  last_activity: "",
  seg: 0,
};

// 团队交接：不是真实会话，而是把全任务活动流（session=team）折叠成一条
// 按时间排序的团队流——谁的发言、哪次工作交接、派发了哪些探索方向。
// 作为列表首项常驻，打开会话 tab 默认落在这里。
const TEAM_ID = "s-team";
const TEAM_SESSION: Session = {
  id: TEAM_ID,
  role: "team",
  title: "团队交接 · 全员协作",
  status: "running",
  live: false,
  last_activity: "",
};

// The planner session is, like the main-agent session, a fixed UI affordance with
// no dedicated backend "sessions" endpoint — its transcript is every activity step
// the planner emits (worker === "planner", which also carries the Goal Agent's
// round-0 decomposition; the planner carries no intent_id since it generates intents).
const PLANNER_ID = "s-planner";
const PLANNER_SESSION: Session = {
  id: PLANNER_ID,
  role: "planner",
  title: "规划 Planner · 态势研判",
  status: "running",
  live: true,
  last_activity: "",
};

// LLM provider switches are task-level audit events rather than agent output. The
// history endpoint has no "system" filter, so this fixed session is populated by
// scanning the generic incremental activity endpoint and then tailed by task SSE.
const SYSTEM_ID = "s-system";
const SYSTEM_SESSION: Session = {
  id: SYSTEM_ID,
  role: "system",
  title: "系统事件 · LLM 故障转移",
  status: "done",
  live: false,
  last_activity: "",
};

// ═══ ARTEX 二开 · [P-INTENT·U3 审核会话常量] ═══
// 功能介绍：REVIEW_SESSION——审核会话常驻会话列表（与 PLANNER_SESSION 同款虚拟会话模式；live 由活动流近 30s 判定）
// 二开日期：2026-10-21
const REVIEW_ID = "s-review";
const REVIEW_SESSION: Session = {
  id: REVIEW_ID,
  role: "review",
  title: "审核 Review · 意图把关",
  status: "running",
  live: false,
  last_activity: "",
};

// keyForSession maps a UI Session → its stable store key (main:<seg> | plan | intent:<id>).
function keyForSession(s: Session): string {
  if (s.role === "team") return "team";
  if (s.role === "mainagent") return `main:${s.seg ?? 0}`;
  if (s.role === "planner") return "plan";
  if (s.role === "review") return "review"; // 【二开·P-INTENT·U3】审核会话独立 key
  if (s.role === "system") return "system";
  return `intent:${s.intent_id}`;
}

// Map an exploration intent (TaskNode) state → a session status the UI renders.
function intentStatus(state: string): SessionStatus {
  switch (state) {
    case "done":
      return "done";
    case "blocked":
      return "blocked";
    case "exhausted":
      return "exhausted";
    case "stopped":
      return "stopped";
    case "paused":
      return "paused";
    case "open": // 待领取，区别于执行中
      return "pending";
    case "deleted": // 用户假删除
      return "deleted";
    default: // running
      return "running";
  }
}

// Derive worker sessions from running/open intents — there is no backend
// sessions endpoint, so intents (≈ worker units) are the closest real source.
function intentToSession(n: TaskNode): Session {
  const label = (n.payload ?? "").trim();
  const state = intentStatus(n.state);
  return {
    id: n.id,
    role: "worker",
    title: label || `Intent ${n.id}`,
    status: state,
    live: !n.inherited && state === "running",
    last_activity: n.ts,
    intent_id: n.id,
    source_task_id: n.source_task_id,
    inherited: n.inherited,
  };
}

function SessionItem({
  s,
  active,
  displayTitle,
  hasPending,
  unread,
  pendingReview,
  onClick,
  onCancel,
  controlling,
  deleted,
}: {
  s: Session;
  active: boolean;
  displayTitle: string;
  hasPending?: boolean;
  unread?: number;
  pendingReview?: number; // 待审意图计数（审核 tab 蓝点）
  onClick: () => void;
  onCancel?: () => void;
  controlling?: boolean;
  deleted?: boolean;
}) {
  // 人像表达"谁"，右下角状态点表达"在跑/完成/出错"：不占标题宽度，
  // 也让同一 Worker 在团队流、左栏、交接卡里保持同一张脸。
  const dot = deleted
    ? "bg-muted-foreground"
    : s.role === "worker"
      ? statusDotClass(s.status)
      : s.live
        ? "bg-blue-500"
        : "";
  const avatar = (
    <span className="relative shrink-0">
      <EngineerAvatar seed={engineerSeedOf(s)} role={engineerRoleOf(s)} size={20} title={displayTitle} />
      {dot && (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card",
            dot,
            (s.role === "worker" && s.status === "running") || s.live ? "animate-pulse" : "",
          )}
        />
      )}
    </span>
  );

  const cancellable =
    s.role === "worker" &&
    !s.inherited &&
    !deleted &&
    // pending = 待领(open)意图;连同运行中/已暂停都允许删除。
    (s.status === "running" || s.status === "paused" || s.status === "pending");
  return (
    <div
      className={cn(
        "group/session flex w-full items-center rounded-md transition-colors",
        active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 text-left text-sm"
      >
        {avatar}
        {s.intent_id && (
          <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            #{s.intent_id}
          </span>
        )}
        {s.inherited && s.source_task_id && (
          <Badge variant="outline" className="shrink-0">
            来源 #{s.source_task_id}
          </Badge>
        )}
        <span
          className={cn("min-w-0 flex-1 truncate text-sm font-medium", deleted && "text-muted-foreground line-through")}
        >
          {displayTitle}
        </span>
        {deleted && (
          <Badge variant="outline" className="shrink-0 border-destructive/40 text-destructive">
            已删除
          </Badge>
        )}
        {hasPending && <ShieldAlertIcon className="size-3.5 shrink-0 text-amber-500" />}
        {pendingReview ? (
          <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-blue-500/15 px-1 text-[10px] font-medium tabular-nums text-blue-600 dark:text-blue-400">
            {pendingReview > 99 ? "99+" : pendingReview}
          </span>
        ) : null}
        {!active && unread ? (
          <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-blue-500/15 px-1 text-[10px] font-medium tabular-nums text-blue-600 dark:text-blue-400">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
        {s.live && (
          <span className="inline-flex items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-400">
            <span className="size-1 animate-pulse rounded-full bg-blue-500" />
            工作中
          </span>
        )}
      </button>
      {cancellable && (
        <div className="flex shrink-0 items-center gap-0.5 pr-1 opacity-100 sm:opacity-0 sm:transition-opacity sm:group-hover/session:opacity-100 sm:group-focus-within/session:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onCancel}
            disabled={controlling}
            title="删除该意图（需填写原因，可选假删除/真删除）"
            aria-label="删除该意图（需填写原因，可选假删除/真删除）"
            className="text-destructive hover:text-destructive"
          >
            <Trash2Icon />
          </Button>
        </div>
      )}
    </div>
  );
}

function truncateWorkerAssetLabel(value: string, maxChars = 30): string {
  const chars = Array.from(value.trim());
  if (chars.length <= maxChars) return chars.join("");
  return `${chars.slice(0, Math.max(0, maxChars - 1)).join("")}…`;
}

function WorkerAssetBadge({ assets }: { assets: IntentAsset[] }) {
  const displayAssets = assets.filter(
    (asset) => asset.type === "root_domain" || asset.type === "subdomain" || asset.type === "ip",
  );
  if (displayAssets.length === 0) return null;

  const first = displayAssets[0];
  const firstRawLabel = first.label.trim() || `#${first.asset_id}`;
  const firstLabel = truncateWorkerAssetLabel(firstRawLabel);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="max-w-60 shrink-0 font-normal" title={firstRawLabel}>
          <span className="truncate">当前资产：{firstLabel}</span>
          {displayAssets.length > 1 && <span className="shrink-0 tabular-nums">+{displayAssets.length - 1}</span>}
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="right" align="start" className="max-w-sm">
        <div className="flex flex-col gap-2">
          {displayAssets.map((asset) => (
            <div key={`${asset.intent_id}-${asset.asset_id}`} className="min-w-0">
              <div className="break-all font-mono text-xs">{asset.label.trim() || `#${asset.asset_id}`}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {taskAssetTypeLabel(asset.type)} · {taskAssetSourceLabel(asset.source)}
                {asset.inherited ? ` · 来源任务 #${asset.source_task_id}` : ""}
              </div>
              <div className="mt-0.5 [overflow-wrap:anywhere] text-xs">{asset.source_summary}</div>
            </div>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

export function SessionsTab({ taskId, requestedSession = "" }: { taskId: string; requestedSession?: string }) {
  const approvalFocus = useApprovalFocus({ taskId });
  // 【二开·P-REVIEW·D2c】任务级审核总开关（m03934）：review_enabled=false 的任务不挂审核 tab
  const [reviewEnabled, setReviewEnabled] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .task(taskId)
        .then((t) => {
          if (alive) setReviewEnabled(t.review_enabled === true);
        })
        .catch(() => {});
    load();
    // 审核面板可以中途开启审核（空态里的「开启意图审核」按钮）。开启后这里必须
    // 重新取一次状态，否则待审计数轮询不会启动，审核 tab 旁永远没有蓝色徽标。
    const onChanged = () => {
      void load();
    };
    window.addEventListener(REVIEW_ENABLED_CHANGED_EVENT, onChanged);
    return () => {
      alive = false;
      window.removeEventListener(REVIEW_ENABLED_CHANGED_EVENT, onChanged);
    };
  }, [taskId]);
  // 【二开·P-REVIEW·待审蓝点】待审意图计数轮询：>0 时审核 tab 旁弹蓝色计数徽标。
  // 仅在开启审核的任务上轮询（未开启的 review 端点 409，无意义）。
  const [reviewPendingCount, setReviewPendingCount] = React.useState(0);
  React.useEffect(() => {
    if (!reviewEnabled) {
      setReviewPendingCount(0);
      return;
    }
    let alive = true;
    const load = () =>
      api
        .reviewProposed(taskId)
        .then((l) => {
          if (alive) setReviewPendingCount(Array.isArray(l) ? l.length : 0);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [taskId, reviewEnabled]);
  // 默认落在「团队交接」：打开会话 tab 先看主线（谁派单、谁交接了什么），
  // 需要逐条执行记录时再从左侧切到具体 Agent 会话。
  const [selectedSessionId, setActiveId] = React.useState(TEAM_ID);
  const [linkedSession, setLinkedSession] = React.useState<Session>();
  const hasRequestedSession = React.useRef(false);
  hasRequestedSession.current = /^(intent:[1-9]\d*|main:\d+|plan|team)$/.test(requestedSession);
  React.useEffect(() => {
    let session: Session | undefined;
    if (/^intent:[1-9]\d*$/.test(requestedSession)) {
      const id = requestedSession.slice(7);
      session = {
        id,
        intent_id: id,
        role: "worker",
        title: `工程师 #${id}`,
        status: "done",
        live: false,
        last_activity: "",
      };
    } else if (/^main:\d+$/.test(requestedSession)) {
      const seg = Number(requestedSession.slice(5));
      session = { ...MAIN_SESSION, id: mainSessionId(seg), seg, title: mainSessionTitle(seg) };
    } else if (requestedSession === "plan") session = PLANNER_SESSION;
    else if (requestedSession === "team") session = TEAM_SESSION;
    setLinkedSession(session);
    if (session) setActiveId(session.id);
  }, [requestedSession]);
  const focusSession = React.useMemo<Session | undefined>(() => {
    const source = approvalFocus.state?.source;
    if (!source) return undefined;
    if (source.session.startsWith("main:")) {
      const seg = Number(source.session.slice(5));
      return { ...MAIN_SESSION, id: mainSessionId(seg), seg, title: mainSessionTitle(seg), live: false };
    }
    if (source.session === "plan") return { ...PLANNER_SESSION, live: false };
    if (source.session.startsWith("intent:")) {
      const id = source.session.slice(7);
      return {
        id,
        role: "worker",
        intent_id: id,
        title: `工程师 #${id}`,
        status: "done",
        live: false,
        last_activity: source.items[0]?.ts ?? "",
      };
    }
    return undefined;
  }, [approvalFocus.state?.source]);
  // Keep a located archived/older session selectable after leaving focus mode.
  const [locatedSession, setLocatedSession] = React.useState<{ taskId: string; session: Session }>();
  React.useEffect(() => {
    if (focusSession) setLocatedSession({ taskId, session: focusSession });
  }, [taskId, focusSession]);
  const retainedSession = locatedSession?.taskId === taskId ? locatedSession.session : undefined;
  const activeId = focusSession?.id ?? selectedSessionId;
  // Main-agent conversation segments (newest-first); currentSeg is the writable one.
  const [mainSegs, setMainSegs] = React.useState<{ seq: number; created_at: string }[]>([{ seq: 0, created_at: "" }]);
  const [currentSeg, setCurrentSeg] = React.useState(0);
  const [creatingMain, setCreatingMain] = React.useState(false);
  const [confirmNewMain, setConfirmNewMain] = React.useState(false);
  // 手机端（<lg）会话列表默认折叠：屏幕高度本就紧张，列表若固定占掉 10~15rem，
  // 下方的会话记录会被挤到只剩标题与输入框。折叠后记录区拿到几乎全部高度，
  // 点标题栏可展开选会话，选完自动收起。桌面端不受影响（lg 起始终展开）。
  const [listOpen, setListOpen] = React.useState(false);
  // Per-session lazily-loaded caches, keyed by session_key (main | plan | intent:<id>).
  const [store, setStore] = React.useState<SessionStore>({});
  // Worker sessions derived from exploration intents (paged past the old 300 cap).
  const [intents, setIntents] = React.useState<TaskNode[]>([]);
  const [intentAssets, setIntentAssets] = React.useState<IntentAsset[]>([]);
  const [olderIntents, setOlderIntents] = React.useState<TaskNode[]>([]);
  const [firstIntentsHasMore, setFirstIntentsHasMore] = React.useState(false);
  const [olderIntentsHasMore, setOlderIntentsHasMore] = React.useState(false);
  const [hasLoadedOlderIntentsPage, setHasLoadedOlderIntentsPage] = React.useState(false);
  const [loadingOlderIntents, setLoadingOlderIntents] = React.useState(false);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [stopping, setStopping] = React.useState(false);
  const [mainChatRunning, setMainChatRunning] = React.useState<boolean | null>(null);
  const [controllingIntent, setControllingIntent] = React.useState<string | null>(null);
  const [cancelIntent, setCancelIntent] = React.useState<Session | null>(null);
  const [cancelReason, setCancelReason] = React.useState("");
  // 删除模式:soft=假删除(默认,置 deleted + 记原因,保留数据)| hard=真删除(级联移除独占子孙)。
  const [deleteMode, setDeleteMode] = React.useState<"soft" | "hard">("soft");
  const [workerMessage, setWorkerMessage] = React.useState("");
  const [workerMessageRequestId, setWorkerMessageRequestId] = React.useState("");
  const [workerMessageSending, setWorkerMessageSending] = React.useState(false);
  // 方式1 文件上传:选好的附件(已落到任务工作目录 uploads/),随下条消息一起发。
  const [attachments, setAttachments] = React.useState<ChatAttachment[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  async function pickFiles(files: FileList | File[] | null) {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;
    setUploading(true);
    try {
      const r = await api.chatUpload("task", taskId, list);
      setAttachments((prev) => [...prev, ...r.attachments]);
    } catch (e) {
      toast.error(`上传失败：${(e as Error).message}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  // Start a fresh main-agent session: only the segment counter advances — the task's
  // graph/assets/goal are untouched, so the agent continues over the same task with a
  // clean context. The old segment stays as read-only history you can switch back to.
  async function createMainSession() {
    if (creatingMain) return;
    setCreatingMain(true);
    try {
      const r = await api.newMainSession(taskId);
      setMainSegs((prev) => [{ seq: r.seq, created_at: r.created_at }, ...prev.filter((m) => m.seq !== r.seq)]);
      setCurrentSeg(r.current ?? r.seq);
      // Seed an empty, loaded state so the new (empty) session renders immediately.
      setStore((prev) => ({ ...prev, [mainSessionKey(r.seq)]: { ...emptyState(), loaded: true } }));
      setActiveId(mainSessionId(r.seq));
      setListOpen(false);
      setInput("");
    } catch (e) {
      toast.error(`新建会话失败：${(e as Error).message}`);
    } finally {
      setCreatingMain(false);
      setConfirmNewMain(false);
    }
  }

  const patchIntentState = React.useCallback((intentId: string, state?: string) => {
    const patch = (rows: TaskNode[]) =>
      state
        ? rows.map((row) => (row.id === intentId ? { ...row, state } : row))
        : rows.filter((row) => row.id !== intentId);
    setIntents(patch);
    setOlderIntents(patch);
  }, []);

  const controlWorker = React.useCallback(
    async (session: Session, action: "pause" | "resume" | "cancel", reason?: string, mode?: "soft" | "hard") => {
      if (!session.intent_id || session.inherited || controllingIntent) return;
      if (action === "cancel" && !reason?.trim()) {
        toast.error("请填写删除原因");
        return;
      }
      setControllingIntent(session.intent_id);
      try {
        const res = await api.controlIntent(taskId, session.intent_id, action, reason, mode);
        if (action === "pause") {
          patchIntentState(session.intent_id, "paused");
          toast.success(`工程师 #${session.intent_id} 已暂停`);
        } else if (action === "resume") {
          patchIntentState(session.intent_id, "open");
          toast.success(`工程师 #${session.intent_id} 已恢复，等待重新领取`);
        } else if (mode === "hard") {
          // 真删除:意图及独占下游已物理移除,从列表剔除该行。
          patchIntentState(session.intent_id);
          const d = res.deleted;
          const extra = d ? `（含 ${d.intents} 意图 / ${d.facts} 事实 / ${d.findings} 漏洞）` : "";
          toast.success(`工程师 #${session.intent_id} 及其独占下游已彻底删除${extra}`);
          setCancelReason("");
        } else {
          // 假删除:意图置 deleted、记录删除原因,保留节点与产出。
          patchIntentState(session.intent_id, "deleted");
          toast.success(`工程师 #${session.intent_id} 已删除（原因已记录，规划者将据此重新规划）`);
          setCancelReason("");
        }
      } catch (error) {
        toast.error(`工程师操作失败：${(error as Error).message}`);
      } finally {
        setControllingIntent(null);
        setCancelIntent(null);
      }
    },
    [controllingIntent, patchIntentState, taskId],
  );

  // SSE connection state — surfaced so a dropped realtime link is visible, never
  // silently shown as "no messages".
  const [sseLive, setSseLive] = React.useState(false);
  // Whole-task token total (all agents), polled from the backend aggregate.
  const [taskTokens, setTaskTokens] = React.useState<TokenTotal | null>(null);
  const [sessionTokens, setSessionTokens] = React.useState<Record<string, SessionTokenUsage>>({});
  const [llmResolutions, setLLMResolutions] = React.useState<TaskLLMResolutions | null>(null);
  // Pending intercept requests for this task — used to show warning icons on sessions.
  const [pendingIntercepts, setPendingIntercepts] = React.useState<InterceptApprovalRow[]>([]);
  const [pendingInterceptsHasMore, setPendingInterceptsHasMore] = React.useState(false);

  // Refs backing SSE/loading without re-render churn.
  const snapshotRef = React.useRef(0); // task-level snapshot cursor → SSE since=
  const esRef = React.useRef<EventSource | null>(null);
  const activeKeyRef = React.useRef(mainSessionKey(0)); // current session key (for SSE dispatch/unread)
  const atBottomRef = React.useRef(true); // transcript pinned to bottom?
  const llmToastSeqRef = React.useRef<Set<number>>(new Set());
  const chatStatusRequestRef = React.useRef(0);
  const firstIntentsRef = React.useRef<TaskNode[]>([]);
  // Per-key request token: a stale response for a key is ignored (guards fast
  // latest/older interleaving). Writes are ALWAYS keyed, so a late response can only
  // touch its own session cache — never the currently-viewed one (see §7.5).
  const reqTokenRef = React.useRef<Record<string, number>>({});
  // Keys with a latest-page load in flight — dedups the double trigger where the
  // first-load effect and the active-session effect both want "main" on mount (the
  // former also opens the SSE, so it must not be pre-empted).
  const loadingKeysRef = React.useRef<Set<string>>(new Set());

  // ── store helpers ──────────────────────────────────────────────────────────────
  const patchStore = React.useCallback((key: string, fn: (s: SessionState) => SessionState) => {
    setStore((prev) => ({ ...prev, [key]: fn(prev[key] ?? emptyState()) }));
  }, []);

  // Load a session's LATEST page (before=0) on first open. Keyed + request-token
  // guarded so a switch away can't corrupt the view.
  const loadSession = React.useCallback(
    (key: string) => {
      if (MOCK) return; // MOCK preloads everything up front
      if (loadingKeysRef.current.has(key)) return; // already in flight (e.g. main on mount)
      loadingKeysRef.current.add(key);
      const token = (reqTokenRef.current[key] ?? 0) + 1;
      reqTokenRef.current[key] = token;
      patchStore(key, (s) => ({ ...s, loading: true, error: undefined }));

      if (key === "system") {
        void (async () => {
          let since = 0;
          let systemItems: Activity[] = [];
          for (;;) {
            const page = await api.activity(taskId, { since, limit: SYSTEM_SCAN_PAGE });
            if (reqTokenRef.current[key] !== token) return;
            systemItems = mergeBySeq(
              systemItems,
              page.items.filter(
                (item) => item.worker === "system" || item.kind === "llm_switch" || item.kind === "llm_failover",
              ),
            );
            if (page.items.length < SYSTEM_SCAN_PAGE || page.cursor <= since) break;
            since = page.cursor;
          }
          patchStore(key, (s) => {
            const items = mergeBySeq(systemItems, s.items);
            return {
              ...s,
              items,
              loaded: true,
              loading: false,
              hasMore: false,
              earliestSeq: items.length ? items[0].seq : 0,
              unread: 0,
              lastTs: items.length ? items[items.length - 1].ts : s.lastTs,
              error: undefined,
            };
          });
        })()
          .catch((error) => {
            if (reqTokenRef.current[key] !== token) return;
            patchStore(key, (s) => ({
              ...s,
              loading: false,
              error: (error as Error).message || "加载失败",
            }));
          })
          .finally(() => loadingKeysRef.current.delete(key));
        return;
      }

      api
        .activityHistory(taskId, key, 0, PAGE)
        .then((r) => {
          if (reqTokenRef.current[key] !== token) return; // superseded
          if (r.snapshotCursor > snapshotRef.current) snapshotRef.current = r.snapshotCursor;
          patchStore(key, (s) => {
            const items = mergeBySeq(r.items, s.items); // keep any live frames arrived meanwhile
            return {
              ...s,
              items,
              loaded: true,
              loading: false,
              hasMore: r.hasMore,
              earliestSeq: items.length ? items[0].seq : 0,
              unread: 0,
              error: undefined,
            };
          });
        })
        .catch((e) => {
          if (reqTokenRef.current[key] !== token) return;
          patchStore(key, (s) => ({ ...s, loading: false, error: (e as Error).message || "加载失败" }));
        })
        .finally(() => loadingKeysRef.current.delete(key));
    },
    [taskId, patchStore],
  );

  // Load one older page (scroll-up) for a session, preserving scroll position.
  const loadEarlier = React.useCallback(
    (key: string, viewport: () => HTMLElement | null) => {
      const st = store[key];
      if (!st || st.loadingMore || !st.hasMore || !st.earliestSeq) return;
      const vp = viewport();
      const prevH = vp?.scrollHeight ?? 0;
      const prevTop = vp?.scrollTop ?? 0;
      patchStore(key, (s) => ({ ...s, loadingMore: true }));
      api
        .activityHistory(taskId, key, st.earliestSeq, PAGE)
        .then((r) => {
          patchStore(key, (s) => {
            const items = mergeBySeq(r.items, s.items);
            return {
              ...s,
              items,
              loadingMore: false,
              hasMore: r.hasMore,
              earliestSeq: items.length ? items[0].seq : s.earliestSeq,
            };
          });
          requestAnimationFrame(() => {
            const v = viewport();
            if (v) v.scrollTop = prevTop + (v.scrollHeight - prevH);
          });
        })
        .catch(() => {
          patchStore(key, (s) => ({ ...s, loadingMore: false }));
        });
    },
    [taskId, store, patchStore],
  );

  // ── task token total (whole task, all agents) ───────────────────────────────────
  React.useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .tokenStats(taskId)
        .then((r) => {
          if (!alive) return;
          setTaskTokens(r.total);
          setSessionTokens(Object.fromEntries(r.sessions.map((item) => [item.session, item])));
        })
        .catch(() => {
          // Polling is best-effort; the next interval retries automatically.
        });
    void load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [taskId]);

  React.useEffect(() => {
    let alive = true;
    setMainChatRunning(null);
    const load = () => {
      const request = ++chatStatusRequestRef.current;
      return api
        .chatStatus(taskId)
        .then(({ running }) => {
          if (alive && chatStatusRequestRef.current === request) setMainChatRunning(running);
        })
        .catch(() => {
          // Keep the last authoritative value. Before the first success, recent
          // activity remains a conservative fallback.
        });
    };
    void load();
    const timer = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [taskId]);

  React.useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .taskLLMResolution(taskId)
        .then((value) => {
          if (alive) setLLMResolutions(value);
        })
        .catch(() => {
          // Polling is best-effort; the next interval retries automatically.
        });
    void load();
    const timer = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [taskId]);

  React.useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .interceptTaskPage(taskId, 1, 100, { status: "pending" })
        .then((page) => {
          if (alive) {
            setPendingIntercepts(page.items);
            setPendingInterceptsHasMore(page.total > page.items.length);
          }
        })
        .catch(() => {
          // Polling is best-effort; the next interval retries automatically.
        });
    void load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [taskId]);

  // Re-render on a timer so "streaming" liveness recomputes as activity goes stale.
  const [, setTick] = React.useState(0);
  React.useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1500);
    return () => clearInterval(id);
  }, []);

  // ── first load + single task SSE ────────────────────────────────────────────────
  // On task open: load Main's latest page, take the task-level snapshot cursor from
  // it, THEN open ONE task SSE at since=snapshot_cursor. History covers id≤cursor and
  // the SSE covers id>cursor with no gap. The SSE tails ALL agents; frames are routed
  // by session_key. EventSource auto-reconnects and (via our `id:` lines → Last-Event-
  // ID) resumes from the DB, so a dropped realtime link self-heals; seq-merge dedups.
  React.useEffect(() => {
    setStore({});
    setIntents([]);
    setIntentAssets([]);
    setOlderIntents([]);
    setFirstIntentsHasMore(false);
    setOlderIntentsHasMore(false);
    setHasLoadedOlderIntentsPage(false);
    setTaskTokens(null);
    setSessionTokens({});
    setLLMResolutions(null);
    setSseLive(false);
    if (!hasRequestedSession.current) setActiveId(TEAM_ID); // preserve an explicit session deep link
    setMainSegs([{ seq: 0, created_at: "" }]);
    setCurrentSeg(0);
    snapshotRef.current = 0;
    llmToastSeqRef.current = new Set();
    reqTokenRef.current = {};
    // Reserve the initial main key so the active-session effect (which fires for main on
    // mount) won't double-load it and pre-empt the SSE opened here.
    loadingKeysRef.current = new Set([mainSessionKey(0)]);
    let alive = true;

    // MOCK demo: no SSE backend — pull one activity snapshot and bucket by session.
    if (MOCK) {
      api
        .activity(taskId)
        .then((r) => {
          if (!alive) return;
          const buckets: SessionStore = {};
          for (const a of r.items) {
            const k = sessionKeyOf(a);
            if (!buckets[k]) buckets[k] = emptyState();
            buckets[k].items.push(a);
            // 团队流与单会话共用同一份快照：MOCK 下也把每条活动并进 team。
            if (!buckets.team) buckets.team = emptyState();
            buckets.team.items.push(a);
          }
          for (const k of Object.keys(buckets)) {
            const st = buckets[k];
            st.items.sort((p, q) => p.seq - q.seq);
            st.loaded = true;
            st.hasMore = false;
            st.earliestSeq = st.items.length ? st.items[0].seq : 0;
            st.lastTs = st.items.length ? st.items[st.items.length - 1].ts : "";
          }
          buckets[mainSessionKey(0)] ??= { ...emptyState(), loaded: true };
          buckets.system ??= { ...emptyState(), loaded: true };
          buckets.team ??= { ...emptyState(), loaded: true };
          setStore(buckets);
        })
        .catch(() =>
          setStore({
            [mainSessionKey(0)]: { ...emptyState(), loaded: true },
            system: { ...emptyState(), loaded: true },
            team: { ...emptyState(), loaded: true },
          }),
        );
      return () => {
        alive = false;
      };
    }

    const token = (reqTokenRef.current.mainboot ?? 0) + 1;
    reqTokenRef.current.mainboot = token;
    let bootKey = mainSessionKey(0);
    // Resolve the main-agent segments first, then load the CURRENT segment's history and
    // open the SSE from its snapshot cursor. The SSE tails all segments and routes each
    // frame by session_key (main:<seg>), so switching segments needs no new stream.
    api
      .mainSessions(taskId)
      .then((ms) => {
        if (!alive || reqTokenRef.current.mainboot !== token) throw new Error("superseded");
        const segs = ms.sessions.length ? ms.sessions : [{ seq: 0, created_at: "" }];
        setMainSegs(segs);
        setCurrentSeg(ms.current);
        bootKey = mainSessionKey(ms.current);
        if (bootKey !== mainSessionKey(0)) loadingKeysRef.current.delete(mainSessionKey(0));
        loadingKeysRef.current.add(bootKey);
        // 默认进团队交接；只有 URL 明确指定了 main:/plan/intent: 才跳到对应会话。
        if (!hasRequestedSession.current) setActiveId(TEAM_ID);
        patchStore(bootKey, (s) => ({ ...s, loading: true }));
        return api.activityHistory(taskId, bootKey, 0, PAGE);
      })
      .then((r) => {
        if (!alive || reqTokenRef.current.mainboot !== token) return;
        snapshotRef.current = r.snapshotCursor;
        patchStore(bootKey, (s) => {
          const items = mergeBySeq(r.items, s.items);
          return {
            ...s,
            items,
            loaded: true,
            loading: false,
            hasMore: r.hasMore,
            earliestSeq: items.length ? items[0].seq : 0,
            unread: 0,
          };
        });
        // Open the single task SSE from the snapshot cursor.
        const es = openSSE(
          `/api/exploration/activity/stream?task=${encodeURIComponent(taskId)}&since=${snapshotRef.current}`,
        );
        esRef.current = es;
        es.onopen = () => setSseLive(true);
        es.onerror = () => setSseLive(false); // EventSource auto-reconnects; DB compensates the gap
        es.onmessage = (e) => {
          let a: Activity;
          try {
            a = JSON.parse(e.data) as Activity;
          } catch {
            return; // ignore malformed frame
          }
          if ((a.kind === "llm_switch" || a.kind === "llm_failover") && !llmToastSeqRef.current.has(a.seq)) {
            llmToastSeqRef.current.add(a.seq);
            const transition = a.metadata?.llm_transition;
            if (transition?.mode === "exhausted" || a.is_error) {
              toast.error(a.summary, { id: `task-${taskId}-llm-${a.seq}` });
            } else if (transition?.mode === "automatic") {
              toast.success(a.summary, { id: `task-${taskId}-llm-${a.seq}` });
            } else {
              toast.info(a.summary, { id: `task-${taskId}-llm-${a.seq}` });
            }
            void api
              .taskLLMResolution(taskId)
              .then((value) => {
                if (alive) setLLMResolutions(value);
              })
              .catch(() => {
                // The periodic resolver poll will retry if this event-triggered refresh fails.
              });
          }
          const k = sessionKeyOf(a);
          setStore((prev) => {
            // 团队流：除了写入命中会话，还要把同一条帧并进 team。
            // usage 只对单会话的 token 计数有意义，团队流用任务总计，故跳过。
            const withTeam = (next: SessionStore): SessionStore => {
              if (k === "team") return next;
              const curT = next.team ?? emptyState();
              const activeT = activeKeyRef.current === "team";
              if (a.kind === "usage") {
                return { ...next, team: { ...curT, lastTs: a.ts, unread: activeT ? 0 : curT.unread + 1 } };
              }
              if (!curT.loaded && !curT.loading && !activeT) {
                return { ...next, team: { ...curT, lastTs: a.ts, unread: curT.unread + 1 } };
              }
              let itemsT = mergeBySeq(curT.items, [a]);
              let hasMoreT = curT.hasMore;
              let earliestT = curT.earliestSeq;
              // 只读当前 team 页时才裁；用户向上翻历史时不裁，避免打断阅读。
              if ((!activeT || atBottomRef.current) && itemsT.length > MAX_KEEP) {
                itemsT = itemsT.slice(itemsT.length - MAX_KEEP);
                hasMoreT = true;
                earliestT = itemsT[0].seq;
              }
              return {
                ...next,
                team: {
                  ...curT,
                  items: itemsT,
                  lastTs: a.ts,
                  unread: activeT ? 0 : curT.unread + 1,
                  hasMore: hasMoreT,
                  earliestSeq: earliestT,
                },
              };
            };
            const cur = prev[k] ?? emptyState();
            const activeK = activeKeyRef.current;
            // Merge into sessions that are loaded, actively loading, or the current
            // view (so returning is instant + a frame that lands mid-load isn't lost).
            // A cold, inactive session also keeps a tiny accounting tail so the
            // sidebar can add the latest unfinished usage without loading history.
            if (!cur.loaded && !cur.loading && k !== activeK) {
              const accountingItems =
                a.kind === "usage" || a.kind === "result" ? mergeBySeq(cur.items, [a]).slice(-4) : cur.items;
              return withTeam({
                ...prev,
                [k]: { ...cur, items: accountingItems, lastTs: a.ts, unread: cur.unread + 1 },
              });
            }
            let items = mergeBySeq(cur.items, [a]);
            // Memory bound: trim oldest when over cap (older re-fetched on scroll-up),
            // but never while the user is reading this session's history (scrolled up).
            let hasMore = cur.hasMore;
            let earliestSeq = cur.earliestSeq;
            const trimmable = k !== activeK || atBottomRef.current;
            if (trimmable && items.length > MAX_KEEP) {
              items = items.slice(items.length - MAX_KEEP);
              hasMore = true;
              earliestSeq = items[0].seq;
            }
            const unread = k === activeK ? 0 : cur.unread + 1;
            return withTeam({ ...prev, [k]: { ...cur, items, lastTs: a.ts, unread, hasMore, earliestSeq } });
          });
        };
      })
      .catch((err) => {
        if (!alive || reqTokenRef.current.mainboot !== token) return;
        if ((err as Error).message === "superseded") return;
        patchStore(bootKey, (s) => ({ ...s, loading: false, error: (err as Error).message || "加载失败" }));
      })
      .finally(() => loadingKeysRef.current.delete(bootKey));

    return () => {
      alive = false;
      esRef.current?.close();
      esRef.current = null;
    };
  }, [taskId, patchStore]);

  React.useEffect(() => {
    let active = true;
    const load = () =>
      api
        .taskIntentAssets(taskId)
        .then((assets) => {
          if (active) setIntentAssets(assets);
        })
        .catch(() => {
          // The next poll retries; Worker controls and transcripts remain available.
        });
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [taskId]);

  // ── worker (intent) session list — paged, poll first page lightly ───────────────
  React.useEffect(() => {
    let active = true;
    firstIntentsRef.current = [];
    setIntents([]);
    setOlderIntents([]);
    setFirstIntentsHasMore(false);
    setOlderIntentsHasMore(false);
    const load = () =>
      api
        .intentsPage(taskId, 0, 300)
        .then((r) => {
          if (!active) return;
          const freshIds = new Set(r.items.map((item) => item.id));
          const oldestFreshId = r.items.reduce((minimum, item) => Math.min(minimum, Number(item.id)), Infinity);
          const displaced = r.hasMore
            ? firstIntentsRef.current.filter((item) => !freshIds.has(item.id) && Number(item.id) < oldestFreshId)
            : [];
          if (displaced.length > 0) {
            setOlderIntents((previous) => {
              const byId = new Map(previous.map((item) => [item.id, item]));
              for (const item of displaced) byId.set(item.id, item);
              return [...byId.values()];
            });
          }
          firstIntentsRef.current = r.items;
          setIntents(r.items);
          setFirstIntentsHasMore(r.hasMore);
        })
        .catch(() => {
          // Polling is best-effort; the next interval retries automatically.
        });
    void load();
    const t = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [taskId]);

  const loadOlderIntents = React.useCallback(() => {
    if (loadingOlderIntents) return;
    const all = [...intents, ...olderIntents];
    const minId = all.reduce((m, n) => Math.min(m, Number(n.id)), Infinity);
    if (!Number.isFinite(minId)) return;
    setLoadingOlderIntents(true);
    api
      .intentsPage(taskId, minId, 300)
      .then((r) => {
        setOlderIntents((prev) => {
          const seen = new Set([...intents, ...prev].map((n) => n.id));
          return [...prev, ...r.items.filter((n) => !seen.has(n.id))];
        });
        setOlderIntentsHasMore(r.hasMore);
        setHasLoadedOlderIntentsPage(true);
      })
      .catch(() => {
        // A later manual retry can fetch this page again.
      })
      .finally(() => setLoadingOlderIntents(false));
  }, [taskId, intents, olderIntents, loadingOlderIntents]);

  // Combined, de-duplicated worker list (newest first page + older loaded pages).
  const allIntents = React.useMemo(() => {
    const byId = new Map<string, TaskNode>();
    for (const n of olderIntents) byId.set(n.id, n);
    for (const n of intents) byId.set(n.id, n); // fresh poll wins over older snapshot
    return [...byId.values()].sort((a, b) => Number(b.id) - Number(a.id));
  }, [intents, olderIntents]);
  const intentAssetsByID = React.useMemo(() => {
    const grouped = new Map<string, IntentAsset[]>();
    for (const asset of intentAssets) {
      const key = String(asset.intent_id);
      const current = grouped.get(key);
      if (current) current.push(asset);
      else grouped.set(key, [asset]);
    }
    return grouped;
  }, [intentAssets]);

  const workerSessions = React.useMemo(() => allIntents.map(intentToSession), [allIntents]);

  // 工程师列表的「口径」与分组折叠状态。
  // 口径持久化到 localStorage（旧的布尔键 alkaid_sessions_only_working 做一次迁移），
  // 折叠状态只记在本次会话内 —— 它更像临时浏览状态，不是偏好。
  const WORKER_MODE_KEY = "alkaid_sessions_worker_mode";
  const LEGACY_ONLY_WORKING_KEY = "alkaid_sessions_only_working";
  const [workerMode, setWorkerMode] = React.useState<WorkerMode>(() => {
    if (typeof window === "undefined") return "all";
    try {
      const saved = window.localStorage.getItem(WORKER_MODE_KEY);
      if (saved === "all" || saved === "working" || saved === "recent") return saved;
      if (window.localStorage.getItem(LEGACY_ONLY_WORKING_KEY) === "1") return "working";
    } catch {
      /* 隐私模式读不到就用默认 */
    }
    return "all";
  });
  React.useEffect(() => {
    try {
      window.localStorage.setItem(WORKER_MODE_KEY, workerMode);
    } catch {
      /* 写不进去不影响本次会话内的行为 */
    }
  }, [workerMode]);
  const [openWorkerGroups, setOpenWorkerGroups] = React.useState<Record<string, boolean>>({});
  // 口径过滤：working=严格 running；recent=running 或 5 分钟内有活动。
  const workerMatches = React.useCallback(
    (s: Session) => {
      if (workerMode === "all") return true;
      if (s.status === "running" || s.live) return true;
      if (workerMode === "recent") {
        const t = Date.parse(s.last_activity || "");
        return Number.isFinite(t) && Date.now() - t <= RECENT_ACTIVE_MS;
      }
      return false;
    },
    [workerMode],
  );
  const intentsHasMore = hasLoadedOlderIntentsPage ? olderIntentsHasMore : firstIntentsHasMore;

  // For each worker session (intent), derive the display title from the intent
  // payload summary. Also store the full TaskNode for the hover-JSON tooltip.
  const sessionMeta = React.useMemo(() => {
    const map = new Map<string, { title: string; json: unknown; deleted: boolean; deleteReason: string }>();
    for (const node of allIntents) {
      let title = `Intent ${node.id}`;
      let parsedPayload: unknown = node.payload;
      // 假删除:意图 state='deleted',删除原因在独立字段 delete_reason 上。
      const deleted = node.state === "deleted";
      const deleteReason = node.delete_reason ?? "";
      if (node.payload) {
        try {
          const p = JSON.parse(node.payload);
          parsedPayload = p;
          if (p?.summary) title = String(p.summary);
        } catch {
          title = node.payload.trim() || title;
        }
      }
      const json = { ...node, payload: parsedPayload };
      map.set(node.id, { title, json, deleted, deleteReason });
    }
    return map;
  }, [allIntents]);

  // 团队流里的「派发探索方向」与「工作交接」要引用意图标题/状态：由任务图谱提供。
  // inherited 意图属于来源任务，不进入本任务的时间线。
  const teamIntents = React.useMemo<TeamIntentInfo[]>(
    () =>
      allIntents
        .filter((n) => !n.inherited)
        .map((n) => ({
          id: n.id,
          title: sessionMeta.get(n.id)?.title ?? `Intent ${n.id}`,
          state: n.state,
          ts: n.ts,
        })),
    [allIntents, sessionMeta],
  );

  // @ 团队成员候选：主 Agent / 规划 / 审核 + 最近的工程师。
  // 只取最近 30 个工程师：下拉是"点名"用的，不是任务全量列表；更早的可以在左栏点开。
  const mentionMembers = React.useMemo<MentionMember[]>(() => {
    const list: MentionMember[] = [
      { id: "main", seed: "agent-main", role: "main", label: "主 Agent", description: "人机接口 · 接收补充要求并调度" },
      { id: "planner", seed: "agent-planner", role: "planner", label: "规划 Planner", description: "态势研判 · 派发探索方向" },
      { id: "review", seed: "agent-review", role: "review", label: "审核 Review", description: "意图把关 · 质量复核" },
    ];
    for (const node of allIntents.filter((n) => !n.inherited && n.state !== "deleted").slice(0, 30)) {
      list.push({
        id: `worker-${node.id}`,
        seed: `worker-${node.id}`,
        role: "worker",
        label: `工程师 #${node.id}`,
        description: sessionMeta.get(node.id)?.title ?? "执行中的探索意图",
      });
    }
    return list;
  }, [allIntents, sessionMeta]);

  // Returns true if any pending intercept belongs to this session.
  // Worker agent_name format: "work#N · #intentID". Main/planner match by role key.
  const hasPendingForSession = React.useCallback(
    (s: Session): boolean => {
      if (s.inherited) return false;
      if (!pendingIntercepts.length) return false;
      if (s.role === "mainagent") return pendingIntercepts.some((r) => r.agent_name === "mainagent");
      if (s.role === "planner") return pendingIntercepts.some((r) => r.agent_name === "planner");
      if (s.role === "review") return pendingIntercepts.some((r) => r.agent_name === "review");
      // Worker: extract intent ID from "work#N · #<intentID>"
      return pendingIntercepts.some((r) => {
        const m = r.agent_name.match(/·\s*#(\d+)$/);
        return m ? m[1] === s.intent_id : false;
      });
    },
    [pendingIntercepts],
  );

  // Liveness from each session's last-seen activity time (kept fresh by the 1.5s tick).
  const recentLive = React.useCallback(
    (key: string) => {
      const ts = store[key]?.lastTs;
      if (!ts) return false;
      const t = Date.parse(ts);
      return t > 0 && Date.now() - t < STREAM_WINDOW_MS;
    },
    [store],
  );
  const currentMainKey = mainSessionKey(currentSeg);
  const plannerLive = recentLive("plan");
  const reviewLive = recentLive("review"); // 【二开·P-INTENT·U3】审核会话活跃判定（近 30s 内有 review 活动即亮灯）
  const teamLive = recentLive("team"); // 团队流：任一 Agent 近 30s 有活动即亮灯
  const teamSession = React.useMemo<Session>(() => ({ ...TEAM_SESSION, live: teamLive }), [teamLive]);
  // 左栏团队条目上的概览：交接次数取 Worker 的 result 行，执行条数取 tool_use 行。
  const teamFeedItems = store.team?.items ?? [];
  const teamStats = React.useMemo(() => {
    let handoffs = 0;
    let tools = 0;
    for (const a of teamFeedItems) {
      if (a.kind === "result" && a.intent_id) handoffs += 1;
      else if (a.kind === "tool_use") tools += 1;
    }
    return { handoffs, tools, dispatch: allIntents.filter((n) => !n.inherited).length };
  }, [teamFeedItems, allIntents]);

  // 团队流里的「查看」：把 session key 映射回左栏会话 id，切过去看完整执行记录。
  const openTeamSession = React.useCallback(
    (key: string) => {
      approvalFocus.close();
      if (key === "plan") {
        setActiveId(PLANNER_ID);
      } else if (key === "review") {
        setActiveId(REVIEW_ID);
      } else if (key.startsWith("main:")) {
        setActiveId(mainSessionId(Number(key.slice(5)) || 0));
      } else if (key.startsWith("intent:")) {
        setActiveId(key.slice(7));
      } else {
        setActiveId(TEAM_ID);
      }
      setListOpen(false);
    },
    [approvalFocus],
  );
  const fetchActivityDetail = React.useCallback(
    (seq: number) => api.activityDetail(seq, taskId).then((r) => r.detail ?? ""),
    [taskId],
  );

  // Which main segment is streaming RIGHT NOW. A main turn is serialized per task, so at
  // most one segment is live. Gate on the real running flag (sending / mainChatRunning)
  // rather than "recent activity", and drop it the moment the turn's terminal record
  // (kind='result', or an error) lands — otherwise the badge lingers for STREAM_WINDOW_MS
  // after the agent already finished. null = nothing running.
  const liveMainSeg = React.useMemo<number | null>(() => {
    if (!(sending || mainChatRunning)) return null;
    // the streaming segment is the one with the freshest activity (incl. the just-sent turn)
    let seg = currentSeg;
    let bestTs = -1;
    for (const m of mainSegs) {
      const raw = store[mainSessionKey(m.seq)]?.lastTs;
      const ts = raw ? Date.parse(raw) : -1;
      if (ts > bestTs) {
        bestTs = ts;
        seg = m.seq;
      }
    }
    const items = store[mainSessionKey(seg)]?.items ?? [];
    const last = items[items.length - 1];
    if (last && (last.kind === "result" || (last.kind === "text" && last.is_error))) return null;
    return seg;
  }, [sending, mainChatRunning, mainSegs, store, currentSeg]);

  // Every main-agent segment is an independent, interactive session (like the top-level
  // chat conversations) — you can talk in any of them, newest-first.
  const mainSessions = React.useMemo<Session[]>(
    () =>
      mainSegs.map((m) => ({
        id: mainSessionId(m.seq),
        role: "mainagent",
        title: mainSessionTitle(m.seq),
        status: "running",
        live: m.seq === liveMainSeg,
        last_activity: m.created_at,
        seg: m.seq,
      })),
    [mainSegs, liveMainSeg],
  );

  const sessions = React.useMemo(() => {
    // 【二开·P-INTENT·U3】REVIEW_SESSION 并入（紧随 PLANNER_SESSION）
    const items = [
      teamSession, // 团队交接：全任务聚合流，列表首项
      ...mainSessions,
      { ...PLANNER_SESSION, live: plannerLive },
      { ...REVIEW_SESSION, live: reviewLive },
      ...workerSessions,
      SYSTEM_SESSION,
    ]; // 【二开·P-REVIEW·常驻】审核 tab 常驻：未开启审核的任务面板内显示空态
    const located = focusSession ?? retainedSession ?? linkedSession;
    if (located && !items.some((s) => s.id === located.id)) items.push(located);
    return items;
  }, [
    teamSession,
    mainSessions,
    workerSessions,
    plannerLive,
    reviewLive,
    reviewEnabled,
    focusSession,
    retainedSession,
    linkedSession,
  ]); // 【二开·P-INTENT·U3】依赖加 reviewLive【二开·P-REVIEW·D2c】加 reviewEnabled

  const grouped = {
    mainagent: sessions.filter((s) => s.role === "mainagent"),
    planner: sessions.filter((s) => s.role === "planner"),
    review: sessions.filter((s) => s.role === "review"), // 【二开·P-INTENT·U3】审核组
    worker: sessions.filter((s) => s.role === "worker"),
    system: sessions.filter((s) => s.role === "system"),
  };

  const active = sessions.find((s) => s.id === activeId) ?? MAIN_SESSION;
  const side = useSideQuestions(
    active.role === "mainagent"
      ? `/api/tasks/${taskId}/chat`
      : active.role === "worker" && !active.inherited && active.intent_id
        ? `/api/tasks/${taskId}/intents/${active.intent_id}`
        : null,
  );
  const isMain = active.role === "mainagent";
  const isTeam = active.role === "team";
  const isPlanner = active.role === "planner";
  const isReview = active.role === "review"; // 【二开·P-INTENT·U3】审核会话布尔判定
  const isSystem = active.role === "system";
  const activeKey = keyForSession(active);
  const activeState = store[activeKey];
  // A main turn is serialized per task (chat lock), so "busy" is task-wide: while any
  // main segment is mid-turn the active composer is disabled. Clear it the moment the
  // active session's terminal record (kind='result', or an error) lands, so the input
  // re-enables immediately instead of waiting for the next chat-status poll.
  const activeItems = activeState?.items ?? [];
  const activeLast = activeItems[activeItems.length - 1];
  const activeSettled =
    !!activeLast && (activeLast.kind === "result" || (activeLast.kind === "text" && activeLast.is_error));
  // 团队流的输入框同样发给主 Agent（任务协派），busy 只看主 Agent 是否在跑：
  // 团队流的"最后一条"可能是任意 Worker 的记录，不能拿它判断主 Agent 是否结束。
  const mainBusy = isTeam
    ? sending || (mainChatRunning ?? recentLive(currentMainKey))
    : isMain && (sending || (!activeSettled && (mainChatRunning ?? recentLive(activeKey))));
  // 拖入 / 粘贴入口：与回形针按钮共用 pickFiles，规则统一（多文件、截图、拖拽防抖）。
  const { dragging: composerDragging, intakeProps: composerIntake } = useFileIntake({
    onFiles: (files) => void pickFiles(files),
    disabled: uploading || mainBusy,
  });


  // 折叠态（手机端）标题栏要替代整张列表：显示当前会话名 + 其它会话的未读合计，
  // 否则收起后既不知道自己在看哪个会话，也看不到别处有新消息。
  const activeDisplayTitle = (active.role === "worker" ? sessionMeta.get(active.id)?.title : "") || active.title;
  const hiddenUnread = React.useMemo(
    () => Object.entries(store).reduce((sum, [key, s]) => (key === activeKey ? sum : sum + s.unread), 0),
    [store, activeKey],
  );

  // Keep the SSE dispatcher's notion of the active session current, and lazily load
  // + clear unread whenever the active session changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cache updates must not reactivate the current session.
  React.useEffect(() => {
    activeKeyRef.current = activeKey;
    const st = store[activeKey];
    if (!st || (!st.loaded && !st.loading)) {
      loadSession(activeKey);
    } else if (st.unread) {
      patchStore(activeKey, (s) => ({ ...s, unread: 0 }));
    }
  }, [activeKey]);

  const focusKey = approvalFocus.state?.source?.session;
  const loadFocusPage = React.useCallback(
    (before: number) => api.activityHistory(taskId, focusKey ?? "main", before, PAGE),
    [taskId, focusKey],
  );
  const mergeFocusPage = React.useCallback(
    (page: { items: Activity[]; hasMore: boolean }) => {
      if (!focusKey) return;
      patchStore(focusKey, (s) => {
        const items = mergeBySeq(page.items, s.items);
        return { ...s, items, hasMore: page.hasMore, earliestSeq: items[0]?.seq ?? s.earliestSeq };
      });
    },
    [focusKey, patchStore],
  );
  const focusHistory = useApprovalHistory(
    approvalFocus.state?.source,
    !!focusKey && !!store[focusKey]?.loaded,
    focusKey ? (store[focusKey]?.items ?? []) : [],
    loadFocusPage,
    mergeFocusPage,
  );
  React.useEffect(() => {
    if (approvalFocus.state) atBottomRef.current = false;
  }, [approvalFocus.state]);

  // Main agent is the human↔orchestrator CONSOLE: only the conversation (user msgs +
  // the main agent's own replies/steps). Planner session shows planner steps; a
  // worker session shows only its intent's activity, led by the intent objective.
  const activity = React.useMemo(() => {
    const items = activeState?.items ?? [];
    // The main-agent console renders purely from server data: the human turn is
    // persisted+broadcast by the backend BEFORE it returns, so it arrives over the
    // same SSE stream (worker="mainagent") as every agent step — no client-side
    // optimistic echo, hence no fabricated seq that could collide with real DB ids.
    if (isMain) return items;
    // 团队交接：直接渲染全任务活动流，由 TeamHandoffFeed 负责折叠。
    if (isTeam) return items;
    if (isPlanner || isSystem) return items;
    // Worker session: the intent leads the transcript as a right-aligned "user"-style
    // message (the task handed to this worker), followed by its execution steps.
    const intentTitle = sessionMeta.get(active.id)?.title ?? active.title;
    const intentMsg: Activity = {
      seq: -1, // sorts/leads before any real step (real seq ≥ 0)
      worker: items[0]?.worker ?? active.id, // reuse the lane so no worker chips appear
      ts: active.last_activity || "",
      kind: "intent", // LLM-generated objective — rendered as a distinct (non-human) bubble
      summary: intentTitle,
      source_task_id: active.source_task_id,
      inherited: active.inherited,
    };
    return [intentMsg, ...items];
  }, [
    isMain,
    isTeam,
    isPlanner,
    isSystem,
    activeState,
    active.id,
    active.title,
    active.last_activity,
    active.source_task_id,
    active.inherited,
    sessionMeta,
  ]);

  // seq of this session's most-recent TodoWrite call — for the Todo popover.
  const latestTodoSeq = React.useMemo(() => {
    for (let i = activity.length - 1; i >= 0; i--) {
      const a = activity[i];
      if (a.kind === "tool_use" && a.tool === "TodoWrite") return a.seq;
    }
    return null;
  }, [activity]);

  // Persisted result totals come from the backend's full activity history. Only
  // the latest unfinished usage frame is added client-side, so partial history
  // pages cannot undercount completed runs or double-count the active one.
  const tokenForSession = React.useCallback(
    (key: string): TokenTotal => {
      const saved = sessionTokens[key];
      const total: TokenTotal = {
        input_tokens: saved?.input_tokens ?? 0,
        output_tokens: saved?.output_tokens ?? 0,
        cache_read_tokens: saved?.cache_read_tokens ?? 0,
        cache_write_tokens: saved?.cache_write_tokens ?? 0,
      };
      const items = store[key]?.items ?? [];
      for (let index = items.length - 1; index >= 0; index--) {
        const item = items[index];
        if (item.kind === "result") break;
        if (item.kind !== "usage") continue;
        total.input_tokens += item.input_tokens ?? 0;
        total.output_tokens += item.output_tokens ?? 0;
        total.cache_read_tokens += item.cache_read_tokens ?? 0;
        total.cache_write_tokens += item.cache_write_tokens ?? 0;
        break;
      }
      return total;
    },
    [sessionTokens, store],
  );

  const activeTokens = tokenForSession(activeKey);
  const tokenTotal = {
    i: activeTokens.input_tokens,
    o: activeTokens.output_tokens,
    cr: activeTokens.cache_read_tokens,
    any:
      activeTokens.input_tokens +
        activeTokens.output_tokens +
        activeTokens.cache_read_tokens +
        activeTokens.cache_write_tokens >
      0,
  };
  // 团队流跨所有 Agent：per-session 的 token 聚合没有意义，直接用任务总计。
  const headerTokens =
    isTeam && taskTokens
      ? {
          i: taskTokens.input_tokens,
          o: taskTokens.output_tokens,
          cr: taskTokens.cache_read_tokens,
          any:
            taskTokens.input_tokens +
              taskTokens.output_tokens +
              taskTokens.cache_read_tokens +
              taskTokens.cache_write_tokens >
            0,
        }
      : tokenTotal;
  const headerTokenSrc = isTeam && taskTokens ? taskTokens : activeTokens;

  // Run duration = span from this session's first step to its last (for a live
  // session, "now" so it ticks up — the 1.5s setTick above re-renders it).
  const runDuration = React.useMemo(() => {
    let min = Infinity,
      max = 0;
    for (const a of activity) {
      const t = Date.parse(a.ts);
      if (!Number.isFinite(t)) continue;
      if (t < min) min = t;
      if (t > max) max = t;
    }
    if (!Number.isFinite(min) || max === 0) return null;
    const end = active.live ? Date.now() : max;
    return Math.max(0, end - min);
  }, [activity, active.live]);

  // ---- transcript auto-scroll (open → bottom; stick to bottom unless scrolled up) ----
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  // 团队流：用户向上翻看历史时来了新记录，提示「有新进展 · 回到最新」。
  const [pendingNew, setPendingNew] = React.useState(false);
  const teamSeenRef = React.useRef(0);
  const viewport = React.useCallback(
    () => (contentRef.current?.closest('[data-slot="scroll-area-viewport"]') as HTMLElement | null) ?? null,
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeId intentionally rebinds the scroll listener.
  React.useEffect(() => {
    const vp = viewport();
    if (!vp) return;
    const onScroll = () => {
      if (approvalFocus.state && !focusHistory.ready) return;
      atBottomRef.current = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 60;
      if (atBottomRef.current) setPendingNew(false);
      if (vp.scrollTop <= 80) loadEarlier(activeKeyRef.current, viewport); // near top → older page
    };
    vp.addEventListener("scroll", onScroll, { passive: true });
    return () => vp.removeEventListener("scroll", onScroll);
  }, [viewport, activeId, loadEarlier, approvalFocus.state, focusHistory.ready]);
  // open/switch a session → jump to the latest (bottom)
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeId intentionally scrolls a newly selected session.
  React.useLayoutEffect(() => {
    const vp = viewport();
    if (vp && !approvalFocus.state) {
      vp.scrollTop = vp.scrollHeight;
      atBottomRef.current = true;
    }
  }, [activeId, viewport, approvalFocus.state]);
  // new activity → stick to bottom only if the user is already pinned there
  // biome-ignore lint/correctness/useExhaustiveDependencies: activity growth intentionally drives live-edge scrolling.
  React.useLayoutEffect(() => {
    if (approvalFocus.state || !atBottomRef.current) return;
    const vp = viewport();
    if (vp) vp.scrollTop = vp.scrollHeight;
  }, [activity, viewport, approvalFocus.state]);
  // 团队流的新记录：如果用户已经向上翻（不在底部），不强行拉回，只提示。
  const teamItemCount = store.team?.items.length ?? 0;
  React.useEffect(() => {
    if (!isTeam) {
      setPendingNew(false);
      teamSeenRef.current = teamItemCount;
      return;
    }
    if (teamItemCount > teamSeenRef.current && !atBottomRef.current) setPendingNew(true);
    teamSeenRef.current = teamItemCount;
  }, [isTeam, teamItemCount]);
  function scrollToLatest() {
    const vp = viewport();
    if (vp) vp.scrollTo({ top: vp.scrollHeight, behavior: "smooth" });
    atBottomRef.current = true;
    setPendingNew(false);
  }
  // Lazy detail loads (AnswerBlock / ToolBlock / Markdown) grow the content AFTER the
  // activity array settles, WITHOUT changing its reference — so the layout effects
  // above never re-fire and a freshly opened session would leave its last message
  // scrolled partly off-screen (the final answer expands from a one-line summary to
  // full markdown below the fold). A ResizeObserver re-pins to the bottom on any
  // height change while the user is still at the bottom, so opening the main agent
  // lands on the last message fully shown. contentRef's div is always mounted, so the
  // observer catches the transcript mounting + each detail expanding.
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeId intentionally rebinds the observer to the new session's content.
  React.useEffect(() => {
    const el = contentRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (approvalFocus.state || !atBottomRef.current) return;
      const vp = viewport();
      if (vp) vp.scrollTop = vp.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeId, viewport, approvalFocus.state]);

  function stop() {
    if (stopping) return;
    setStopping(true);
    void api.stopChat(taskId).finally(() => setStopping(false));
  }

  function send() {
    const text = input.trim();
    const atts = attachments;
    if (side.handleCommand(text, () => setInput(""))) return;
    if ((!text && atts.length === 0) || sending || mainBusy) return;
    // No optimistic echo: the backend persists+broadcasts the human turn before it
    // returns, so it streams back over SSE (worker="mainagent") with its real DB
    // seq — the transcript renders it from server data like every other step. Clear
    // the composer eagerly for responsiveness; restore it if the send fails.
    setInput("");
    setAttachments([]);
    setSending(true);
    chatStatusRequestRef.current++;
    api
      .chat(text, taskId, atts.length > 0 ? atts : undefined, isTeam ? currentSeg : (active.seg ?? 0))
      .then(({ mode }) => {
        chatStatusRequestRef.current++;
        setMainChatRunning(mode === "llm");
      })
      .catch((e) => {
        setInput(text); // restore so the user doesn't lose their text / attachments
        setAttachments(atts);
        toast.error(`发送失败：${(e as Error).message || "请稍后重试"}`);
      })
      .finally(() => setSending(false));
  }

  function sendWorkerChat() {
    const intentId = active.intent_id;
    const message = workerMessage.trim();
    if (side.handleCommand(message, () => setWorkerMessage(""))) return;
    if (!intentId || active.inherited || active.status !== "paused" || workerMessageSending || !message) return;
    if (workerMessageCharCount(message) > MAX_WORKER_MESSAGE_CHARS) {
      toast.error(`消息不能超过 ${MAX_WORKER_MESSAGE_CHARS} 个字符`);
      return;
    }
    const requestId = workerMessageRequestId || newWorkerMessageRequestID();
    if (!workerMessageRequestId) setWorkerMessageRequestId(requestId);
    setWorkerMessageSending(true);
    api
      .sendWorkerMessage(taskId, intentId, message, requestId)
      .then((result) => {
        // The server records the user turn and streams the run over SSE, so there is
        // no optimistic insert: the message and the continuation arrive live.
        patchIntentState(intentId, result.state);
        setWorkerMessage("");
        setWorkerMessageRequestId("");
        toast.success(`消息已发送给工程师 #${intentId}，已立即继续执行`);
      })
      .catch((error) => {
        toast.error(`发送失败：${(error as Error).message || "请稍后重试"}`);
      })
      .finally(() => setWorkerMessageSending(false));
  }

  const mainLoaded = !!store[currentMainKey]?.loaded;
  // 发送键位由系统设置决定（localStorage），默认 Enter 发送。
  const sendMode = useChatSendMode();
  // What the transcript pane should show for the active session.
  const showLoader = !activeState || (activeState.loading && !activeState.loaded);
  const resolutionForSession = (session: Session): TaskLLMResolution | undefined => {
    if (!llmResolutions || session.inherited || session.role === "system" || session.role === "team") return undefined;
    if (session.role === "mainagent") return llmResolutions.mainagent;
    if (session.role === "planner") return llmResolutions.planner;
    return llmResolutions.worker;
  };
  const activeResolution = resolutionForSession(active);
  const activeAssets =
    active.role === "worker" && active.intent_id ? intentAssetsByID.get(active.intent_id) : undefined;

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex min-h-0 flex-1 flex-col">
      {/* 高度预留：页面头部（标题行 + 目标 + Tabs ≈ 7.5rem）+ 内容内边距。手机端 p-4、
        桌面端 lg:p-6，且桌面还要留出滚动余量，所以两档分别预留 10rem / 13rem —— 手机端
        沿用 13rem 会白白吃掉 3rem 的记录高度。 */}
      <div
        className={cn(
          // 高度改为自适应父容器：以前用 calc(100svh-13rem) 硬编码预留头部高度，
          // 头部新增「意图」行后预留就不准了，composer 被裁到底部看不见。
          // 父级是 flex 列布局，这里 flex-1 + min-h-0 让它吃满剩余空间。
          "grid min-h-0 flex-1 grid-cols-1 gap-0 overflow-hidden rounded-lg border bg-card",
          listOpen ? "grid-rows-[minmax(0,40svh)_minmax(0,1fr)]" : "grid-rows-[auto_minmax(0,1fr)]",
          "lg:grid-cols-[18rem_1fr] lg:grid-rows-[minmax(0,1fr)]",
        )}
      >
        {/* Left: session list */}
        {/* 左栏：作为整块卡片的一个区段，不再自带圆角边框（否则与右栏各画一圈，
            形成"卡片套卡片"的双层边框）。与右栏之间用一条分隔线。 */}
        <div className="flex min-h-0 flex-col overflow-hidden border-b lg:border-b-0 lg:border-r">
          <div className="border-b px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setListOpen((open) => !open)}
                aria-expanded={listOpen}
                aria-controls="session-list-panel"
                className="flex min-w-0 flex-1 items-center gap-1 text-left text-xs font-medium text-muted-foreground lg:pointer-events-none"
              >
                <ChevronDownIcon
                  className={cn("size-3.5 shrink-0 transition-transform lg:hidden", !listOpen && "-rotate-90")}
                />
                <span className="shrink-0">会话列表</span>
                {pendingInterceptsHasMore && (
                  <span
                    className="shrink-0 text-amber-700 dark:text-amber-400"
                    title="待确认请求超过 100 条，会话提醒仅基于第一页；请先处理已显示的请求"
                  >
                    待确认 100+
                  </span>
                )}
                {!listOpen && (
                  <>
                    <span className="min-w-0 truncate text-foreground lg:hidden" title={activeDisplayTitle}>
                      · {activeDisplayTitle}
                    </span>
                    {hiddenUnread > 0 && (
                      <span className="inline-flex min-w-4 shrink-0 items-center justify-center rounded-full bg-blue-500/15 px-1 text-[10px] font-medium tabular-nums text-blue-600 lg:hidden dark:text-blue-400">
                        {hiddenUnread > 99 ? "99+" : hiddenUnread}
                      </span>
                    )}
                  </>
                )}
              </button>
              {!MOCK && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 text-[10px]",
                    sseLive ? "text-emerald-500" : "text-amber-500",
                  )}
                  title={sseLive ? "实时连接正常" : "实时连接中断，正在自动重连（历史仍可见）"}
                >
                  {sseLive ? (
                    <>
                      <span className="size-1 animate-pulse rounded-full bg-emerald-500" />
                      实时
                    </>
                  ) : (
                    <>
                      <WifiOffIcon className="size-3" />
                      重连中
                    </>
                  )}
                </span>
              )}
            </div>
            {taskTokens && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    <span>任务总计</span>
                    <span>·</span>
                    <TokenMetrics
                      input={taskTokens.input_tokens}
                      cache={taskTokens.cache_read_tokens}
                      output={taskTokens.output_tokens}
                    />
                  </div>
                </TooltipTrigger>
                <TooltipContent>
                  输入 {taskTokens.input_tokens.toLocaleString()} · 输出 {taskTokens.output_tokens.toLocaleString()} ·
                  缓存读取 {taskTokens.cache_read_tokens.toLocaleString()} · 缓存写入{" "}
                  {taskTokens.cache_write_tokens.toLocaleString()}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          <ScrollArea
            id="session-list-panel"
            type="auto"
            className={cn(
              "min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!",
              !listOpen && "max-lg:hidden",
            )}
          >
            <div className="flex w-full flex-col gap-3 p-2">
              {/* 团队交接：全任务聚合流，列表置顶。它不是真实会话，而是把主 Agent /
                  Planner / 审核 / 全部 Worker 的记录按时间汇成一条团队流。 */}
              <button
                type="button"
                onClick={() => {
                  approvalFocus.close();
                  setActiveId(TEAM_ID);
                  setListOpen(false);
                }}
                aria-pressed={activeId === TEAM_ID}
                className={cn(
                  "flex w-full min-w-0 flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors",
                  activeId === TEAM_ID
                    ? "border-primary/60 bg-primary/10 ring-1 ring-primary/15"
                    : "border-border/70 hover:bg-accent/50",
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <UsersRoundIcon className="size-3.5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate font-medium text-sm">团队交接</span>
                  {teamSession.live && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-400">
                      <span className="size-1 animate-pulse rounded-full bg-blue-500" />
                      工作中
                    </span>
                  )}
                  {activeId !== TEAM_ID && (store.team?.unread ?? 0) > 0 && (
                    <span className="inline-flex min-w-4 shrink-0 items-center justify-center rounded-full bg-blue-500/15 px-1 text-[10px] font-medium tabular-nums text-blue-600 dark:text-blue-400">
                      {(store.team?.unread ?? 0) > 99 ? "99+" : store.team?.unread}
                    </span>
                  )}
                </span>
                <span className="flex min-w-0 items-center gap-1 pl-5 text-[10px] text-muted-foreground tabular-nums">
                  <span className="shrink-0">{teamStats.handoffs} 次交接</span>
                  <span className="shrink-0">·</span>
                  <span className="shrink-0">{teamStats.tools} 条执行</span>
                  <span className="ml-auto min-w-0 truncate">
                    {teamStats.dispatch > 0 ? `${teamStats.dispatch} 个方向` : "全员协作"}
                  </span>
                </span>
              </button>

              {(["mainagent", "planner", "review", "system", "worker"] as const).map((role) => {
                // 【二开·P-INTENT·U3】审核插在规划之后
                const all = grouped[role];
                if (!all.length) return null;
                // 只在工程师分组生效：主 Agent / 规划 / 审核 / 系统都是常驻单条，
                // 给它们加筛选既没意义也没得筛。
                const isWorkerGroup = role === "worker";
                const items = isWorkerGroup ? all.filter(workerMatches) : all;
                const hiddenCount = all.length - items.length;
                // 工程师按状态分组（带可折叠子头）；其它角色都是常驻单条，照旧平铺。
                const rows: { group?: { key: string; label: string; count: number; open: boolean }; s?: Session }[] = [];
                if (isWorkerGroup) {
                  for (const g of WORKER_GROUPS) {
                    const list = items.filter((s) => g.statuses.includes(s.status));
                    if (!list.length) continue;
                    const open = openWorkerGroups[g.key] ?? g.defaultOpen;
                    rows.push({ group: { key: g.key, label: g.label, count: list.length, open } });
                    if (open) for (const s of list) rows.push({ s });
                  }
                } else {
                  for (const s of items) rows.push({ s });
                }
                const Meta = roleMeta[role];
                return (
                  <div key={role} className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-muted-foreground">
                      <Meta.icon className="size-3.5" />
                      {Meta.label}
                      {role === "worker" && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              title="切换工程师列表的显示口径"
                              className={cn(
                                "ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors",
                                workerMode === "all"
                                  ? "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                                  : "bg-primary/10 text-primary ring-1 ring-primary/30",
                              )}
                            >
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  workerMode === "all" ? "bg-muted-foreground/40" : "bg-emerald-500",
                                )}
                              />
                              {WORKER_MODE_LABEL[workerMode]}
                              {workerMode !== "all" && hiddenCount > 0 && (
                                <span className="tabular-nums opacity-70">·{hiddenCount} 隐藏</span>
                              )}
                              <ChevronDownIcon className="size-3 opacity-60" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-52">
                            <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                              显示口径
                            </DropdownMenuLabel>
                            {WORKER_MODE_ITEMS.map((mode) => (
                              <DropdownMenuItem
                                key={mode}
                                onSelect={() => setWorkerMode(mode)}
                                className="flex items-center justify-between text-xs"
                              >
                                <span>{WORKER_MODE_LABEL[mode]}</span>
                                {workerMode === mode ? (
                                  <span className="text-[10px] text-primary">当前</span>
                                ) : null}
                              </DropdownMenuItem>
                            ))}
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="text-[10px] font-normal text-muted-foreground">
                              共 {all.length} 条工程师会话
                            </DropdownMenuLabel>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      {role === "mainagent" && (
                        <button
                          type="button"
                          onClick={() => setConfirmNewMain(true)}
                          disabled={creatingMain}
                          title="新建主 Agent 会话（清空上下文，任务状态保留）"
                          aria-label="新建主 Agent 会话"
                          className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
                        >
                          {creatingMain ? (
                            <Loader2Icon className="size-3.5 animate-spin" />
                          ) : (
                            <PlusIcon className="size-3.5" />
                          )}
                          新建
                        </button>
                      )}
                    </div>
                    {rows.map((row) => {
                      if (row.group) {
                        const g = row.group;
                        return (
                          <button
                            key={`group-${g.key}`}
                            type="button"
                            onClick={() => setOpenWorkerGroups((prev) => ({ ...prev, [g.key]: !g.open }))}
                            aria-expanded={g.open}
                            title={g.open ? `收起「${g.label}」` : `展开「${g.label}」`}
                            className="mt-0.5 flex w-full items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                          >
                            {g.open ? (
                              <ChevronDownIcon className="size-3 shrink-0" />
                            ) : (
                              <ChevronRightIcon className="size-3 shrink-0" />
                            )}
                            <span className="truncate">{g.label}</span>
                            <span className="ml-auto shrink-0 tabular-nums opacity-70">{g.count}</span>
                          </button>
                        );
                      }
                      const s = row.s;
                      if (!s) return null;
                      const meta = s.role === "worker" ? sessionMeta.get(s.id) : undefined;
                      return (
                        <SessionItem
                          key={s.id}
                          s={s}
                          active={s.id === activeId}
                          displayTitle={meta?.title ?? s.title}
                          hasPending={hasPendingForSession(s)}
                          pendingReview={s.role === "review" ? reviewPendingCount : undefined}
                          unread={store[keyForSession(s)]?.unread}
                          onClick={() => {
                            approvalFocus.close();
                            setActiveId(s.id);
                            setListOpen(false); // 手机端选完即收起，把高度还给会话记录
                            setWorkerMessage("");
                            setWorkerMessageRequestId("");
                          }}
                          controlling={controllingIntent === s.intent_id}
                          deleted={meta?.deleted}
                          onCancel={() => {
                            setCancelIntent(s);
                          }}
                        />
                      );
                    })}
                    {isWorkerGroup && items.length === 0 && (
                      <div className="px-2 py-1 text-xs text-muted-foreground">
                        {workerMode === "all"
                          ? "暂无工程师会话。"
                          : `当前没有${WORKER_MODE_LABEL[workerMode]}的工程师（共 ${all.length} 条已隐藏）`}
                      </div>
                    )}
                    {role === "worker" && intentsHasMore && workerMode === "all" && (
                      <button
                        type="button"
                        onClick={loadOlderIntents}
                        disabled={loadingOlderIntents}
                        className="mt-0.5 flex items-center justify-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent/50"
                      >
                        {loadingOlderIntents ? (
                          <Loader2Icon className="size-3.5 animate-spin" />
                        ) : (
                          <RotateCwIcon className="size-3.5" />
                        )}
                          加载更早的工程师
                      </button>
                    )}
                  </div>
                );
              })}
              {mainLoaded && !workerSessions.length && (
                  <div className="px-2 py-1 text-xs text-muted-foreground">暂无运行中的工程师会话。</div>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* Right: transcript */}
        <SideQuestionWorkspace
          side={side}
            label={
              active.role === "worker" ? `工程师 #${active.intent_id} · ${activeDisplayTitle}` : activeDisplayTitle
            }
          noSnapshotHint={
              isMain ? "有任务描述、Planner/工程师结果或发现记录后即可提问" : "对应 Worker 首次运行后即可提问"
          }
          emptyDescription={
            isMain
              ? "根据当前任务上下文回答，主任务继续运行；暂停或尚未运行主 Agent 也可以提问。"
                : "根据当前工程师的上下文回答，旁路问答不会执行工具。"
          }
            placeholder={isMain ? "询问当前任务上下文…" : "询问当前工程师上下文…"}
        >
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#f5f7fa] dark:bg-background">
            {/* 【二开·P-INTENT·U3】起 —— 审核会话内容区整体由 ReviewPanel 接管（消息流+确认卡+composer 全在面板内） */}
            {isReview ? (
              <ReviewPanel taskId={taskId} />
            ) : (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2 sm:px-4 sm:py-2.5">
                    {isTeam ? (
                      <UsersRoundIcon className="size-4 shrink-0 text-primary" />
                    ) : (
                      active.role !== "system" && (
                        <EngineerAvatar
                          seed={engineerSeedOf(active)}
                          role={engineerRoleOf(active)}
                          size={22}
                          title={activeDisplayTitle}
                        />
                      )
                    )}
                  {(() => {
                    const isWorker = active.role === "worker";
                    const meta = isWorker ? sessionMeta.get(active.id) : undefined;
                    // Worker: the intent moved into the transcript as a message, so the
                    // header shows a stable generic label (intent JSON stays on hover).
                      const title = isWorker ? "工程师执行会话" : isTeam ? "团队交接" : active.title;
                    const titleEl = <span className="min-w-0 truncate text-sm font-medium">{title}</span>;
                    return meta?.json ? (
                      <Tooltip>
                        <TooltipTrigger asChild>{titleEl}</TooltipTrigger>
                        <TooltipContent side="bottom" align="start" className="max-h-80 max-w-sm overflow-auto p-0">
                          <pre className="p-2 text-[10px] leading-relaxed">{JSON.stringify(meta.json, null, 2)}</pre>
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      titleEl
                    );
                  })()}
                  <SideQuestionButton side={side} />
                  {activeResolution && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Badge
                          variant="outline"
                          className="max-w-28 shrink-0 font-normal"
                          aria-label={
                              activeResolution.available
                                ? `当前配置：${resolutionLabel(activeResolution)}`
                                : "模型不可用"
                          }
                        >
                          <span className="truncate">
                            {activeResolution.available ? resolutionLabel(activeResolution) : "模型不可用"}
                          </span>
                        </Badge>
                      </TooltipTrigger>
                      <TooltipContent side="bottom" className="max-w-xs [overflow-wrap:anywhere]">
                        {activeResolution.available
                          ? [resolutionLabel(activeResolution), activeResolution.model].filter(Boolean).join(" / ")
                          : activeResolution.reason || "没有可用的 LLM 配置"}
                      </TooltipContent>
                    </Tooltip>
                  )}
                  {activeAssets && activeAssets.length > 0 && <WorkerAssetBadge assets={activeAssets} />}
                  {active.inherited && active.source_task_id && (
                    <Badge variant="outline">来源任务 #{active.source_task_id} · 只读历史</Badge>
                  )}
                  {active.live && (
                    <span className="inline-flex items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-400">
                      <span className="size-1 animate-pulse rounded-full bg-blue-500" />
                      工作中
                    </span>
                  )}
                  {activeState?.hasMore && !isTeam && (
                    <span className="text-[10px] text-muted-foreground" title="向上滚动加载更早历史">
                      ↑ 更早历史
                    </span>
                  )}
                  <div className="ml-auto flex min-w-0 max-w-full items-center justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground max-sm:w-full max-sm:flex-wrap">
                    {headerTokens.any && (
                      <Tooltip>
                        {/* 手机端用短标签（入/缓/出）：长标签会把这一行撑成两行，进一步压缩记录区。 */}
                        <TooltipTrigger asChild>
                          <span className="inline-flex min-w-0 items-center">
                            <TokenMetrics
                              input={headerTokens.i}
                              cache={headerTokens.cr}
                              output={headerTokens.o}
                              labels="short"
                              className="sm:hidden"
                            />
                            <TokenMetrics
                              input={headerTokens.i}
                              cache={headerTokens.cr}
                              output={headerTokens.o}
                              labels="long"
                              className="max-sm:hidden"
                            />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          输入 {headerTokenSrc.input_tokens.toLocaleString()} · 输出{" "}
                          {headerTokenSrc.output_tokens.toLocaleString()} · 缓存读取{" "}
                          {headerTokenSrc.cache_read_tokens.toLocaleString()} · 缓存写入{" "}
                          {headerTokenSrc.cache_write_tokens.toLocaleString()}
                        </TooltipContent>
                      </Tooltip>
                    )}
                    {runDuration != null && (
                      <span className="inline-flex items-center gap-1" title="运行时长（首步 → 末步）">
                        <ClockIcon className="size-3" />
                        {fmtDuration(runDuration / 1000)}
                      </span>
                    )}
                    {(isMain || isTeam) && <span>{isTeam ? "可协派" : "可交互"}</span>}
                  </div>
                </div>
                {(() => {
                  const dm = active.role === "worker" ? sessionMeta.get(active.id) : undefined;
                  if (!dm?.deleted) return null;
                  return (
                    <div className="flex items-start gap-2 border-b border-destructive/30 bg-destructive/5 px-4 py-2.5 text-xs">
                      <Trash2Icon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                      <div className="min-w-0">
                        <span className="font-medium text-destructive">此意图已被用户删除</span>
                        <span className="text-muted-foreground">
                          （已停止执行，规划者已收到通知；意图与产出保留，可在下方查看历史）
                        </span>
                        {dm.deleteReason && (
                          <p className="mt-1 break-words text-foreground">
                            <span className="text-muted-foreground">删除原因：</span>
                            {dm.deleteReason}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })()}
                <ApprovalExecutionFocus
                  focus={{
                    ...approvalFocus,
                    close: () => {
                      setActiveId(activeId);
                      approvalFocus.close();
                    },
                  }}
                  history={focusHistory}
                />
                {/* Force Radix's internal viewport wrapper (display:table, sizes to content)
            to block so wide/unbreakable steps (long commands, code, URLs) can't blow
            out the width and defeat the truncation below — the transcript wraps to
            the panel instead of overflowing horizontally. */}
                <ScrollArea
                  type="auto"
                  className="min-h-0 min-w-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!"
                >
                  <div className="min-w-0 max-w-full p-4" ref={contentRef}>
                    {activeState?.loadingMore && (
                      <div className="flex items-center justify-center gap-2 pb-2 text-xs text-muted-foreground">
                        <Loader2Icon className="size-3.5 animate-spin" />
                        加载更早历史…
                      </div>
                    )}
                    {showLoader ? (
                      <div className="flex items-center gap-2 pl-9 text-xs text-muted-foreground">
                        <Loader2Icon className="size-3.5 animate-spin" />
                        加载活动流…
                      </div>
                    ) : activeState?.error ? (
                      <div className="flex items-center gap-2 pl-9 text-xs text-red-500">
                        <CircleXIcon className="size-3.5" />
                        加载失败：{activeState.error}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          onClick={() => loadSession(activeKey)}
                        >
                          重试
                        </Button>
                      </div>
                    ) : isTeam ? (
                      <TeamHandoffFeed
                        items={activity}
                        intents={teamIntents}
                        loading={false}
                        hasMore={!!activeState?.hasMore}
                        loadingMore={!!activeState?.loadingMore}
                        onLoadEarlier={() => loadEarlier(activeKey, viewport)}
                        onOpenSession={openTeamSession}
                        intentTitleOf={(id) => sessionMeta.get(id)?.title ?? ""}
                        getDetail={fetchActivityDetail}
                      />
                    ) : activity.length ? (
                      <Transcript
                        activity={activity}
                        live={active.live}
                        taskId={taskId}
                        chat={isMain}
                        focusedSeq={focusHistory.ready ? approvalFocus.state?.source?.seq : undefined}
                      />
                    ) : (
                      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                          <p className="text-[17px] text-muted-foreground">{isMain ? "还没有对话" : "暂无活动记录"}</p>
                        {isMain && (
                          <p className="max-w-md text-xs text-muted-foreground/70">
                            在下方给主 Agent 发消息，引导探索方向或介入流程。
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </ScrollArea>
                {/* 团队流：向上翻看历史时来了新记录 → 提示回到最新（不强行拉回） */}
                {isTeam && pendingNew && (
                  <button
                    type="button"
                    onClick={scrollToLatest}
                    className="absolute bottom-24 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-[11px] font-medium shadow-md transition-colors hover:bg-accent"
                  >
                    <span className="size-1.5 animate-pulse rounded-full bg-blue-500" />
                    有新进展 · 回到最新
                    <ArrowDownIcon className="size-3" />
                  </button>
                )}
                {isMain || isTeam ? (
                  // 与对话页一致：composer 是浮起的圆角白卡（22px），发送键 40px 圆形。
                  <div className="px-4 pb-3" {...composerIntake}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => void pickFiles(e.target.files)}
                    />
                    {/* 三段式 composer（参考 CyberStrikeAI）：
                        上 = 上下文条（浅色底 + 上圆角，放 Agent/模型等选择器）
                        中 = 输入框（无边框，留白呼吸）
                        下 = 工具条（附件/旁路/发送右对齐） */}
                    <div
                      className={cn(
                        "relative mx-auto w-full max-w-3xl overflow-hidden rounded-[20px] border bg-card shadow-sm",
                        composerDragging ? "border-primary/60 ring-2 ring-primary/30" : "border-border/60",
                      )}
                    >
                    {composerDragging && (
                      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 bg-primary/10 backdrop-blur-[1px]">
                        <PaperclipIcon className="size-4 text-primary" />
                        <span className="text-xs font-medium text-primary">松开即可添加附件</span>
                      </div>
                    )}
                    <div className="flex items-center gap-1 border-b border-border/50 bg-[#f3f6ff] px-2.5 py-1.5 dark:border-border/40 dark:bg-white/[0.035]">
                      <span className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground">
                        <Bot className="size-3.5" />
                            {isTeam ? "任务协派" : isMain ? "主 Agent" : "工程师"}
                      </span>
                      <span className="h-4 w-px bg-border" />
                      <span className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground">
                        <RadioIcon className="size-3.5" />
                        {mainBusy ? "运行中" : isTeam ? "可协派" : "可交互"}
                      </span>
                    </div>
                    {/* 附件 chip 放在卡片内部（上下文条之下、输入框之上）：
                        以前它挂在卡片外面，图标会飘在输入框左上方、与卡片左边缘对不齐。 */}
                    {attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
                        {attachments.map((a) => (
                          <div
                            key={a.path}
                            className="flex items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-1 text-xs"
                            title={a.path}
                          >
                            <PaperclipIcon className="size-3 shrink-0 text-primary" />
                            <span className="max-w-[160px] truncate">{a.name}</span>
                            <span className="shrink-0 text-muted-foreground">{fmtBytes(a.size)}</span>
                            <button
                              type="button"
                              className="ml-0.5 shrink-0 text-muted-foreground hover:text-foreground"
                              onClick={() => setAttachments((p) => p.filter((x) => x.path !== a.path))}
                              title="移除"
                            >
                              <XIcon className="size-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <InputGroup
                      className={cn(
                        // 输入区不要自己画边框/焦点环：整张卡已经是容器，
                        // 里面再套一圈蓝框就成了"框套框"。焦点提示留给下方的
                        // 发送键与卡片本身的 hover，不抢视觉。
                        "min-h-11 border-0 !bg-transparent px-2 shadow-none has-disabled:opacity-100",
                        "dark:!bg-transparent",
                        "has-[[data-slot=input-group-control]:focus-visible]:border-0",
                        "has-[[data-slot=input-group-control]:focus-visible]:ring-0",
                      )}
                    >
                      <MentionTextarea
                        inputGroup
                        rows={1}
                        members={mentionMembers}
                        aria-label={isTeam ? "给团队补充要求" : "给主 Agent 发消息"}
                        placeholder={
                          isTeam
                            ? "补充要求，或 @ 团队成员…"
                            : mainBusy
                              ? "主 Agent 正在运行，可输入 /btw 提问…"
                              : "给主 Agent 发消息，@ 成员、漏洞、资产等…"
                        }
                        value={input}
                        disabled={sending}
                        onValueChange={setInput}
                        onKeyDown={(e) => {
                          if (!shouldSubmitOnKey(e, sendMode)) return;
                          e.preventDefault();
                          send();
                        }}
                        className="max-h-36 min-h-9 overflow-y-auto border-0 !bg-transparent shadow-none !outline-none focus-visible:border-0 focus-visible:!outline-none focus-visible:ring-0 dark:!bg-transparent"
                      />
                      <InputGroupAddon align="block-end">
                        <InputGroupButton
                          size="icon-xs"
                          variant="ghost"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={mainBusy || uploading}
                          title="上传文件"
                          aria-label="上传文件"
                        >
                          {uploading ? <Loader2Icon className="animate-spin" /> : <PaperclipIcon />}
                        </InputGroupButton>
                        {mainBusy && isBtwCommand(input) && (
                          <InputGroupButton size="icon-xs" onClick={send} aria-label="发送旁路问题">
                            <ArrowUpIcon />
                          </InputGroupButton>
                        )}
                        {mainBusy ? (
                          <InputGroupButton
                            className="ml-auto size-9 rounded-full"
                            size="icon-sm"
                            variant="destructive"
                            onClick={stop}
                            disabled={stopping}
                            title="停止当前执行"
                            aria-label="停止当前执行"
                          >
                            {stopping ? <Loader2Icon className="animate-spin" /> : <SquareIcon />}
                          </InputGroupButton>
                        ) : (
                          <InputGroupButton
                            className="ml-auto size-9 rounded-full"
                            size="icon-sm"
                            variant="default"
                            onClick={send}
                            disabled={(!input.trim() && attachments.length === 0) || sending}
                            title="发送消息"
                            aria-label="发送消息"
                          >
                            {sending ? <Loader2Icon className="animate-spin" /> : <ArrowUpIcon />}
                          </InputGroupButton>
                        )}
                      </InputGroupAddon>
                    </InputGroup>
                    </div>
                  </div>
                ) : active.role === "worker" &&
                  !active.inherited &&
                  (active.status === "running" || active.status === "paused") ? (
                  <div className="border-t p-3">
                    <InputGroup className="min-h-9 has-disabled:opacity-100">
                      <MentionTextarea
                        inputGroup
                        mode="handoff"
                        rows={1}
                          aria-label={`给工程师 #${active.intent_id} 发消息`}
                          placeholder={`给工程师 #${active.intent_id} 发消息，@ 引用记录，调整执行方向…`}
                        value={workerMessage}
                        onValueChange={(value) => {
                          setWorkerMessage(value);
                          setWorkerMessageRequestId("");
                        }}
                        onKeyDown={(event) => {
                          if (!shouldSubmitOnKey(event, sendMode)) return;
                          event.preventDefault();
                          sendWorkerChat();
                        }}
                        disabled={workerMessageSending}
                        aria-invalid={workerMessageCharCount(workerMessage) > MAX_WORKER_MESSAGE_CHARS}
                        className="max-h-36 min-h-9 overflow-y-auto border-0 !bg-transparent shadow-none !outline-none focus-visible:border-0 focus-visible:!outline-none focus-visible:ring-0 dark:!bg-transparent"
                      />
                      <InputGroupAddon align="block-end">
                        <span
                          className={cn(
                            "px-1 text-[10px] tabular-nums text-muted-foreground",
                            workerMessageCharCount(workerMessage) > MAX_WORKER_MESSAGE_CHARS && "text-destructive",
                          )}
                        >
                          {workerMessageCharCount(workerMessage)}/{MAX_WORKER_MESSAGE_CHARS}
                        </span>
                        {active.status === "running" && isBtwCommand(workerMessage) && (
                          <InputGroupButton size="icon-xs" onClick={sendWorkerChat} aria-label="发送旁路问题">
                            <ArrowUpIcon />
                          </InputGroupButton>
                        )}
                        {active.status === "running" ? (
                          <InputGroupButton
                            className="ml-auto"
                            size="icon-xs"
                            variant="destructive"
                            onClick={() => void controlWorker(active, "pause")}
                            disabled={controllingIntent === active.intent_id}
                              title="暂停当前工程师"
                              aria-label="暂停当前工程师"
                          >
                            {controllingIntent === active.intent_id ? (
                              <Loader2Icon className="animate-spin" />
                            ) : (
                              <SquareIcon />
                            )}
                          </InputGroupButton>
                        ) : (
                          <>
                            <InputGroupButton
                              className="ml-auto"
                              size="xs"
                              variant="ghost"
                              onClick={() => void controlWorker(active, "resume")}
                              disabled={controllingIntent === active.intent_id || workerMessageSending}
                              title="不发消息，直接继续执行"
                              aria-label="直接继续执行"
                            >
                              {controllingIntent === active.intent_id ? (
                                <Loader2Icon className="animate-spin" />
                              ) : (
                                "直接继续"
                              )}
                            </InputGroupButton>
                            <InputGroupButton
                              size="icon-xs"
                              variant="default"
                              onClick={sendWorkerChat}
                              disabled={
                                workerMessageSending ||
                                !workerMessage.trim() ||
                                workerMessageCharCount(workerMessage) > MAX_WORKER_MESSAGE_CHARS
                              }
                              title="发送消息"
                              aria-label="发送消息"
                            >
                              {workerMessageSending ? <Spinner /> : <ArrowUpIcon />}
                            </InputGroupButton>
                          </>
                        )}
                      </InputGroupAddon>
                    </InputGroup>
                  </div>
                ) : (
                  <div className="flex items-center border-t px-4 py-2">
                    <TodoPopover
                      seq={latestTodoSeq}
                      fetchDetail={(seq) => api.activityDetail(seq, taskId).then((r) => r.detail ?? "")}
                    />
                  </div>
                )}
              </div>
            )}
            {/* 【二开·P-INTENT·U3】止 */}
          </div>
        </SideQuestionWorkspace>
        <AlertDialog
          open={cancelIntent !== null}
          onOpenChange={(open) => {
            if (!open) {
              setCancelIntent(null);
              setCancelReason("");
              setDeleteMode("soft");
            }
          }}
        >
          <AlertDialogContent className="max-w-[min(32rem,calc(100vw-2rem))]">
            <AlertDialogHeader>
                <AlertDialogTitle>删除工程师 #{cancelIntent?.intent_id}？</AlertDialogTitle>
              <AlertDialogDescription className="break-words whitespace-normal">
                {deleteMode === "hard" ? (
                  <>
                    <strong>真删除</strong>会物理移除该意图，以及<strong>仅由它支撑</strong>
                    的下游节点（级联到叶子，避免留下孤立数据）；共享节点、目标和任务根事实会保留。
                    <strong>此操作不可恢复。</strong>规划者会收到删除通知并据此重新规划。
                  </>
                ) : (
                  <>
                    <strong>假删除</strong>会把该意图置为「已删除」并记录删除原因，意图节点、执行记录、
                      已登记的事实和漏洞<strong>都会保留</strong>。规划者会收到「该意图由用户删除 +
                      原因」并据此重新规划。
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-3 py-1">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteMode("soft")}
                  className={cn(
                    "rounded-md border px-3 py-2 text-left text-sm transition-colors",
                    deleteMode === "soft" ? "border-primary bg-primary/5" : "hover:bg-accent",
                  )}
                >
                  <div className="font-medium">假删除</div>
                  <div className="text-xs text-muted-foreground">保留数据，可追溯</div>
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteMode("hard")}
                  className={cn(
                    "rounded-md border px-3 py-2 text-left text-sm transition-colors",
                    deleteMode === "hard" ? "border-destructive bg-destructive/5" : "hover:bg-accent",
                  )}
                >
                  <div className="font-medium">真删除</div>
                  <div className="text-xs text-muted-foreground">级联移除，不可恢复</div>
                </button>
              </div>
              <div className="grid gap-2">
                <label htmlFor="cancel-reason" className="text-sm font-medium">
                  删除原因（必填）
                </label>
                <Textarea
                  id="cancel-reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="说明为什么删除这条意图，例如：方向判断错误 / 目标已失效 / 与其他意图重复…"
                  rows={3}
                  autoFocus
                />
              </div>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>返回</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={!cancelIntent || controllingIntent !== null || !cancelReason.trim()}
                onClick={() => cancelIntent && void controlWorker(cancelIntent, "cancel", cancelReason, deleteMode)}
              >
                {controllingIntent ? <Loader2Icon className="animate-spin" /> : <Trash2Icon />}
                {deleteMode === "hard" ? "彻底删除" : "确认删除"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={confirmNewMain} onOpenChange={(open) => !open && setConfirmNewMain(false)}>
          <AlertDialogContent className="max-w-[min(32rem,calc(100vw-2rem))]">
            <AlertDialogHeader>
              <AlertDialogTitle>开启新会话？</AlertDialogTitle>
              <AlertDialogDescription className="break-words whitespace-normal">
                当前会话会被归档（可随时切回），主 Agent 将以干净的上下文继续。任务的图谱、资产、目标不受影响。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={creatingMain}>取消</AlertDialogCancel>
              <AlertDialogAction disabled={creatingMain} onClick={() => void createMainSession()}>
                {creatingMain ? "开启中…" : "开启新会话"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      </div>
    </TooltipProvider>
  );
}
