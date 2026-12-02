/**
 * sidebar-items.ts：侧边栏导航的分组与条目定义。
 * 主要函数/类型：
 *   - NavBadge / NavSubItem / NavMainLinkItem / NavMainParentItem / NavMainItem / NavGroup：导航条目类型层级
 *   - sidebarItems：侧边栏导航分组数据
 */
import {
  Activity,
  Ban,
  BellRing,
  Bot,
  Brain,
  Bug,
  CalendarClock,
  FileClock,
  FileText,
  FolderOpen,
  FolderSync,
  LayoutDashboard,
  LibraryBig,
  type LucideIcon,
  MessageSquare,
  Network,
  Plug,
  Radio,
  Repeat,
  ScrollText,
  Settings2,
  ShieldAlert,
  Sparkles,
  Target,
  Terminal,
  Wrench,
} from "lucide-react";

export type NavBadge = "new" | "soon";

export interface NavSubItem {
  id: string;
  title: string;
  url: string;
  icon?: LucideIcon;
  badge?: NavBadge;
  disabled?: boolean;
  newTab?: boolean;
}

interface NavItemBase {
  id: string;
  title: string;
  icon?: LucideIcon;
  badge?: NavBadge;
  disabled?: boolean;
  newTab?: boolean;
}

export interface NavMainLinkItem extends NavItemBase {
  url: string;
  subItems?: never;
}

export interface NavMainParentItem extends NavItemBase {
  subItems: NavSubItem[];
}

export type NavMainItem = NavMainLinkItem | NavMainParentItem;

export interface NavGroup {
  id: number;
  label?: string;
  items: NavMainItem[];
}

/**
 * 导航结构参照 CyberStrikeAI 的侧栏形态：
 *   分组标题（工作台 / 安全作业 / 能力中心 / 系统）
 *   + 可展开父项（资产管理、任务管理、流量分析、拦截规则）
 *   + 缩进子项。
 * 分组按"用户在做什么"切，而不是按代码模块切 —— 这是参考图的信息架构，
 * 好处是同类操作挨在一起（资产/资产同步、任务/计划任务、流量/重发）。
 */
export const sidebarItems: NavGroup[] = [
  {
    id: 1,
    label: "工作台",
    items: [
      { id: "dashboard", title: "仪表盘", url: "/dashboard", icon: LayoutDashboard },
      { id: "chat", title: "对话", url: "/chat", icon: MessageSquare },
    ],
  },
  {
    id: 2,
    label: "安全作业",
    items: [
      {
        id: "assets",
        title: "资产管理",
        icon: Network,
        subItems: [
          { id: "assets-list", title: "资产", url: "/function/assets" },
          { id: "sync", title: "资产同步", url: "/function/sync" },
        ],
      },
      { id: "findings", title: "发现", url: "/function/findings", icon: Bug },
      {
        id: "tasks-group",
        title: "任务管理",
        icon: Target,
        subItems: [
          { id: "tasks", title: "任务", url: "/function/tasks" },
          { id: "schedules", title: "计划任务", url: "/function/schedules" },
          // 审批的对象就是任务的执行动作，挂在任务管理下面
          { id: "approvals", title: "拦截审批", url: "/function/tasks/approvals" },
        ],
      },
      {
        id: "traffic-group",
        title: "流量分析",
        icon: Activity,
        subItems: [
          { id: "traffic", title: "流量", url: "/function/traffic" },
          { id: "repeater", title: "请求重发", url: "/function/repeater" },
        ],
      },
      { id: "commands", title: "工具执行", url: "/function/commands", icon: Terminal },
      { id: "reports", title: "报告管理", url: "/system/reports", icon: FileText },
      { id: "workspace", title: "工作空间", url: "/function/workspace", icon: FolderOpen },
    ],
  },
  {
    id: 3,
    label: "能力中心",
    items: [
      { id: "agents", title: "Agent", url: "/system/agents", icon: Bot },
      { id: "llm", title: "LLM", url: "/system/llm", icon: Brain },
      { id: "skills", title: "技能", url: "/system/skills", icon: Sparkles },
      { id: "mcp", title: "MCP", url: "/system/mcp", icon: Plug },
      { id: "knowledge", title: "知识库", url: "/system/knowledge", icon: LibraryBig },
      { id: "tools", title: "工具", url: "/system/tools", icon: Wrench },
    ],
  },
  {
    id: 4,
    label: "系统",
    items: [
      {
        id: "intercept-group",
        title: "拦截规则",
        icon: ShieldAlert,
        subItems: [
          { id: "intercept", title: "工具拦截", url: "/system/intercept" },
          { id: "asset-intercept", title: "资产拦截", url: "/system/intercept/assets" },
        ],
      },
      // 审批记录已并入「任务管理 → 审批记录」tab：审批的对象就是任务的执行动作，
      // 放在任务页里用户处置更快，侧栏不再保留重复入口。
      { id: "notify", title: "通知推送", url: "/system/notify", icon: BellRing },
      { id: "llm-records", title: "LLM 录制", url: "/function/llm-records", icon: Radio },
      { id: "logs", title: "日志", url: "/system/logs", icon: ScrollText },
      { id: "audit", title: "审计日志", url: "/system/audit", icon: FileClock },
      { id: "settings", title: "系统配置", url: "/system/settings", icon: Settings2 },
    ],
  },
];
