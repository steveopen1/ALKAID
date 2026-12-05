/**
 * conversation-title.ts：对话标题的展示清洗。
 *
 * 工具触发的自动会话，历史标题是「工具触发 · report_finding · task#17」——
 * 工具键与 task# 都是内部写法，对话列表里会连续出现几十条同样的调试串。
 * 新会话已由后端生成「自动会话 · 漏洞上报 · 任务 #17」；这里兼容旧数据，
 * 把两种形态都归一成同一套产品语言。
 */

const TOOL_LABELS: Record<string, string> = {
  report_finding: "漏洞上报",
  record_fact: "事实记录",
  update_goal: "目标更新",
  spawn_task: "子任务",
  send_planner_hint: "策略提示",
  run_tool: "工具执行",
  http_replay: "请求重放",
};

function toolLabel(key: string): string {
  return TOOL_LABELS[key] ?? key.replace(/_/g, " ");
}

export function formatConversationTitle(raw?: string | null): string {
  const t = (raw ?? "").trim();
  if (!t) return "新对话";

  // 旧格式：工具触发 · <tool_key> · task#<id>
  let m = t.match(/^工具触发\s*·\s*([^·]+?)\s*·\s*task#(\d+)$/i);
  if (m) return `${toolLabel(m[1].trim())} · 任务 #${m[2]}`;

  // 新格式已经是产品语言，但工具键可能仍带下划线：统一走一遍映射。
  m = t.match(/^自动会话\s*·\s*([^·]+?)\s*·\s*任务\s*#(\d+)$/);
  if (m) return `自动会话 · ${toolLabel(m[1].trim())} · 任务 #${m[2]}`;

  return t;
}
