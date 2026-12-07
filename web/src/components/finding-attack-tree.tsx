/**
 * finding-attack-tree.tsx：漏洞攻击链路的「细化」视图。
 *
 * 与链路图 Tab 的分工（这是两者的本质区别）：
 *   - 链路图画布：只给节点与边，回答「整体拓扑长什么样」；
 *   - 这里：每个链路节点下挂着它当时真正执行过的命令与输出，回答
 *     「这一步具体是怎么打出来的」——复盘要的是后者。
 *
 * 因此数据源不同：这里用 /findings/{id}/chain（节点 + actions），
 * 不是 /lineage（只有拓扑）。
 */
"use client";

import * as React from "react";

import { ChevronRightIcon, Loader2Icon, TerminalIcon, WrenchIcon } from "lucide-react";

import { api } from "@/lib/api";
import type { ChainAction, ChainStep } from "@/lib/types";
import { cn } from "@/lib/utils";

type Kind = "begin" | "goal" | "intent" | "fact" | "finding" | "hint" | "digest";

const KIND_META: Record<Kind, { label: string; dot: string; text: string; bg: string }> = {
  begin: { label: "起点", dot: "bg-slate-400", text: "text-slate-300", bg: "bg-slate-500/10" },
  goal: { label: "目标", dot: "bg-emerald-400", text: "text-emerald-300", bg: "bg-emerald-500/10" },
  intent: { label: "意图", dot: "bg-sky-400", text: "text-sky-300", bg: "bg-sky-500/10" },
  fact: { label: "事实", dot: "bg-amber-400", text: "text-amber-300", bg: "bg-amber-500/10" },
  finding: { label: "漏洞", dot: "bg-rose-400", text: "text-rose-300", bg: "bg-rose-500/10" },
  hint: { label: "提示", dot: "bg-violet-400", text: "text-violet-300", bg: "bg-violet-500/10" },
  digest: { label: "压缩", dot: "bg-teal-400", text: "text-teal-300", bg: "bg-teal-500/10" },
};

function kindOf(step: ChainStep): Kind {
  if (step.node_type === "fact" && step.node_state === "origin") return "begin";
  return (step.node_type as Kind) ?? "fact";
}

/** command 是原始 tool input（可能是 JSON），这里取出一行可读的命令。 */
function commandPreview(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  try {
    const obj = JSON.parse(text) as Record<string, unknown>;
    if (typeof obj.command === "string") return obj.command;
    if (typeof obj.path === "string") return String(obj.path);
    if (typeof obj.url === "string") return String(obj.url);
    const first = Object.values(obj).find((v) => typeof v === "string");
    return typeof first === "string" ? first : JSON.stringify(obj);
  } catch {
    return text;
  }
}

function ActionRow({ action }: { action: ChainAction }) {
  const [open, setOpen] = React.useState(false);
  const Icon = action.tool === "Bash" ? TerminalIcon : WrenchIcon;
  const cmd = commandPreview(action.command);
  const out = action.output.trim();
  const hasOutput = out.length > 0;

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => hasOutput && setOpen((v) => !v)}
        className={cn(
          "flex w-full min-w-0 items-start gap-1.5 rounded px-1 py-1 text-left",
          hasOutput ? "hover:bg-accent/40" : "cursor-default",
        )}
      >
        <span className="mt-0.5 flex size-3 shrink-0 items-center justify-center">
          {hasOutput ? (
            <ChevronRightIcon
              className={cn("size-2.5 text-muted-foreground transition-transform", open && "rotate-90")}
            />
          ) : (
            <span className={cn("size-1 rounded-full", action.is_error ? "bg-rose-400" : "bg-emerald-400")} />
          )}
        </span>
        <Icon className={cn("mt-0.5 size-3 shrink-0", action.is_error ? "text-rose-400" : "text-muted-foreground")} />
        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{action.tool || action.kind}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground/75" title={cmd}>
          {cmd || "（无命令）"}
        </span>
        {action.is_error && <span className="shrink-0 text-[9px] text-rose-400">失败</span>}
      </button>
      {open && hasOutput && (
        <pre className="mt-1 ml-6 max-h-52 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[10px] leading-relaxed [overflow-wrap:anywhere]">
          {out}
        </pre>
      )}
    </div>
  );
}

function StepRow({
  step,
  collapsed,
  onToggle,
}: {
  step: ChainStep;
  collapsed: Set<number>;
  onToggle: (id: number) => void;
}) {
  const kind = kindOf(step);
  const meta = KIND_META[kind];
  const hasActions = step.actions.length > 0;
  const isCollapsed = collapsed.has(step.node_id);

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => hasActions && onToggle(step.node_id)}
        className={cn(
          "flex min-w-0 items-start gap-1.5 rounded-md py-1 pr-2 text-left transition-colors",
          hasActions ? "hover:bg-accent/40" : "cursor-default",
        )}
        style={{ paddingLeft: 4 + step.depth * 14 }}
      >
        <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
          {hasActions ? (
            <ChevronRightIcon
              className={cn("size-3 text-muted-foreground transition-transform", !isCollapsed && "rotate-90")}
            />
          ) : (
            <span className={cn("size-1.5 rounded-full", meta.dot)} />
          )}
        </span>
        <span className={cn("mt-0.5 shrink-0 rounded px-1 py-0.5 font-medium text-[10px]", meta.bg, meta.text)}>
          {meta.label}
        </span>
        <span className="min-w-0 flex-1 text-xs leading-relaxed text-foreground/85 [overflow-wrap:anywhere]">
          <span className="line-clamp-2">{step.summary || `节点 #${step.node_id}`}</span>
        </span>
        {hasActions && (
          <span className="mt-0.5 shrink-0 rounded bg-muted px-1 text-[9px] text-muted-foreground tabular-nums">
            {step.actions.length} 步
          </span>
        )}
        <span className="mt-0.5 shrink-0 font-mono text-[10px] text-muted-foreground/60 tabular-nums">
          #{step.node_id}
        </span>
      </button>
      {!isCollapsed && hasActions && (
        <div className="mb-1 ml-4 flex flex-col border-l border-border/50 pl-2">
          {step.actions.map((action) => (
            <ActionRow key={action.id} action={action} />
          ))}
        </div>
      )}
    </div>
  );
}

export function FindingAttackTree({ findingId }: { findingId: string }) {
  const [steps, setSteps] = React.useState<ChainStep[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState<Set<number>>(new Set());

  React.useEffect(() => {
    let alive = true;
    api
      .findingChainDetail(findingId)
      .then((list) => {
        if (alive) setSteps(list);
      })
      .catch(() => {
        // 无链路时保持空态。
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [findingId]);

  const toggle = React.useCallback((id: number) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const totalActions = React.useMemo(() => steps.reduce((sum, s) => sum + s.actions.length, 0), [steps]);

  if (!loaded) {
    return (
      <div className="flex items-center gap-2 px-2 py-3 text-muted-foreground text-xs">
        <Loader2Icon className="size-3.5 animate-spin" />
        加载细化链路…
      </div>
    );
  }
  if (steps.length === 0) {
    return <p className="px-2 py-3 text-muted-foreground text-xs">该漏洞没有可还原的探索链路。</p>;
  }

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2 px-2 pb-1.5 text-[10px] text-muted-foreground">
        <span className="tabular-nums">{steps.length} 个链路节点</span>
        <span className="text-border">·</span>
        <span className="tabular-nums">{totalActions} 条执行动作</span>
        <span className="ml-auto">点节点展开命令 · 点命令看输出</span>
      </div>
      {steps.map((step) => (
        <StepRow key={step.node_id} step={step} collapsed={collapsed} onToggle={toggle} />
      ))}
    </div>
  );
}
