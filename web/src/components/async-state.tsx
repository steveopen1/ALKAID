/**
 * async-state.tsx：区块级异步四态（loading / error / empty / filtered-empty）。
 *
 * 为什么要有：同类页面各自手写加载态 —— 有的 Skeleton、有的 spinner、有的
 * 直接空白，空状态也不区分「真的没有数据」和「筛没了」。用户在不同模块之间
 * 切换时会觉得不是同一个产品。
 *
 * 用法：
 *   <AsyncState
 *     loading={loading} error={error} empty={rows.length === 0}
 *     filtered={hasFilters} onClearFilters={clearFilters}
 *     onRetry={load} skeleton={<TableSkeleton rows={8} />}
 *   >
 *     <Table ... />
 *   </AsyncState>
 *
 * 约束：只负责「该显示哪个态」，不接管数据请求；children 只在 ready 时渲染。
 */
"use client";

import * as React from "react";

import { InboxIcon, Loader2Icon, SearchXIcon } from "lucide-react";

import { InlineError } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function AsyncState({
  loading,
  error,
  empty,
  filtered = false,
  skeleton,
  loadingLabel = "加载中…",
  emptyTitle = "暂无数据",
  emptyHint,
  filteredTitle = "当前筛选条件下没有结果",
  filteredHint = "试试放宽筛选或清除全部条件。",
  onClearFilters,
  errorMessage,
  onRetry,
  children,
  className,
  minHeight = 160,
}: {
  loading?: boolean;
  error?: string | null;
  empty?: boolean;
  /** true 表示列表为空是筛选导致的（空状态文案与「去清除筛选」按钮不同）。 */
  filtered?: boolean;
  skeleton?: React.ReactNode;
  loadingLabel?: string;
  emptyTitle?: string;
  emptyHint?: React.ReactNode;
  filteredTitle?: string;
  filteredHint?: React.ReactNode;
  onClearFilters?: () => void;
  errorMessage?: string | null;
  onRetry?: () => void;
  children: React.ReactNode;
  className?: string;
  minHeight?: number;
}) {
  if (loading) {
    return (
      <div className={cn("flex w-full flex-col", className)}>
        {skeleton ?? (
          <div
            className="text-muted-foreground flex items-center justify-center gap-2 text-xs"
            style={{ minHeight }}
            role="status"
            aria-live="polite"
          >
            <Loader2Icon className="size-4 animate-spin" />
            {loadingLabel}
          </div>
        )}
      </div>
    );
  }

  if (error) {
    return (
      <div className={cn("w-full", className)}>
        <InlineError message={errorMessage ?? error} onRetry={onRetry} />
      </div>
    );
  }

  if (empty) {
    return (
      <div
        className={cn(
          "text-muted-foreground flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center",
          className,
        )}
        style={{ minHeight }}
      >
        <span className="bg-muted/60 flex size-9 items-center justify-center rounded-full">
          {filtered ? <SearchXIcon className="size-4" /> : <InboxIcon className="size-4" />}
        </span>
        <div className="text-foreground text-sm font-medium">{filtered ? filteredTitle : emptyTitle}</div>
        <div className="max-w-sm text-xs">
          {filtered ? filteredHint : (emptyHint ?? "数据产生后会自动出现在这里。")}
        </div>
        {filtered && onClearFilters ? (
          <Button size="xs" variant="outline" className="mt-1" onClick={onClearFilters}>
            清除筛选
          </Button>
        ) : null}
      </div>
    );
  }

  return <>{children}</>;
}

/**
 * TableSkeleton：列表页通用的骨架行。
 * 不追求和真实表格逐列对齐 —— 那会在列数不同的页面里显得错位；
 * 统一行高 + 渐变色块已经足够表达「正在加载」。
 */
export function TableSkeleton({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5 p-2", className)} aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="bg-muted/60 h-8 animate-pulse rounded-md" style={{ opacity: 1 - i * 0.08 }} />
      ))}
    </div>
  );
}
