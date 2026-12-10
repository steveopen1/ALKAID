/**
 * global-nav.ts：顶部全局导航 + 各模块局部侧栏的配置。
 *
 * 形态（方案 01）：
 *   - 顶部只放 6 个全局模块：工作台 / 任务管理 / 资产与流量 / 引擎与能力 /
 *     交付中心 / 安全审计；
 *   - 进入模块后，左侧才出现该模块的局部侧栏（任务 / 计划任务…）；
 *   - 系统设置这类低频入口收进右上角头像菜单，不占顶部空间。
 *
 * 为什么单独建这份配置而不是继续展开 sidebar-items：
 *   旧配置是「一个可折叠分栏 = 一个一级入口」，十个分栏平铺在侧栏里；
 *   新形态需要"全局模块 → 模块内页面"两层，而且全局模块做了合并
 *   （资产+流量、运行时+能力、审计+审批拦截）。直接在这里声明两层结构，
 *   比在旧数据上做隐式合并更容易看出层级，也方便顶栏和局部栏共用。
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
  Cpu,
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

export type LocalNavLink = {
  id: string;
  title: string;
  url: string;
  icon?: LucideIcon;
};

export type LocalNavParent = {
  id: string;
  title: string;
  icon?: LucideIcon;
  children: LocalNavLink[];
};

export type LocalNavItem = LocalNavLink | LocalNavParent;

export type LocalNavSection = {
  /** 分组标题；只有一组时可以省略。 */
  label?: string;
  items: LocalNavItem[];
};

export type GlobalModule = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** 点击模块时落到哪里。 */
  href: string;
  /** 归属判断用的路径前缀（取最长匹配）。 */
  match: string[];
  sections: LocalNavSection[];
};

export const globalModules: GlobalModule[] = [
  {
    id: "workbench",
    label: "工作台",
    icon: LayoutDashboard,
    href: "/dashboard",
    match: ["/dashboard", "/chat"],
    sections: [
      {
        items: [
          { id: "dashboard", title: "总览", url: "/dashboard", icon: LayoutDashboard },
          { id: "chat", title: "对话", url: "/chat", icon: MessageSquare },
        ],
      },
    ],
  },
  {
    id: "tasks",
    label: "任务管理",
    icon: Target,
    href: "/function/tasks",
    match: ["/function/tasks", "/function/schedules"],
    sections: [
      {
        label: "执行",
        items: [
          { id: "tasks", title: "任务", url: "/function/tasks", icon: Target },
          { id: "schedules", title: "计划任务", url: "/function/schedules", icon: CalendarClock },
        ],
      },
    ],
  },
  {
    id: "assets",
    label: "资产与流量",
    icon: Network,
    href: "/function/assets",
    match: ["/function/assets", "/function/traffic", "/function/repeater"],
    sections: [
      {
        label: "资产",
        items: [{ id: "assets", title: "资产", url: "/function/assets", icon: Network }],
      },
      {
        label: "流量",
        items: [
          { id: "traffic", title: "流量分析", url: "/function/traffic", icon: Activity },
          { id: "repeater", title: "请求重发", url: "/function/repeater", icon: Repeat },
        ],
      },
    ],
  },
  {
    id: "engine",
    label: "引擎与能力",
    icon: Cpu,
    href: "/system/agents",
    match: [
      "/function/commands",
      "/function/llm-records",
      "/system/agents",
      "/system/llm",
      "/system/skills",
      "/system/mcp",
      "/system/knowledge",
      "/system/tools",
      "/function/workspace",
    ],
    sections: [
      {
        label: "运行时",
        items: [
          { id: "commands", title: "工具执行", url: "/function/commands", icon: Terminal },
          { id: "llm-records", title: "模型调用", url: "/function/llm-records", icon: Radio },
        ],
      },
      {
        label: "能力",
        items: [
          { id: "agents", title: "Agent", url: "/system/agents", icon: Bot },
          { id: "llm", title: "模型服务", url: "/system/llm", icon: Brain },
          { id: "skills", title: "技能", url: "/system/skills", icon: Sparkles },
          { id: "mcp", title: "MCP 服务", url: "/system/mcp", icon: Plug },
          { id: "knowledge", title: "知识库", url: "/system/knowledge", icon: LibraryBig },
          { id: "tools", title: "工具", url: "/system/tools", icon: Wrench },
          { id: "workspace", title: "工作空间", url: "/function/workspace", icon: FolderOpen },
        ],
      },
    ],
  },
  {
    id: "delivery",
    label: "交付中心",
    icon: Bug,
    href: "/function/findings",
    match: ["/function/findings", "/function/retests", "/function/reports"],
    sections: [
      {
        items: [
          { id: "findings", title: "发现", url: "/function/findings", icon: Bug },
          { id: "retests", title: "复测", url: "/function/retests", icon: ShieldCheck },
          { id: "reports", title: "报告", url: "/function/reports", icon: FileText },
        ],
      },
    ],
  },
  {
    id: "audit",
    label: "安全审计",
    icon: FileClock,
    href: "/system/audit",
    match: ["/system/audit", "/system/logs", "/function/tasks/approvals", "/system/intercept", "/system/intent-reviews"],
    sections: [
      {
        label: "审计",
        items: [
          { id: "audit", title: "审计日志", url: "/system/audit", icon: FileClock },
          { id: "logs", title: "日志", url: "/system/logs", icon: ScrollText },
        ],
      },
      {
        label: "审批与拦截",
        items: [
          { id: "intent-reviews", title: "意图审批", url: "/system/intent-reviews", icon: ClipboardCheck },
          { id: "approvals", title: "审批记录", url: "/function/tasks/approvals", icon: ClipboardList },
          {
            id: "intercept",
            title: "拦截规则",
            icon: ShieldAlert,
            children: [
              { id: "intercept-tools", title: "工具拦截", url: "/system/intercept", icon: ShieldAlert },
              { id: "intercept-assets", title: "资产拦截", url: "/system/intercept/assets", icon: Ban },
            ],
          },
        ],
      },
    ],
  },
];

/** 系统设置不占顶部导航，但在这些页面仍需要一个局部侧栏。 */
export const systemModule: GlobalModule = {
  id: "system",
  label: "系统",
  icon: Settings2,
  href: "/system/settings",
  match: ["/system/settings", "/system/notify"],
  sections: [
    {
      items: [
        { id: "settings", title: "系统配置", url: "/system/settings", icon: Settings2 },
        { id: "notify", title: "通知推送", url: "/system/notify", icon: BellRing },
      ],
    },
  ],
};

export const systemLinks: LocalNavLink[] = systemModule.sections[0].items as LocalNavLink[];

/**
 * 按当前路径解析所属模块。
 *
 * 取「最长匹配」而不是数组顺序：`/function/tasks/approvals` 同时命中
 * 任务管理（/function/tasks）与安全审计（/function/tasks/approvals），
 * 只有最长前缀能把它归到审批真正所在的安全审计模块。
 */
export function moduleForPath(pathname: string): GlobalModule | undefined {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return globalModules[0];
  let best: GlobalModule | undefined;
  let bestLength = -1;
  for (const module of [...globalModules, systemModule]) {
    for (const prefix of module.match) {
      if (path === prefix || path.startsWith(`${prefix}/`)) {
        if (prefix.length > bestLength) {
          best = module;
          bestLength = prefix.length;
        }
      }
    }
  }
  return best;
}

/** 侧栏条目是否高亮：精确匹配或子路径。 */
export function isNavActive(pathname: string, url: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === url || path.startsWith(`${url}/`);
}
