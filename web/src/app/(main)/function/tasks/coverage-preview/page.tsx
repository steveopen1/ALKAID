/**
 * coverage-preview/page.tsx：覆盖图 tab 的 5 个重构方案预览页。
 *
 * 用法：/function/tasks/coverage-preview?id=<taskId>
 * 五个方案使用同一份真实数据并排展示，选定后再把对应组件接进覆盖图 tab。
 */
"use client";

import * as React from "react";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { ArrowLeftIcon, SparklesIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { COVERAGE_VARIANTS, useCoverageData } from "@/components/coverage-variants";

export default function CoveragePreviewPage() {
  const params = useSearchParams();
  const taskId = params.get("id") ?? "";
  const { data, loading, error } = useCoverageData(taskId);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b bg-background/95 px-4 py-3 backdrop-blur lg:px-6">
        <Button asChild variant="ghost" size="icon" className="size-7">
          <Link href={`/function/tasks/detail?id=${encodeURIComponent(taskId)}&tab=coverage`}>
            <ArrowLeftIcon />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-sm font-semibold">
            <SparklesIcon className="size-4 text-violet-500" />
            覆盖图重构 · 5 个方案预览
          </h1>
          <p className="truncate text-xs text-muted-foreground">
            任务 #{taskId} · 同一份数据（{data ? `${data.total} 个范围内资产、已测 ${data.tested}` : "读取中"}）
            · 选定后把对应组件接进覆盖图 tab
          </p>
        </div>
        {data ? (
          <Badge variant="outline" className="tabular-nums">
            当前覆盖率 {Math.round(data.pct * 100)}%
          </Badge>
        ) : null}
      </header>

      <div className="flex flex-col gap-4 px-4 pb-8 lg:px-6">
        {error ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            {error}
          </div>
        ) : null}
        {!taskId ? (
          <div className="rounded-lg border px-3 py-6 text-center text-sm text-muted-foreground">
            缺少任务参数：请从任务详情页的「覆盖图 → 方案预览」进入，或手动访问
            <code className="mx-1 rounded bg-muted px-1">?id=&lt;taskId&gt;</code>
          </div>
        ) : null}
        {COVERAGE_VARIANTS.map((v) => {
          const Comp = v.Comp;
          return (
            <Card key={v.id} className="overflow-hidden">
              <CardHeader className="border-b bg-muted/20 py-3">
                <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-foreground text-[11px] font-bold text-background">
                    {v.id}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">{v.name}</div>
                    <div className="text-xs text-muted-foreground">{v.oneLiner}</div>
                  </div>
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    适合：{v.fit}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="py-5">
                {data ? <Comp agg={data} /> : loading ? <Skeleton className="h-64 w-full" /> : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
