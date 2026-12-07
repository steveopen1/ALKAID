/**
 * finding-chain-graph.tsx：细化攻击链路图（带命令的节点）。
 *
 * 与「链路图」Tab 的区别：
 *   - 链路图：只画节点与关系，节点卡片里是节点摘要；
 *   - 这里：同一个画布，但每个节点卡片里直接列出「这一步执行了什么命令」，
 *     命令可展开看输出。读者不用点开节点详情，就能顺着图把整条攻击链读一遍。
 *
 * 复用 @xyflow/react（与链路图同库），保证交互一致（拖拽/缩放/小地图）。
 */
"use client";

import * as React from "react";

import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Node as RFNode,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import {
  Bug,
  Compass,
  Flag,
  Layers,
  Lightbulb,
  type LucideIcon,
  Target,
  Terminal as TerminalIcon,
  Wrench as WrenchIcon,
} from "lucide-react";

import { api } from "@/lib/api";
import type { ChainAction, ChainStep } from "@/lib/types";
import { cn } from "@/lib/utils";

type Kind = "begin" | "goal" | "intent" | "fact" | "finding" | "hint" | "digest";

const KIND_META: Record<Kind, { label: string; icon: LucideIcon; iconBg: string; ring: string }> = {
  begin: { label: "起点", icon: Flag, iconBg: "bg-slate-500", ring: "ring-slate-400/40" },
  goal: { label: "目标", icon: Target, iconBg: "bg-emerald-600", ring: "ring-emerald-400/40" },
  intent: { label: "意图", icon: Compass, iconBg: "bg-sky-600", ring: "ring-sky-400/40" },
  fact: { label: "事实", icon: Lightbulb, iconBg: "bg-amber-600", ring: "ring-amber-400/40" },
  finding: { label: "漏洞", icon: Bug, iconBg: "bg-rose-600", ring: "ring-rose-400/40" },
  hint: { label: "提示", icon: Lightbulb, iconBg: "bg-violet-600", ring: "ring-violet-400/40" },
  digest: { label: "压缩", icon: Layers, iconBg: "bg-teal-600", ring: "ring-teal-400/40" },
};

function kindOf(step: ChainStep): Kind {
  if (step.node_type === "fact" && step.node_state === "origin") return "begin";
  return (step.node_type as Kind) ?? "fact";
}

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

const NODE_W = 340;

type ChainNodeData = { step: ChainStep };
type ChainRFNode = RFNode<ChainNodeData, "chain">;

function ActionLine({ action }: { action: ChainAction }) {
  const [open, setOpen] = React.useState(false);
  const cmd = commandPreview(action.command);
  const out = action.output.trim();
  const Icon = action.tool === "Bash" ? TerminalIcon : WrenchIcon;
  return (
    <div className="min-w-0 border-t border-border/40 first:border-t-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (out) setOpen((v) => !v);
        }}
        className="nodrag flex w-full min-w-0 items-start gap-1 py-1 text-left hover:bg-accent/40"
      >
        <Icon
          className={cn("mt-0.5 size-2.5 shrink-0", action.is_error ? "text-rose-400" : "text-muted-foreground/70")}
        />
        <span className="shrink-0 font-mono text-[9px] text-muted-foreground">{action.tool || action.kind}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[9px] text-foreground/70" title={cmd}>
          {cmd || "（无命令）"}
        </span>
        {action.is_error && <span className="shrink-0 text-[8px] text-rose-400">✕</span>}
      </button>
      {open && out && (
        <pre className="nodrag nowheel mb-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted/60 p-1.5 font-mono text-[9px] leading-relaxed [overflow-wrap:anywhere]">
          {out}
        </pre>
      )}
    </div>
  );
}

function ChainNode({ data }: { data: ChainNodeData }) {
  const { step } = data;
  const kind = kindOf(step);
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  const shown = step.actions.slice(0, 5);
  const rest = step.actions.length - shown.length;

  return (
    <div
      className={cn(
        "rounded-xl border bg-white shadow-sm transition-shadow hover:shadow-lg dark:bg-popover",
        "border-black/[0.07] dark:border-white/10",
        kind === "finding" && "ring-2",
        meta.ring,
      )}
      style={{ width: NODE_W }}
    >
      <Handle type="target" position={Position.Left} className="!size-1.5 !border-0 !bg-neutral-400 opacity-0" />
      <div className="flex items-center gap-1.5 px-2.5 pt-2 pb-1">
        <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-md", meta.iconBg)}>
          <Icon className="size-3 text-white" />
        </span>
        <span className="grow truncate font-semibold text-[12px] text-neutral-700 dark:text-neutral-100">
          {meta.label}
        </span>
        {step.actions.length > 0 && (
          <span className="shrink-0 rounded bg-muted px-1 text-[9px] text-muted-foreground tabular-nums">
            {step.actions.length} 步
          </span>
        )}
        <span className="shrink-0 font-mono text-[9px] text-muted-foreground/60">#{step.node_id}</span>
      </div>
      <div className="line-clamp-3 px-2.5 pb-1.5 text-[11px] leading-snug text-neutral-500 dark:text-neutral-400">
        {step.summary || meta.label}
      </div>
      {shown.length > 0 && (
        <div className="border-t border-border/40 px-2.5 pb-1.5">
          {shown.map((action) => (
            <ActionLine key={action.id} action={action} />
          ))}
          {rest > 0 && <div className="pt-1 text-[9px] text-muted-foreground">…还有 {rest} 条命令</div>}
        </div>
      )}
    </div>
  );
}

const nodeTypes = { chain: ChainNode };

const COL_W = 400;

/** 节点高度随命令条数变化：按实际高度累加，避免同层节点互相压住。 */
function nodeHeight(step: ChainStep): number {
  const shown = Math.min(step.actions.length, 5);
  return 74 + shown * 18 + (step.actions.length > 5 ? 14 : 0);
}

/** 按 depth 分列、同层纵向排布；链路本身就是分层的，不需要再算最长路径。 */
function layout(steps: ChainStep[]): Map<number, { x: number; y: number }> {
  const cursor = new Map<number, number>();
  const pos = new Map<number, { x: number; y: number }>();
  for (const step of steps) {
    const y = cursor.get(step.depth) ?? 0;
    pos.set(step.node_id, { x: step.depth * COL_W, y });
    cursor.set(step.depth, y + nodeHeight(step) + 24);
  }
  return pos;
}

function ChainGraphInner({ steps }: { steps: ChainStep[] }) {
  const positions = React.useMemo(() => layout(steps), [steps]);

  const rfNodes = React.useMemo<ChainRFNode[]>(
    () =>
      steps.map((step) => ({
        id: String(step.node_id),
        type: "chain" as const,
        position: positions.get(step.node_id) ?? { x: 0, y: 0 },
        data: { step },
        draggable: true,
      })),
    [steps, positions],
  );

  // 边：同节点之间用 depth 推断（后端只给了层级，没给父子对）。
  // 这里按「上一个 depth 里离得最近的节点」连线，保证视觉上是连续链路。
  const rfEdges = React.useMemo(() => {
    const byDepth = new Map<number, ChainStep[]>();
    for (const step of steps) {
      const list = byDepth.get(step.depth) ?? [];
      list.push(step);
      byDepth.set(step.depth, list);
    }
    const out: {
      id: string;
      source: string;
      target: string;
      animated: boolean;
      style: { stroke: string; strokeWidth: number };
    }[] = [];
    const depths = [...byDepth.keys()].sort((a, b) => a - b);
    for (let i = 1; i < depths.length; i++) {
      const prev = byDepth.get(depths[i - 1]) ?? [];
      const cur = byDepth.get(depths[i]) ?? [];
      cur.forEach((child, idx) => {
        const parent = prev[Math.min(idx, prev.length - 1)];
        if (!parent) return;
        out.push({
          id: `${parent.node_id}-${child.node_id}`,
          source: String(parent.node_id),
          target: String(child.node_id),
          animated: false,
          style: { stroke: "rgba(148,163,184,0.45)", strokeWidth: 1.5 },
        });
      });
    }
    return out;
  }, [steps]);

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      nodeTypes={nodeTypes}
      // 链路通常是 6+ 列 × 20 节点，fitView 会把整张图缩到看不清。
      // 默认给一个可读的缩放（0.65）从左上开始，用户可拖拽/缩放，Controls 里有「适应画布」。
      defaultViewport={{ x: 16, y: 16, zoom: 0.65 }}
      minZoom={0.15}
      maxZoom={1.4}
      proOptions={{ hideAttribution: true }}
      onlyRenderVisibleElements
      className="!bg-[#f0f2f7] dark:!bg-card"
    >
      <Background
        variant={BackgroundVariant.Dots}
        gap={16}
        size={1}
        className="text-neutral-400/50 dark:text-neutral-700/60"
      />
      <Controls
        showInteractive={false}
        className="!overflow-hidden !rounded-lg !border !border-border !bg-card !shadow-sm [&>button]:!border-border [&>button]:!bg-card [&>button]:!text-muted-foreground [&>button:hover]:!bg-accent"
      />
      <MiniMap
        pannable
        zoomable
        className="!rounded-lg !border !border-border !bg-card/95"
        maskColor="rgba(10,16,27,0.55)"
        nodeColor={(n) => {
          const step = (n.data as ChainNodeData).step;
          if (step.node_type === "finding") return "#f43f5e";
          if (step.node_type === "intent") return "#0ea5e9";
          if (step.node_type === "fact") return "#f59e0b";
          return "#64748b";
        }}
      />
    </ReactFlow>
  );
}

export function FindingChainGraph({ findingId }: { findingId: string }) {
  const [steps, setSteps] = React.useState<ChainStep[]>([]);
  const [loaded, setLoaded] = React.useState(false);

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

  if (!loaded) {
    return <p className="p-4 text-muted-foreground text-xs">加载细化链路图…</p>;
  }
  if (steps.length === 0) {
    return <p className="p-4 text-muted-foreground text-xs">该漏洞没有可还原的探索链路。</p>;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 px-1 text-[10px] text-muted-foreground">
        <span className="tabular-nums">{steps.length} 个链路节点</span>
        <span className="text-border">·</span>
        <span className="tabular-nums">{steps.reduce((sum, s) => sum + s.actions.length, 0)} 条执行动作</span>
        <span className="ml-auto">滚轮缩放 · 拖拽平移 · 点命令看输出</span>
      </div>
      <div className="h-[62vh] min-h-[420px] w-full overflow-hidden rounded-lg border">
        <ReactFlowProvider>
          <ChainGraphInner steps={steps} />
        </ReactFlowProvider>
      </div>
    </div>
  );
}
