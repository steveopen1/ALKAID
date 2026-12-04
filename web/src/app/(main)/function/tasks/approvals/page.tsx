/**
 * page.tsx：任务管理 → 审批记录。
 *
 * 为什么挂在 /function/tasks/approvals 而不是继续用 /system/intercept/approvals：
 * 审批的对象就是任务的执行动作，把它放在任务管理的路由下，侧栏高亮、面包屑、
 * 返回路径都在同一个模块里，不会出现"从任务管理点进去、侧栏却高亮到系统"的割裂。
 *
 * 原 /system/intercept/approvals 仍然保留（老书签/深链可用）。
 */
import { ApprovalRecords } from "@/components/approval-records";

export default function TaskApprovalsPage() {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <ApprovalRecords />
    </div>
  );
}
