/**
 * team-handoff-feed.tsx：任务会话 tab 的「团队交接」聚合流。
 *
 * 为什么需要：
 *   原来的会话 tab 是"一个 Agent 一个会话"。一个跑了几个小时的任务会产出
 *   几十个 Worker 会话，交接靠用户在左侧列表里来回点：主 Agent 派了什么、
 *   哪个 Worker 接单、它执行了哪些命令、最后交接回来什么——读者拼不出主线。
 *
 *   Gatyusha 的「团队群聊」把这些压成一条按时间排序的团队流：
 *   每个 Agent 是一条发言，工具调用收进「命令执行 · N 条记录 查看」，
 *   Worker 结束是一条「工作交接」卡（关联工作 #N），规划者派单是一条
 *   「派发探索方向 · N 条」。这样"谁在什么时候把什么交给了谁"一眼可见。
 *
 * 数据来源（全部是已有数据，不新增埋点）：
 *   - GET /api/exploration/activity/history?session=team —— 全任务活动流（新增）
 *   - 意图列表（intents）→ 派发探索方向卡片
 *
 * 取舍：
 *   - thinking / usage 不展示：团队流是"交接记录"，不是推理日志。
 *   - user / result 的 summary 是截断的 200 字，正文要按需拉 detail；
 *     其它条目直接渲染 summary，避免一屏几十个请求。
 *   - 分页沿用父组件的反序分页：向上滚到顶时由父组件加载更早一页。
 */
"use client";

import * as React from "react";

import {
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  CompassIcon,
  HistoryIcon,
  Loader2Icon,
  ShieldCheckIcon,
  TerminalIcon,
  UserIcon,
  WrenchIcon,
} from "lucide-react";

import { EngineerAvatar } from "@/components/engineer-avatar";
import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Activity } from "@/lib/types";
import { cn, fmtDuration } from "@/lib/utils";

// ── 团队身份 ────────────────────────────────────────────────────────────────────

export type TeamAgentKey = "main" | "planner" | "review" | "worker" | "system";

type AgentMeta = {
  name: string;
  short: string;
  icon: React.ComponentType<{ className?: string }>;
  /** 头像底色 + 文字色，统一走语义色的低饱和版本，暗色主题下也成立。 */
  tone: string;
};

const AGENTS: Record<TeamAgentKey, AgentMeta> = {
  main: {
    name: "主 Agent",
    short: "主",
    icon: UserIcon,
    tone: "bg-sky-500/15 text-sky-600 dark:text-sky-300",
  },
  planner: {
    name: "规划 Planner",
    short: "规",
    icon: CompassIcon,
    tone: "bg-violet-500/15 text-violet-600 dark:text-violet-300",
  },
  review: {
    name: "审核 Review",
    short: "审",
    icon: ShieldCheckIcon,
    tone: "bg-amber-500/15 text-amber-600 dark:text-amber-300",
  },
  worker: {
    name: "工程师",
    short: "W",
    icon: TerminalIcon,
    tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  },
  system: {
    name: "系统",
    short: "系",
    icon: HistoryIcon,
    tone: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
  },
};

export type TeamIntentInfo = {
  id: string;
  title: string;
  /** 意图状态：open/running/done/blocked/exhausted/stopped/paused/deleted。 */
  state: string;
  ts: string;
};

/** 意图状态 → 中文标签 + 语气。与左侧会话列表的 statusIcon 语义保持一致。 */
const INTENT_STATE: Record<string, { label: string; tone: string }> = {
  open: { label: "待领取", tone: "text-muted-foreground" },
  running: { label: "执行中", tone: "text-blue-600 dark:text-blue-400" },
  paused: { label: "已暂停", tone: "text-amber-600 dark:text-amber-400" },
  done: { label: "已完成", tone: "text-emerald-600 dark:text-emerald-400" },
  blocked: { label: "出错", tone: "text-red-600 dark:text-red-400" },
  exhausted: { label: "步数耗尽", tone: "text-violet-600 dark:text-violet-400" },
  stopped: { label: "已停止", tone: "text-amber-600 dark:text-amber-400" },
  deleted: { label: "已删除", tone: "text-muted-foreground line-through" },
};

function intentStateMeta(state: string) {
  return INTENT_STATE[state] ?? { label: state || "未知", tone: "text-muted-foreground" };
}

function agentOf(a: Activity): TeamAgentKey {
  if (a.worker === "system" || a.kind === "llm_switch" || a.kind === "llm_failover") return "system";
  if (a.worker === "mainagent") return "main";
  if (a.worker === "planner") return "planner";
  if (a.worker === "review") return "review";
  return "worker";
}

const agentLabel = (agent: TeamAgentKey, intentId?: string) =>
  agent === "worker" && intentId ? `工程师 #${intentId}` : AGENTS[agent].name;

/** 头像 seed：角色固定一张脸，Worker 按 intent id 稳定分配不同工程师。 */
export function teamAvatarSeed(agent: TeamAgentKey, intentId?: string): string {
  return agent === "worker" && intentId ? `worker-${intentId}` : `agent-${agent}`;
}

// ── 条目模型 ────────────────────────────────────────────────────────────────────

type TokenTriple = { i: number; o: number; cr: number };

type Entry =
  | { id: string; type: "user"; at: number; ts: string; seq: number; text: string; intentId?: string }
  | {
      id: string;
      type: "message";
      at: number;
      ts: string;
      agent: TeamAgentKey;
      text: string;
      intentId?: string;
      error?: boolean;
      tokens?: TokenTriple;
      /** result 行标记为最终答复，样式更实一些。 */
      final?: boolean;
    }
  | {
      id: string;
      type: "handoff";
      at: number;
      ts: string;
      seq: number;
      intentId: string;
      title: string;
      text: string;
      state: string;
      ok: boolean;
      tokens?: TokenTriple;
    }
  | {
      id: string;
      type: "tools";
      at: number;
      ts: string;
      agent: TeamAgentKey;
      intentId?: string;
      items: Activity[];
    }
  | { id: string; type: "dispatch"; at: number; ts: string; intents: TeamIntentInfo[] }
  | { id: string; type: "round"; at: number; ts: string; text: string }
  | { id: string; type: "system"; at: number; ts: string; text: string; error?: boolean }
  | { id: string; type: "intercept"; at: number; ts: string; seq: number; text: string; intentId?: string };

function atOf(ts: string): number {
  const t = Date.parse(ts);
  return Number.isFinite(t) ? t : 0;
}

function tokensOf(a: Activity): TokenTriple | undefined {
  if (a.kind !== "result") return undefined;
  const t = { i: a.input_tokens ?? 0, o: a.output_tokens ?? 0, cr: a.cache_read_tokens ?? 0 };
  return t.i || t.o || t.cr ? t : undefined;
}

/**
 * buildEntries 把活动行折叠成团队流条目。
 *
 * 折叠规则：
 *   - 连续的工具调用（tool_use/tool_result）按 Agent 合并成一张「命令执行」卡；
 *     这是唯一会大量出现、且用户不需要逐条读的噪声。
 *   - 连续 text 合并成一条发言（一个 Agent 一轮里可能拆成多个 text 片段）。
 *   - Worker 的 result 是「工作交接」：带上意图标题、关联工作与状态。
 *   - 主 Agent / Worker 的 result 若是最终答复，保留为发言（token 用量附在气泡下）。
 */
function buildEntries(items: Activity[], intents: TeamIntentInfo[]): Entry[] {
  const out: Entry[] = [];
  let toolBuf: { agent: TeamAgentKey; intentId?: string; items: Activity[] } | null = null;
  let textBuf: { agent: TeamAgentKey; intentId?: string; first: Activity; parts: string[] } | null = null;

  const flushTools = () => {
    if (!toolBuf || toolBuf.items.length === 0) {
      toolBuf = null;
      return;
    }
    const first = toolBuf.items[0];
    out.push({
      id: `tools-${first.seq}`,
      type: "tools",
      at: atOf(first.ts),
      ts: first.ts,
      agent: toolBuf.agent,
      intentId: toolBuf.intentId,
      items: toolBuf.items,
    });
    toolBuf = null;
  };
  const flushText = () => {
    if (!textBuf) return;
    const text = textBuf.parts.join("\n\n").trim();
    if (text) {
      out.push({
        id: `msg-${textBuf.first.seq}`,
        type: "message",
        at: atOf(textBuf.first.ts),
        ts: textBuf.first.ts,
        agent: textBuf.agent,
        intentId: textBuf.intentId,
        text,
      });
    }
    textBuf = null;
  };

  for (const a of items) {
    // usage 是逐轮累计用量，thinking 是推理过程：团队流都跳过。
    // scope_check 是命令级范围校验的审计行（每条 Bash 一条），属于安全审计而不是
    // 协作交接；留在团队流里会把真正的交接淹没，故不在本视图展示。
    const rawKind = a.kind as string;
    if (rawKind === "usage" || rawKind === "thinking" || rawKind === "scope_check" || a.worker === "guard") continue;

    if (a.kind === "tool_use" || a.kind === "tool_result") {
      flushText();
      const agent = agentOf(a);
      if (!toolBuf || toolBuf.agent !== agent || toolBuf.intentId !== a.intent_id) {
        flushTools();
        toolBuf = { agent, intentId: a.intent_id, items: [] };
      }
      toolBuf.items.push(a);
      continue;
    }
    flushTools();

    if (a.kind === "text") {
      const agent = agentOf(a);
      const text = (a.summary ?? "").trim();
      if (!text) continue;
      if (!textBuf || textBuf.agent !== agent || textBuf.intentId !== a.intent_id) {
        flushText();
        textBuf = { agent, intentId: a.intent_id, first: a, parts: [] };
      }
      textBuf.parts.push(text);
      continue;
    }
    flushText();

    if (a.kind === "user") {
      out.push({
        id: `user-${a.seq}`,
        type: "user",
        at: atOf(a.ts),
        ts: a.ts,
        seq: a.seq,
        text: (a.summary ?? "").trim(),
        intentId: a.intent_id,
      });
      continue;
    }

    if (a.kind === "result") {
      const agent = agentOf(a);
      const text = (a.summary ?? "").trim();
      const tokens = tokensOf(a);
      if (agent === "worker" && a.intent_id) {
        // Worker 的最终答复就是"交接回来"的东西：标题 + 摘要 + 关联工作。
        // 若紧邻上一条同 Agent 的发言内容一致，去掉重复的发言，只留交接卡。
        const prev = out[out.length - 1];
        if (prev?.type === "message" && prev.agent === agent && prev.intentId === a.intent_id && prev.text === text) {
          out.pop();
        }
        out.push({
          id: `handoff-${a.seq}`,
          type: "handoff",
          at: atOf(a.ts),
          ts: a.ts,
          seq: a.seq,
          intentId: a.intent_id,
          title: "",
          text,
          state: a.is_error ? "blocked" : "done",
          ok: !a.is_error,
          tokens,
        });
        continue;
      }
      // 非 Worker 的 result 是最终答复；summary 截断到 200 字，正文按需拉 detail。
      const prev = out[out.length - 1];
      if (prev?.type === "message" && prev.agent === agent && prev.text === text && !prev.final) {
        prev.tokens = tokens;
        prev.final = true;
        prev.id = `msg-${a.seq}`;
      } else {
        out.push({
          id: `msg-${a.seq}`,
          type: "message",
          at: atOf(a.ts),
          ts: a.ts,
          agent,
          intentId: a.intent_id,
          text,
          error: a.is_error,
          tokens,
          final: true,
        });
      }
      continue;
    }

    if (a.kind === "round") {
      out.push({ id: `round-${a.seq}`, type: "round", at: atOf(a.ts), ts: a.ts, text: a.summary ?? "" });
      continue;
    }

    if (a.kind === "intercept_request") {
      out.push({
        id: `intercept-${a.seq}`,
        type: "intercept",
        at: atOf(a.ts),
        ts: a.ts,
        seq: a.seq,
        text: a.summary ?? "",
        intentId: a.intent_id,
      });
      continue;
    }

    // llm_switch / llm_failover 以及未知类型走系统行，宁可显示也不能静默丢事件。
    out.push({
      id: `sys-${a.seq}`,
      type: "system",
      at: atOf(a.ts),
      ts: a.ts,
      text: a.summary ?? "",
      error: a.is_error,
    });
  }
  flushTools();
  flushText();

  // 派发探索方向：意图创建时间就是派单时刻。inherited 意图属于来源任务，不混入本任务时间线。
  for (const intent of intents) {
    if (!intent.ts) continue;
    out.push({
      id: `dispatch-${intent.id}`,
      type: "dispatch",
      at: atOf(intent.ts),
      ts: intent.ts,
      intents: [intent],
    });
  }

  // 按时间排序；时间相同（同一轮派单 / 同一秒）按 activity seq 保证稳定。
  out.sort((p, q) => {
    if (p.at !== q.at) return p.at - q.at;
    const ps = "seq" in p ? p.seq : Number.MAX_SAFE_INTEGER;
    const qs = "seq" in q ? q.seq : Number.MAX_SAFE_INTEGER;
    return ps - qs;
  });

  // 相邻的派单合并成一张卡（规划者一轮会一次派多条）。
  const merged: Entry[] = [];
  for (const e of out) {
    const prev = merged[merged.length - 1];
    if (e.type === "dispatch" && prev?.type === "dispatch" && Math.abs(e.at - prev.at) <= 120_000) {
      prev.intents.push(...e.intents);
      continue;
    }
    merged.push(e);
  }
  return merged;
}

// ── 按需拉全文 ──────────────────────────────────────────────────────────────────

/**
 * useFullText：user / result 的 summary 只有前 200 字，正文在 detail 列。
 * 进入视口附近才取，避免 200 条历史一次打出上百个请求。
 */
function useFullText(
  seq: number,
  summary: string,
  enabled: boolean,
  getDetail: (seq: number) => Promise<string>,
): [React.RefObject<HTMLDivElement | null>, string] {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [text, setText] = React.useState<string | null>(null);
  const [near, setNear] = React.useState(false);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const ob = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          ob.disconnect();
        }
      },
      { rootMargin: "320px" },
    );
    ob.observe(el);
    return () => ob.disconnect();
  }, []);

  React.useEffect(() => {
    if (!enabled || !near || text !== null) return;
    let live = true;
    getDetail(seq)
      .then((d) => live && setText(d || summary))
      .catch(() => live && setText(summary));
    return () => {
      live = false;
    };
  }, [enabled, near, text, seq, summary, getDetail]);

  return [ref, text ?? summary];
}

// ── 小组件 ──────────────────────────────────────────────────────────────────────

function fmtClock(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function fmtFullTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", { hour12: false });
}

function Avatar({ agent, intentId }: { agent: TeamAgentKey; intentId?: string }) {
  return (
    <EngineerAvatar
      seed={teamAvatarSeed(agent, intentId)}
      role={agent}
      size={28}
      title={agentLabel(agent, intentId)}
      className="mt-0.5"
    />
  );
}

/**
 * BodyText：交接正文/最终答复可能是上千字的报告。
 *
 * 直接全量展开会把后续交接挤出屏幕；直接截断又会让读者以为内容就这么点。
 * 所以默认折叠到固定高度（底部做渐隐，表示还有内容），并给一个显式的
 * "展开全文 / 收起"——比隐藏滚动条里的长文更容易发现。
 */
function BodyText({ text, maxHeight = "max-h-56" }: { text: string; maxHeight?: string }) {
  const [open, setOpen] = React.useState(false);
  const long = text.length > 420 || text.split("\n").length > 8;
  return (
    <div className="min-w-0">
      <div
        className={cn(
          "relative min-w-0",
          !open && long && `${maxHeight} overflow-hidden [mask-image:linear-gradient(to_bottom,black_72%,transparent)]`,
        )}
      >
        <Markdown text={text} />
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="mt-1 rounded px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {open ? "收起" : "展开全文"}
        </button>
      )}
    </div>
  );
}

function TokenLine({ tokens, duration }: { tokens?: TokenTriple; duration?: number | null }) {
  if (!tokens && duration == null) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground tabular-nums">
      {tokens && (
        <span>
          入 {tokens.i.toLocaleString()} · 缓 {tokens.cr.toLocaleString()} · 出 {tokens.o.toLocaleString()}
        </span>
      )}
      {duration != null && <span>{fmtDuration(duration / 1000)}</span>}
    </div>
  );
}

function ToolRecord({ a }: { a: Activity }) {
  const tool = a.tool ?? (a.kind === "tool_result" ? "工具" : "");
  const Icon = tool === "Bash" ? TerminalIcon : WrenchIcon;
  const raw = a.summary ?? "";
  const preview = tool && raw.startsWith(tool) ? raw.slice(tool.length).trimStart() : raw;
  return (
    <div className="flex min-w-0 items-start gap-1.5 py-1">
      <Icon className={cn("mt-0.5 size-3 shrink-0", a.is_error ? "text-red-500" : "text-muted-foreground")} />
      <div className="min-w-0 flex-1">
        <span className="font-mono text-[10px] text-muted-foreground">{tool || "工具"}</span>
        <span className="ml-1.5 line-clamp-2 text-[11px] leading-relaxed [overflow-wrap:anywhere]">
          {preview || (a.kind === "tool_result" ? "（输出）" : "")}
        </span>
      </div>
    </div>
  );
}

/** 命令执行卡：默认收起，只显示条数与最后一条命令。 */
function ToolsCard({
  entry,
  onOpenSession,
}: {
  entry: Extract<Entry, { type: "tools" }>;
  onOpenSession: (key: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const executions = entry.items.filter((a) => a.kind === "tool_use");
  const count = executions.length || entry.items.length;
  const errors = entry.items.filter((a) => a.is_error).length;
  const last = executions[executions.length - 1] ?? entry.items[entry.items.length - 1];
  const lastTool = last?.tool || "工具";
  const lastSummary = (last?.summary ?? "").replace(lastTool, "").trim();
  const key = entry.intentId ? `intent:${entry.intentId}` : entry.agent === "planner" ? "plan" : "main:0";

  return (
    <div className="my-1.5 rounded-lg border bg-muted/25">
      <div className="flex min-w-0 items-center gap-2 px-2.5 py-1.5">
        <TerminalIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-[11px] font-medium">命令执行</span>
        <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">· {count} 条记录</span>
        {errors > 0 && <span className="shrink-0 text-[10px] text-red-500">{errors} 失败</span>}
        <span className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground" title={lastSummary}>
          {lastTool} {lastSummary}
        </span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {open ? "收起" : "查看"}
        </button>
        <button
          type="button"
          onClick={() => onOpenSession(key)}
          title="打开该 Agent 的完整会话"
          aria-label="打开完整会话"
          className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ArrowUpRightIcon className="size-3" />
        </button>
        <ChevronDownIcon
          className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
          onClick={() => setOpen((v) => !v)}
        />
      </div>
      {open && (
        <div className="max-h-64 overflow-y-auto border-t px-2.5 py-1">
          {entry.items.map((a) => (
            <ToolRecord key={a.seq} a={a} />
          ))}
        </div>
      )}
    </div>
  );
}

/** 派发探索方向卡：列出本轮派出的意图，点击直接打开对应 Worker 会话。 */
function DispatchCard({
  entry,
  onOpenSession,
}: {
  entry: Extract<Entry, { type: "dispatch" }>;
  onOpenSession: (key: string) => void;
}) {
  const [open, setOpen] = React.useState(entry.intents.length <= 4);
  const shown = open ? entry.intents : entry.intents.slice(0, 3);
  return (
    <div className="my-1.5 rounded-xl border border-sky-500/25 bg-sky-500/[0.04] p-2.5">
      <div className="flex items-center gap-1.5">
        <CompassIcon className="size-3.5 shrink-0 text-sky-600 dark:text-sky-300" />
        <span className="text-[11px] font-medium text-sky-700 dark:text-sky-300">派发探索方向</span>
        <span className="text-[10px] text-muted-foreground tabular-nums">· {entry.intents.length} 条</span>
        <span className="ml-auto text-[10px] text-muted-foreground">{fmtClock(entry.ts)}</span>
      </div>
      <ul className="mt-1.5 flex flex-col gap-1">
        {shown.map((it) => {
          const st = intentStateMeta(it.state);
          return (
            <li key={it.id} className="flex min-w-0 items-start gap-1.5">
              <span className="mt-0.5 shrink-0 rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground tabular-nums">
                #{it.id}
              </span>
              <button
                type="button"
                onClick={() => onOpenSession(`intent:${it.id}`)}
                className="min-w-0 flex-1 truncate text-left text-[11px] leading-relaxed hover:text-primary hover:underline"
                title={it.title}
              >
                {it.title || `Intent ${it.id}`}
              </button>
              <span className={cn("shrink-0 text-[10px]", st.tone)}>{st.label}</span>
            </li>
          );
        })}
      </ul>
      {entry.intents.length > 3 && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="mt-1 text-[10px] text-muted-foreground hover:text-foreground"
        >
          {open ? "收起" : `展开其余 ${entry.intents.length - 3} 条`}
        </button>
      )}
    </div>
  );
}

/** 工作交接卡：Worker 结束 → 把结论、关联工作与状态交回团队。 */
function HandoffCard({
  entry,
  intentTitle,
  onOpenSession,
  getDetail,
}: {
  entry: Extract<Entry, { type: "handoff" }>;
  intentTitle: string;
  onOpenSession: (key: string) => void;
  getDetail: (seq: number) => Promise<string>;
}) {
  const [ref, text] = useFullText(entry.seq, entry.text, true, getDetail);
  // is_error 的 result 表示 Worker 被中断/未完成；与"出错"区分开，否则读者会误以为
  // 是程序异常。真正的原因（目标达成/暂停/步数耗尽）在该 Worker 的会话里有记录。
  const st = entry.ok ? intentStateMeta("done") : { label: "未完成", tone: "text-amber-600 dark:text-amber-400" };
  return (
    <div
      ref={ref}
      className={cn(
        "my-1.5 rounded-xl border p-2.5",
        entry.ok ? "border-emerald-500/25 bg-emerald-500/[0.045]" : "border-red-500/25 bg-red-500/[0.045]",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <EngineerAvatar
          seed={teamAvatarSeed("worker", entry.intentId)}
          role="worker"
          size={22}
          title={`工程师 #${entry.intentId}`}
        />
        <ArrowLeftRightIcon
          className={cn(
            "size-3.5 shrink-0",
            entry.ok ? "text-emerald-600 dark:text-emerald-300" : "text-red-600 dark:text-red-300",
          )}
        />
        <span
          className={cn(
            "text-[11px] font-medium",
            entry.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300",
          )}
        >
          工作交接{!entry.ok && "（中断）"}
        </span>
        <span className="text-[10px] text-muted-foreground">工程师 #{entry.intentId} → 规划 Planner</span>
        <span className="ml-auto text-[10px] text-muted-foreground">{fmtClock(entry.ts)}</span>
      </div>
      {intentTitle && (
        <p className="mt-1.5 text-[11px] font-medium leading-snug [overflow-wrap:anywhere]">{intentTitle}</p>
      )}
      {/* 交接正文是本次工作的"交付物"：默认折叠，避免一条长报告把后续交接推出屏幕。 */}
      <div className="mt-1 text-foreground/90">
        <BodyText text={text || "（无交接摘要）"} maxHeight="max-h-64" />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onOpenSession(`intent:${entry.intentId}`)}
          className="rounded-md border bg-background/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
        >
          关联工作 #{entry.intentId}
        </button>
        <span className={cn("text-[10px]", st.tone)}>{st.label}</span>
        <button
          type="button"
          onClick={() => onOpenSession(`intent:${entry.intentId}`)}
          className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          查看执行记录
        </button>
      </div>
      <TokenLine tokens={entry.tokens} />
    </div>
  );
}

// ── 主体 ────────────────────────────────────────────────────────────────────────

export function TeamHandoffFeed({
  items,
  intents,
  loading,
  hasMore,
  loadingMore,
  onLoadEarlier,
  onOpenSession,
  intentTitleOf,
  getDetail,
}: {
  items: Activity[];
  intents: TeamIntentInfo[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadEarlier: () => void;
  onOpenSession: (key: string) => void;
  intentTitleOf: (id: string) => string;
  getDetail: (seq: number) => Promise<string>;
}) {
  const entries = React.useMemo(() => buildEntries(items, intents), [items, intents]);
  // Worker 交接卡：意图标题来自任务图谱，活动流里只有 node_id。
  const sized = React.useMemo(
    () => entries.map((e): Entry => (e.type === "handoff" ? { ...e, title: intentTitleOf(e.intentId) } : e)),
    [entries, intentTitleOf],
  );

  if (loading) {
    return (
      <div className="flex items-center gap-2 pl-9 text-xs text-muted-foreground">
        <Loader2Icon className="size-3.5 animate-spin" />
        加载团队协作流…
      </div>
    );
  }

  return (
    <div className="min-w-0">
      {hasMore && (
        <div className="mb-2 flex justify-center">
          <Button variant="ghost" size="xs" onClick={onLoadEarlier} disabled={loadingMore}>
            {loadingMore ? <Loader2Icon className="size-3 animate-spin" /> : null}
            {loadingMore ? "加载更早…" : "加载更早的团队记录"}
          </Button>
        </div>
      )}

      {sized.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
          <p className="text-[17px] text-muted-foreground">还没有团队协作记录</p>
          <p className="max-w-md text-xs text-muted-foreground/70">
            主 Agent 派出探索方向、工程师执行并交接、规划者复盘的过程会在这里按时间汇成一条团队流。
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {sized.map((e) => {
            switch (e.type) {
              case "user": {
                return <UserEntry key={e.id} entry={e} getDetail={getDetail} />;
              }
              case "message": {
                return <MessageEntry key={e.id} entry={e} getDetail={getDetail} />;
              }
              case "handoff": {
                return (
                  <HandoffCard
                    key={e.id}
                    entry={e}
                    intentTitle={e.title}
                    onOpenSession={onOpenSession}
                    getDetail={getDetail}
                  />
                );
              }
              case "tools": {
                return <ToolsCard key={e.id} entry={e} onOpenSession={onOpenSession} />;
              }
              case "dispatch": {
                return <DispatchCard key={e.id} entry={e} onOpenSession={onOpenSession} />;
              }
              case "round": {
                return (
                  <div key={e.id} className="my-0.5 flex items-center gap-2">
                    <span className="h-px flex-1 bg-border" />
                    <span className="shrink-0 text-[10px] text-muted-foreground" title={fmtFullTime(e.ts)}>
                      {e.text || "新一轮规划"}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                );
              }
              case "system": {
                return (
                  <div key={e.id} className="flex items-start gap-1.5 px-1 text-[10px] text-muted-foreground">
                    <HistoryIcon className="mt-0.5 size-3 shrink-0" />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {e.error && <CircleAlertIcon className="mr-1 inline size-3 text-red-500" />}
                      {e.text}
                      <span className="ml-1.5 opacity-60">{fmtClock(e.ts)}</span>
                    </span>
                  </div>
                );
              }
              case "intercept": {
                return <InterceptEntry key={e.id} entry={e} onOpenSession={onOpenSession} getDetail={getDetail} />;
              }
              default:
                return null;
            }
          })}
        </div>
      )}
    </div>
  );
}

function UserEntry({
  entry,
  getDetail,
}: {
  entry: Extract<Entry, { type: "user" }>;
  getDetail: (seq: number) => Promise<string>;
}) {
  const [ref, text] = useFullText(entry.seq, entry.text, true, getDetail);
  return (
    <div ref={ref} className="flex w-full min-w-0 justify-end gap-2">
      <div className="flex min-w-0 max-w-[86%] flex-col items-end gap-1">
        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          {entry.intentId && <span>→ 工程师 #{entry.intentId}</span>}
          <span>你</span>
          <span title={fmtFullTime(entry.ts)}>{fmtClock(entry.ts)}</span>
        </div>
        <div className="min-w-0 max-w-full whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-3 py-2 text-primary-foreground text-sm leading-relaxed [overflow-wrap:anywhere]">
          {text}
        </div>
      </div>
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
        <UserIcon className="size-3.5 text-primary" />
      </span>
    </div>
  );
}

function MessageEntry({
  entry,
  getDetail,
}: {
  entry: Extract<Entry, { type: "message" }>;
  getDetail: (seq: number) => Promise<string>;
}) {
  // 最终答复的 summary 是截断的 200 字，需要按需拉全文；中途发言直接显示。
  const [ref, text] = useFullText(
    // message 条目没有 seq 字段；result 的 id 是 msg-<seq>，可从中恢复。
    Number(entry.id.replace("msg-", "")) || 0,
    entry.text,
    Boolean(entry.final),
    getDetail,
  );
  const meta = AGENTS[entry.agent];
  return (
    <div ref={ref} className="flex w-full min-w-0 gap-2">
      <Avatar agent={entry.agent} intentId={entry.intentId} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium">{agentLabel(entry.agent, entry.intentId)}</span>
          {entry.final && (
            <Badge variant="outline" className="h-4 px-1 font-normal text-[9px] text-muted-foreground">
              结论
            </Badge>
          )}
          <span className="text-[10px] text-muted-foreground" title={fmtFullTime(entry.ts)}>
            {fmtClock(entry.ts)}
          </span>
          <span className="sr-only">{meta.name}</span>
        </div>
        <div
          className={cn(
            "mt-1 rounded-xl rounded-tl-md border px-3 py-2 leading-relaxed [overflow-wrap:anywhere]",
            entry.error ? "border-red-500/30 bg-red-500/[0.04]" : "bg-card",
            entry.final && !entry.error && "border-primary/20 bg-primary/[0.03]",
          )}
        >
          {/* 最终答复/交接摘要本来就是 Markdown（**结论**、列表、代码块）：
              按纯文本渲染会露出 ** 记号，读者读起来像没排版。 */}
          <BodyText text={text || "（空消息）"} />
        </div>
        <TokenLine tokens={entry.tokens} />
      </div>
    </div>
  );
}

function InterceptEntry({
  entry,
  onOpenSession,
  getDetail,
}: {
  entry: Extract<Entry, { type: "intercept" }>;
  onOpenSession: (key: string) => void;
  getDetail: (seq: number) => Promise<string>;
}) {
  const [ref, text] = useFullText(entry.seq, entry.text, true, getDetail);
  return (
    <div ref={ref} className="my-1 rounded-xl border border-amber-500/30 bg-amber-500/[0.05] p-2.5">
      <div className="flex items-center gap-1.5">
        <CircleAlertIcon className="size-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">请求确认</span>
        <span className="text-[10px] text-muted-foreground">
          {entry.intentId ? `工程师 #${entry.intentId}` : "主 Agent"}
        </span>
        <span className="ml-auto text-[10px] text-muted-foreground">{fmtClock(entry.ts)}</span>
      </div>
      <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-xs leading-relaxed [overflow-wrap:anywhere]">{text}</p>
      <button
        type="button"
        onClick={() => onOpenSession(entry.intentId ? `intent:${entry.intentId}` : "main:0")}
        className="mt-1.5 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        查看会话
      </button>
    </div>
  );
}
