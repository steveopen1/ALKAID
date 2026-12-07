/**
 * finding-attack-tree.tsx：漏洞攻击链路的「思维导图」视图。
 *
 * 为什么不用现有链路图画布：
 *   画布适合看全局拓扑，但在抽屉这种窄容器里节点会挤成一团；
 *   复盘要读的是「从起点一路分叉到漏洞」的层次关系，横向缩进的树更清楚。
 *
 * 数据直接复用 api.findingLineage 的 nodes/edges（与链路图 Tab 同源），
 * 因此不需要新的后端接口。
 */
"use client";

import * as React from "react";

import { ChevronRightIcon, Loader2Icon } from "lucide-react";

import { api } from "@/lib/api";
import type { Edge, TaskNode } from "@/lib/types";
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

function kindOf(node: TaskNode): Kind {
  if (node.type === "fact" && node.state === "origin") return "begin";
  return (node.type as Kind) ?? "fact";
}

function summaryOf(node: TaskNode): string {
  const raw = node.payload ?? "";
  if (!raw) return `节点 #${node.id}`;
  try {
    const p = JSON.parse(raw) as Record<string, unknown>;
    const text = (p.summary as string) || (p.text as string) || (p.reason as string) || (p.title as string) || "";
    if (text) return text;
  } catch {
    // payload 不是 JSON：直接用原文
  }
  return raw.trim();
}

type TreeNode = {
  node: TaskNode;
  children: TreeNode[];
  /** 从根到这里的深度，用于缩进与连接线。 */
  depth: number;
};

/** buildTree 把有向边折叠成树。图里可能有环/多父节点，这里以「首次到达」为准。 */
function buildTree(nodes: TaskNode[], edges: Edge[]): TreeNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const childrenOf = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const e of edges) {
    if (!byId.has(e.src) || !byId.has(e.dst)) continue;
    const list = childrenOf.get(e.src) ?? [];
    if (!list.includes(e.dst)) list.push(e.dst);
    childrenOf.set(e.src, list);
    hasParent.add(e.dst);
  }
  const seen = new Set<string>();
  const build = (id: string, depth: number): TreeNode | null => {
    const node = byId.get(id);
    if (!node || seen.has(id)) return null;
    seen.add(id);
    const children = (childrenOf.get(id) ?? [])
      .map((child) => build(child, depth + 1))
      .filter((item): item is TreeNode => item !== null);
    return { node, children, depth };
  };
  const roots = nodes.filter((n) => !hasParent.has(n.id)).map((n) => n.id);
  const rootsToUse = roots.length > 0 ? roots : nodes.slice(0, 1).map((n) => n.id);
  return rootsToUse.map((id) => build(id, 0)).filter((item): item is TreeNode => item !== null);
}

function TreeRow({
  item,
  collapsed,
  onToggle,
}: {
  item: TreeNode;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
}) {
  const kind = kindOf(item.node);
  const meta = KIND_META[kind];
  const hasChildren = item.children.length > 0;
  const isCollapsed = collapsed.has(item.node.id);
  const summary = summaryOf(item.node);

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => hasChildren && onToggle(item.node.id)}
        className={cn(
          "group flex min-w-0 items-start gap-1.5 rounded-md py-1 pr-2 text-left transition-colors",
          hasChildren ? "hover:bg-accent/40" : "cursor-default",
        )}
        style={{ paddingLeft: 4 + item.depth * 16 }}
      >
        <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
          {hasChildren ? (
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
          <span className="line-clamp-2">{summary}</span>
        </span>
        <span className="mt-0.5 shrink-0 font-mono text-[10px] text-muted-foreground/60 tabular-nums">
          #{item.node.id}
        </span>
      </button>
      {!isCollapsed && hasChildren && (
        <div className="relative">
          {/* 竖向连接线：只画在当前分支范围内，形成缩进树 */}
          <span
            className="absolute top-0 bottom-1 w-px bg-border/60"
            style={{ left: 10 + item.depth * 16 }}
            aria-hidden="true"
          />
          {item.children.map((child) => (
            <TreeRow key={child.node.id} item={child} collapsed={collapsed} onToggle={onToggle} />
          ))}
        </div>
      )}
    </div>
  );
}

export function FindingAttackTree({ findingId }: { findingId: string }) {
  const [nodes, setNodes] = React.useState<TaskNode[]>([]);
  const [edges, setEdges] = React.useState<Edge[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());

  React.useEffect(() => {
    let alive = true;
    api
      .findingLineage(findingId)
      .then((g) => {
        if (!alive) return;
        setNodes(g.nodes ?? []);
        setEdges(g.edges ?? []);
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

  const tree = React.useMemo(() => buildTree(nodes, edges), [nodes, edges]);

  const toggle = React.useCallback((id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  if (!loaded) {
    return (
      <div className="flex items-center gap-2 px-2 py-3 text-muted-foreground text-xs">
        <Loader2Icon className="size-3.5 animate-spin" />
        加载攻击链路…
      </div>
    );
  }
  if (tree.length === 0) {
    return <p className="px-2 py-3 text-muted-foreground text-xs">该漏洞没有可还原的探索链路。</p>;
  }

  return (
    <div className="flex flex-col gap-0.5">
      {tree.map((item) => (
        <TreeRow key={item.node.id} item={item} collapsed={collapsed} onToggle={toggle} />
      ))}
    </div>
  );
}
