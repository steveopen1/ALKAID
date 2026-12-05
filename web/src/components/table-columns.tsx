/**
 * table-columns.tsx：大表的列显隐 + 列宽拖拽。
 *
 * 为什么需要：审计/流量/工具执行是安全团队每天盯的表。不同角色关心的列不同
 * （审计看来源 IP，流量看状态码，工具执行看输入），固定列等于替用户做决定。
 * 列宽同理 —— 长 URL/命令行会把关键列挤没。
 *
 * 约束：
 *  - 列宽只在 `table-layout: fixed` 下才真正可控，调用方需要给 <Table> 传
 *    style={{ tableLayout: "fixed", minWidth }}。
 *  - 配置按表名存 localStorage（与保存视图同一套单机语义）。
 *  - 至少保留一列可见，避免用户把所有列关掉后无从恢复。
 */
"use client";

import * as React from "react";

import { Columns3Icon, RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type TableColumn = {
  key: string;
  label: string;
  /** 默认宽度（px）。所有列宽之和即表格 minWidth。 */
  width: number;
  min?: number;
};

type Stored = { widths: Record<string, number>; hidden: string[] };

function load(key: string, defaults: TableColumn[]): Stored {
  const base: Stored = {
    widths: Object.fromEntries(defaults.map((c) => [c.key, c.width])),
    hidden: [],
  };
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Stored>;
    const widths = { ...base.widths };
    for (const c of defaults) {
      const w = parsed.widths?.[c.key];
      if (typeof w === "number" && Number.isFinite(w) && w >= (c.min ?? 48)) widths[c.key] = w;
    }
    const known = new Set(defaults.map((c) => c.key));
    const hidden = (parsed.hidden ?? []).filter((k) => known.has(k));
    // 全隐藏会让表格变成空壳：回退为全部可见。
    return { widths, hidden: hidden.length >= defaults.length ? [] : hidden };
  } catch {
    return base;
  }
}

export function useTableColumns(storeKey: string, defaults: TableColumn[]) {
  const [widths, setWidths] = React.useState<Record<string, number>>(() =>
    Object.fromEntries(defaults.map((c) => [c.key, c.width])),
  );
  const [hidden, setHidden] = React.useState<Set<string>>(new Set());
  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    const st = load(storeKey, defaults);
    setWidths(st.widths);
    setHidden(new Set(st.hidden));
    setLoaded(true);
  }, [storeKey]); // defaults 是模块级常量，不随渲染变化

  React.useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(storeKey, JSON.stringify({ widths, hidden: [...hidden] }));
    } catch {
      // 隐私模式：本次会话内有效即可。
    }
  }, [loaded, storeKey, widths, hidden]);

  const visible = defaults.filter((c) => !hidden.has(c.key));
  const totalWidth = visible.reduce((sum, c) => sum + (widths[c.key] ?? c.width), 0);

  const toggle = React.useCallback((key: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      // 最后一列不允许隐藏。
      if (next.size >= defaults.length) return prev;
      return next;
    });
  }, [defaults.length]);

  const reset = React.useCallback(() => {
    setWidths(Object.fromEntries(defaults.map((c) => [c.key, c.width])));
    setHidden(new Set());
  }, [defaults]);

  const startResize = React.useCallback(
    (key: string) => (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const col = defaults.find((c) => c.key === key);
      if (!col) return;
      const startX = e.clientX;
      const startW = widths[key] ?? col.width;
      const min = col.min ?? 56;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const move = (ev: PointerEvent) => {
        const next = Math.max(min, Math.min(1200, startW + ev.clientX - startX));
        setWidths((prev) => ({ ...prev, [key]: next }));
      };
      const up = () => {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
    },
    [defaults, widths],
  );

  return { widths, visible, hidden, toggle, reset, startResize, totalWidth, loaded };
}

/** 列显隐下拉。放在表格工具栏里。 */
export function ColumnPicker({
  columns,
  hidden,
  onToggle,
  onReset,
}: {
  columns: TableColumn[];
  hidden: Set<string>;
  onToggle: (key: string) => void;
  onReset: () => void;
}) {
  const visibleCount = columns.length - hidden.size;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <Columns3Icon className="size-3.5" />
          列
          <span className="text-muted-foreground tabular-nums">
            {visibleCount}/{columns.length}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuLabel className="text-xs">显示列</DropdownMenuLabel>
        {columns.map((c) => (
          <DropdownMenuCheckboxItem
            key={c.key}
            checked={!hidden.has(c.key)}
            onCheckedChange={() => onToggle(c.key)}
            onSelect={(e) => e.preventDefault()}
          >
            {c.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onReset} className="gap-2">
          <RotateCcwIcon className="size-3.5" />
          恢复默认列宽与显示
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 右边缘拖拽手柄。ResizableTh 与 SortableHead 共用。 */
export function ResizeHandle({
  column,
  onResizeStart,
}: {
  column: TableColumn;
  onResizeStart: (e: React.PointerEvent) => void;
}) {
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`调整「${column.label}」列宽`}
      tabIndex={-1}
      onPointerDown={onResizeStart}
      className="hover:bg-primary/40 active:bg-primary/60 absolute top-0 right-0 z-10 h-full w-1.5 cursor-col-resize touch-none"
    />
  );
}

/** 带右边缘拖拽手柄的表头单元格。 */
export function ResizableTh({
  column,
  width,
  onResizeStart,
  className,
  children,
  style,
}: {
  column: TableColumn;
  width: number;
  onResizeStart: (e: React.PointerEvent) => void;
  className?: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "text-foreground relative h-10 px-2 text-left align-middle font-medium whitespace-nowrap",
        className,
      )}
      style={{ width, minWidth: column.min ?? 56, ...style }}
    >
      {children}
      <ResizeHandle column={column} onResizeStart={onResizeStart} />
    </th>
  );
}
