/**
 * page.tsx：安全审计页 —— 「审计日志」与「意图审批」两个视图。
 * 主要函数/类型：
 *   - AuditPage：默认导出页组件
 *
 * 意图审批单独成 tab 的原因：日志页是「谁做了什么」，意图审批是「哪条意图因为什么
 * 被放行/驳回、后来跑完没有」。两类问题的心智模型不同，混在一张表里两边都难查。
 */
"use client";

import * as React from "react";

import { AuditRecords } from "@/components/audit-records";
import { IntentReviewRecords } from "@/components/intent-review-records";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function AuditPage() {
  const [tab, setTab] = React.useState("logs");
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <PageHeader title="安全审计" description="登录与关键操作留痕 · 意图审批研判与处置可追溯" />
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabsList className="w-fit">
          <TabsTrigger value="logs">审计日志</TabsTrigger>
          <TabsTrigger value="intent">意图审批</TabsTrigger>
        </TabsList>
        <TabsContent value="logs" className="mt-3 flex min-h-0 min-w-0 flex-1 flex-col">
          <AuditRecords />
        </TabsContent>
        <TabsContent value="intent" className="mt-3 flex min-h-0 min-w-0 flex-1 flex-col">
          <IntentReviewRecords />
        </TabsContent>
      </Tabs>
    </div>
  );
}
