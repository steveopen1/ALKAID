/**
 * page.tsx：审计日志页——仅渲染 AuditRecords 组件。
 * 主要函数/类型：
 *   - AuditPage：默认导出页组件
 */
import { AuditRecords } from "@/components/audit-records";

export default function AuditPage() {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {/* 页面的视觉标题在 AuditRecords 内部，这里补 sr-only h1 让文档大纲
          与屏幕阅读器有落点（与 chat / tasks / workspace 的处理一致）。 */}
      <h1 className="sr-only">审计日志</h1>
      <AuditRecords />
    </div>
  );
}
