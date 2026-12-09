/**
 * intercept-tab.tsx：任务页「拦截审批」面板，含两个子 tab。
 * 主要函数/类型：
 *   - InterceptTab：拦截审批记录 + 意图审批记录（按 taskId 过滤）
 *
 * 意图审批记录放在这里而不是另开一级 tab：两者都是「这个任务里被拦下来等人看的东西」，
 * 用户的查询动作是连着的（先看工具拦截、再看意图为什么被驳回）。
 */
"use client";

import * as React from "react";

import { ApprovalRecords } from "@/components/approval-records";
import { IntentReviewRecords } from "@/components/intent-review-records";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function InterceptTab({ taskId }: { taskId: string }) {
  const [tab, setTab] = React.useState("intercept");
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabsList className="w-fit">
          <TabsTrigger value="intercept">拦截审批</TabsTrigger>
          <TabsTrigger value="intent">意图审批记录</TabsTrigger>
        </TabsList>
        <TabsContent value="intercept" className="mt-3 flex min-h-0 min-w-0 flex-1 flex-col">
          <ApprovalRecords key={taskId} taskId={taskId} />
        </TabsContent>
        <TabsContent value="intent" className="mt-3 flex min-h-0 min-w-0 flex-1 flex-col">
          <IntentReviewRecords taskId={taskId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
