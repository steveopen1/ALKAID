/**
 * page.tsx：意图审批页（侧边栏一级入口）——意图研判与处置的全局留痕。
 * 主要函数/类型：
 *   - IntentReviewsPage：默认导出页组件
 *
 * 从「安全审计」的 tab 提到侧边栏独立入口：审计日志回答「谁做了什么」，
 * 意图审批回答「哪条意图因为什么被放行/驳回、后来跑完没有」，是两套查询习惯，
 * 藏在别人的 tab 里既不好找、也没法单独加书签。
 */
import { IntentReviewRecords } from "@/components/intent-review-records";
import { PageHeader } from "@/components/page-header";

export default function IntentReviewsPage() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <PageHeader
        title="意图审批"
        description="意图研判与处置留痕 · 通过/驳回理由、风险提示与执行结果可追溯"
      />
      <IntentReviewRecords />
    </div>
  );
}
