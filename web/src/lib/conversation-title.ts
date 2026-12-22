/**
 * conversation-title.ts：对话标题的展示清洗。
 *
 * 工具触发的自动会话，历史标题是「工具触发 · report_finding · task#17」——
 * 工具键、task#、finding# 与数据库主键都是内部写法，不该出现在用户界面上。
 * 这里只清洗已知的系统标题模板：保留可读的产品语言，去掉编号；用户自己写的
 * 标题原样返回。内部 API 和数据库仍保留原始标题，不影响排序、检索与关联。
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
  let m = t.match(/^工具触发\s*·\s*([^·]+?)\s*·\s*task#\d+$/i);
  if (m) return `自动会话 · ${toolLabel(m[1].trim())}`;

  // 新格式已经是产品语言，但工具键可能仍带下划线：统一走一遍映射。
  m = t.match(/^自动会话\s*·\s*([^·]+?)\s*·\s*任务\s*#\d+$/);
  if (m) return `自动会话 · ${toolLabel(m[1].trim())}`;

  // 漏洞报告撰写 / 报告生成：不同版本曾用「报告撰写 · 漏洞 #N」与
  // 「漏洞报告 · finding#N」，展示时统一成产品语言。
  if (/^报告撰写\s*·\s*漏洞\s*#\d+$/.test(t)) return "报告撰写";
  if (/^漏洞报告\s*·\s*finding#\d+$/i.test(t)) return "漏洞报告";
  if (/^漏洞整理\s*·\s*task#\d+$/i.test(t)) return "漏洞整理";
  if (/^planner finding 派发\s*·\s*task#\d+\s*·\s*finding#\d+$/i.test(t)) return "自动会话 · 漏洞派发";

  // 合并触发 · task#N · 2 条 → 合并触发 · 2 条
  m = t.match(/^合并触发\s*·\s*task#\d+\s*·\s*(\d+)\s*条$/i);
  if (m) return `合并触发 · ${m[1]} 条`;

  // 这些自动会话标题以内部业务编号开头，编号后才是可读主题。
  m = t.match(/^攻击现场还原\s*#\d+\s*·\s*(.+)$/);
  if (m) return `攻击现场还原 · ${m[1].trim()}`;
  m = t.match(/^复测\s*#\d+\s*·\s*(.+)$/);
  if (m) return `复测 · ${m[1].trim()}`;
  m = t.match(/^漏洞\s*#\d+\s*·\s*(.+)$/);
  if (m) return `漏洞 · ${m[1].trim()}`;

  return t;
}
