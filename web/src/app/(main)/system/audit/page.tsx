/**
 * page.tsx：审计日志页——仅渲染 AuditRecords 组件。
 * 主要函数/类型：
 *   - AuditPage：默认导出页组件
 *
 * 意图审批已独立为侧边栏入口 /system/intent-reviews（不再挤在本页 tab 里）。
 */
import { AuditRecords } from "@/components/audit-records";
import { PageHeader } from "@/components/page-header";

export default function AuditPage() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <PageHeader title="审计日志" description="登录与关键操作留痕 · 按动作与时间回溯" />
      <AuditRecords />
    </div>
  );
}
