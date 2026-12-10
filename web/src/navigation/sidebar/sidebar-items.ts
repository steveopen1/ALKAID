/**
 * sidebar-items.ts：侧边栏导航的结构定义。
 *
 * 形态：整栏是一串**可折叠分栏**（点标题收起/展开），不再用静态分组标题
 * （"工作台/安全作业"那样的纯文字大类）。分栏本身即一级入口，展开后是模块；
 * 需要第三层的地方（拦截审批 → 拦截规则 → 工具拦截/资产拦截）也支持嵌套折叠。
 *
 * 主要函数/类型：
 *   - NavBadge / NavSubLinkItem / NavSubParentItem / NavSubEntry：二/三级条目
 *   - NavMainLinkItem / NavMainParentItem / NavMainItem / NavGroup：一级条目与分组容器
 *   - sidebarItems：导航数据
 */
import {
  Activity,
  Ban,
  BellRing,
  Bot,
  Brain,
  Bug,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  FileClock,
  FileText,
  FolderOpen,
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
  ShieldCheck,
  Sparkles,
  Target,
  Terminal,
  Wrench,
} from "lucide-react";

export type NavBadge = "new" | "soon";

/** 二级：可点击的叶子链接。 */
export interface NavSubLinkItem {
  id: string;
  title: string;
  url: string;
  icon?: LucideIcon;
  badge?: NavBadge;
  disabled?: boolean;
  newTab?: boolean;
}

/** 二级：可再折叠的父项（其子项为三级入口）。 */
export interface NavSubParentItem {
  id: string;
  title: string;
  icon?: LucideIcon;
  badge?: NavBadge;
  subItems: NavSubLinkItem[];
}

export type NavSubEntry = NavSubLinkItem | NavSubParentItem;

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
  subItems: NavSubEntry[];
}

export type NavMainItem = NavMainLinkItem | NavMainParentItem;

export interface NavGroup {
  id: number;
  label?: string;
  items: NavMainItem[];
}

/**
 * 导航结构：10 个可折叠分栏，覆盖全部模块且每个模块只出现一次。
 * 顺序按使用频率排（工作台 → 任务 → 交付 → 拦截审批 → 资产 → 流量 →
 * Agentruntime-review → 能力中心 → 审计 → 系统）。
 * 分组容器不带 label —— 分栏标题本身就是一级标题，避免多一层"大类"。
 */
export const sidebarItems: NavGroup[] = [
  {
    id: 1,
    items: [
      {
        id: "workbench-group",
        title: "工作台",
        icon: LayoutDashboard,
        subItems: [
          { id: "dashboard", title: "总览", url: "/dashboard", icon: LayoutDashboard },
          { id: "chat", title: "对话", url: "/chat", icon: MessageSquare },
        ],
      },
      {
        id: "task-group",
        title: "任务管理",
        icon: Target,
        subItems: [
          { id: "tasks", title: "任务", url: "/function/tasks", icon: Target },
          { id: "schedules", title: "计划任务", url: "/function/schedules", icon: CalendarClock },
        ],
      },
      {
        id: "delivery-group",
        title: "交付中心",
        icon: Bug,
        subItems: [
          { id: "findings", title: "发现", url: "/function/findings", icon: Bug },
          { id: "retests", title: "复测", url: "/function/retests", icon: ShieldCheck },
          { id: "reports", title: "报告", url: "/function/reports", icon: FileText },
        ],
      },
      {
        id: "approval-group",
        title: "拦截审批",
        icon: ClipboardList,
        subItems: [
          { id: "approvals", title: "审批记录", url: "/function/tasks/approvals", icon: ClipboardList },
          {
            id: "intercept-group",
            title: "拦截规则",
            icon: ShieldAlert,
            subItems: [
              { id: "intercept", title: "工具拦截", url: "/system/intercept", icon: ShieldAlert },
              { id: "asset-intercept", title: "资产拦截", url: "/system/intercept/assets", icon: Ban },
            ],
          },
        ],
      },
      {
        id: "assets-group",
        title: "资产管理",
        icon: Network,
        subItems: [{ id: "assets-list", title: "资产", url: "/function/assets", icon: Network }],
      },
      {
        id: "traffic-group",
        title: "流量分析",
        icon: Activity,
        subItems: [
          { id: "traffic", title: "流量", url: "/function/traffic", icon: Activity },
          { id: "repeater", title: "请求重发", url: "/function/repeater", icon: Repeat },
        ],
      },
      {
        id: "runtime-group",
        title: "Agent 运行时",
        icon: Terminal,
        subItems: [
          { id: "commands", title: "工具执行", url: "/function/commands", icon: Terminal },
          { id: "llm-records", title: "模型调用", url: "/function/llm-records", icon: Radio },
        ],
      },
      {
        id: "capability-group",
        title: "能力中心",
        icon: Bot,
        subItems: [
          { id: "agents", title: "Agent", url: "/system/agents", icon: Bot },
          { id: "llm", title: "模型服务", url: "/system/llm", icon: Brain },
          { id: "skills", title: "技能", url: "/system/skills", icon: Sparkles },
          { id: "mcp", title: "MCP 服务", url: "/system/mcp", icon: Plug },
          { id: "knowledge", title: "知识库", url: "/system/knowledge", icon: LibraryBig },
          { id: "tools", title: "工具", url: "/system/tools", icon: Wrench },
          { id: "workspace", title: "工作空间", url: "/function/workspace", icon: FolderOpen },
        ],
      },
      {
        id: "audit-group",
        title: "安全审计",
        icon: FileClock,
        subItems: [
          { id: "logs", title: "日志", url: "/system/logs", icon: ScrollText },
          { id: "audit", title: "审计日志", url: "/system/audit", icon: FileClock },
          { id: "intent-reviews", title: "意图审批", url: "/system/intent-reviews", icon: ClipboardCheck },
        ],
      },
      {
        id: "system-group",
        title: "系统",
        icon: Settings2,
        subItems: [
          { id: "notify", title: "通知推送", url: "/system/notify", icon: BellRing },
          { id: "settings", title: "系统配置", url: "/system/settings", icon: Settings2 },
        ],
      },
    ],
  },
];
