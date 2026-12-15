/**
 * search-dialog.tsx：顶栏搜索按钮与命令面板，支持快捷键 ⌘K / ⌘J 打开、按分组检索导航项。
 * 主要函数/类型：
 *   - SearchDialog：搜索弹窗组件，处理快捷键、查询过滤与页面跳转。
 *   - searchItems / recommendations：由导航配置展开、过滤得到的搜索项与推荐项。
 *   - getAvailableItems / groupBy / getSubItemGroup：过滤可用项、按分组聚合等辅助函数。
 */
"use client";

import * as React from "react";

import { useRouter } from "next/navigation";

import { Bug, MessageSquare, Network, Search, Target } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { api } from "@/lib/api";
import { formatConversationTitle } from "@/lib/conversation-title";
import { cleanFindingTitle } from "@/lib/finding-text";
import { vulnClassLabel } from "@/lib/vulnclass";
import type { NavMainItem } from "@/navigation/sidebar/sidebar-items";
import { sidebarItems } from "@/navigation/sidebar/sidebar-items";

type SearchItem = {
  id: string;
  group: string;
  label: string;
  url: string;
  icon?: NavMainItem["icon"];
  disabled?: boolean;
  newTab?: boolean;
  /** 额外匹配词（任务描述/漏洞摘要），让搜索不只匹配标题。 */
  keywords?: string;
};

const sidebarGroupLabels = new Set(sidebarItems.flatMap((group) => (group.label ? [group.label] : [])));

function getSubItemGroup(groupLabel: string | undefined, itemTitle: string) {
  return sidebarGroupLabels.has(itemTitle) ? (groupLabel ?? "Other") : itemTitle;
}

const searchItems: SearchItem[] = sidebarItems.flatMap((group) =>
  group.items.flatMap((item) => {
    if (item.subItems) {
      const sectionGroup = getSubItemGroup(group.label, item.title);
      // 分栏下的模块全部平铺进搜索：三级（拦载规则 → 工具拦截/资产拦截）
      // 也要能被搜到，所以这里递归展开而不是只取一层。
      return item.subItems.flatMap((entry): SearchItem[] => {
        if ("subItems" in entry && Array.isArray(entry.subItems) && entry.subItems.length) {
          return entry.subItems.map((leaf) => ({
            id: leaf.id,
            group: `${sectionGroup} · ${entry.title}`,
            label: leaf.title,
            url: leaf.url,
            icon: leaf.icon ?? entry.icon ?? item.icon,
            disabled: leaf.disabled,
            newTab: leaf.newTab,
          }));
        }
        const leaf = entry as Extract<typeof entry, { url: string }>;
        return [
          {
            id: leaf.id,
            group: sectionGroup,
            label: leaf.title,
            url: leaf.url,
            icon: leaf.icon ?? item.icon,
            disabled: leaf.disabled,
            newTab: leaf.newTab,
          },
        ];
      });
    }
    return [
      {
        id: item.id,
        group: group.label ?? "其它",
        label: item.title,
        url: item.url,
        icon: item.icon,
        disabled: item.disabled,
        newTab: item.newTab,
      },
    ];
  }),
);

function getAvailableItems(items: SearchItem[]) {
  return items.filter((item) => !item.disabled && !item.url.includes("coming-soon"));
}

const recommendations = getAvailableItems(searchItems);

function groupBy(items: SearchItem[]) {
  const groups = [...new Set(items.map((item) => item.group))];
  return groups.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  }));
}

export function SearchDialog({ variant = "default" }: { variant?: "default" | "bar" | "icon" }) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [entities, setEntities] = React.useState<SearchItem[]>([]);
  const [assetMatches, setAssetMatches] = React.useState<SearchItem[]>([]);
  const entitiesLoaded = React.useRef(false);
  const router = useRouter();

  // 导航项之外，把任务与漏洞也接进搜索：顶栏一直写着「搜索任务、发现、资产…」，
  // 但此前只能搜到菜单。数据量不大（任务个位数、漏洞数百），打开时拉一次即可。
  React.useEffect(() => {
    if (!open || entitiesLoaded.current) return;
    let alive = true;
    Promise.all([
      api.tasksPage({ page: 1, limit: 200 }),
      api.findings(),
      api.conversationsPage({ page: 1, limit: 200 }),
    ])
      .then(([tasksRes, findings, convRes]) => {
        if (!alive) return;
        const conversations = convRes.conversations;
        const taskItems: SearchItem[] = tasksRes.tasks.map((t) => {
          const label = t.name?.trim() || t.description?.trim() || `任务 #${t.id}`;
          return {
            id: `task-${t.id}`,
            group: "任务",
            label,
            url: `/function/tasks/detail/?id=${t.id}`,
            icon: Target,
            keywords: `${t.description ?? ""} ${t.goal ?? ""}`,
          };
        });
        const findingItems: SearchItem[] = findings.map((f) => {
          const label =
            cleanFindingTitle(f.name) ||
            (f.vulnclass ? vulnClassLabel(f.vulnclass) : "") ||
            cleanFindingTitle(f.summary) ||
            `漏洞 #${f.finding_id ?? f.id}`;
          return {
            id: `finding-${f.finding_id ?? f.id}`,
            group: "漏洞",
            label,
            url: `/function/findings/detail?id=${f.finding_id ?? f.id}`,
            icon: Bug,
            keywords: `${f.summary ?? ""} ${f.task_description ?? ""} ${f.vulnclass ?? ""}`,
          };
        });
        const conversationItems: SearchItem[] = conversations.map((c) => ({
          id: `conv-${c.id}`,
          group: "对话",
          label: formatConversationTitle(c.title),
          url: `/chat/?c=${c.id}`,
          icon: MessageSquare,
          keywords: c.agent_key ?? "",
        }));
        entitiesLoaded.current = true;
        setEntities([...taskItems, ...findingItems, ...conversationItems]);
      })
      .catch(() => {
        // 后端不可达时保持仅导航搜索，下次打开重试。
        entitiesLoaded.current = false;
      });
    return () => {
      alive = false;
    };
  }, [open]);

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      // ⌘K 是搜索的通用习惯；保留 ⌘J 兼容老用户。
      if ((e.key === "k" || e.key === "j") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const handleOpenChange = (value: boolean) => {
    setOpen(value);
    if (!value) setQuery("");
  };

  const handleSelect = (item: SearchItem) => {
    if (item.disabled) return;
    handleOpenChange(false);
    if (item.newTab) {
      window.open(item.url, "_blank", "noopener,noreferrer");
    } else {
      router.push(item.url);
    }
  };

  // 资产走服务端关键字搜索：资产有一千多条且分类型，预加载 200 条会漏；
  // 输入 2 字以上防抖 250ms 查一次，每组最多 8 条。
  React.useEffect(() => {
    if (!open) {
      setAssetMatches([]);
      return;
    }
    const q = query.trim();
    if (q.length < 2) {
      setAssetMatches([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api
        .searchAssetText(q, "", 8)
        .then((r) => {
          if (!alive) return;
          setAssetMatches(
            r.assets.map((a) => ({
              id: `asset-${a.id}`,
              group: "资产",
              label: a.domain || a.url || a.ip || a.app_name || a.bundle_id || `资产 #${a.id}`,
              url: `/function/assets/?asset=${a.id}`,
              icon: Network,
              keywords: `${a.type ?? ""} ${a.root_domain ?? ""} ${a.url ?? ""} ${a.ip ?? ""}`,
            })),
          );
        })
        .catch(() => {
          if (alive) setAssetMatches([]);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, query]);

  // 实体结果在前端按查询过滤并截断（每组 8 条），不把上千条塞进 cmdk 的
  // 内部过滤 —— 否则打开面板就要渲染一千多个 CommandItem，明显卡顿。
  const entityMatches = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const byGroup = new Map<string, SearchItem[]>();
    for (const item of entities) {
      if (!`${item.label} ${item.keywords ?? ""}`.toLowerCase().includes(q)) continue;
      const list = byGroup.get(item.group) ?? [];
      if (list.length >= 8) continue;
      list.push(item);
      byGroup.set(item.group, list);
    }
    return [...byGroup.entries()].flatMap(([, list]) => list);
  }, [entities, query]);

  const renderGroups = (items: SearchItem[]) =>
    groupBy(items).map(({ group, items: groupItems }, index) => (
      <React.Fragment key={group}>
        {index > 0 && <CommandSeparator />}
        <CommandGroup heading={group}>
          {groupItems.map((item) => (
            <CommandItem
              disabled={item.disabled}
              key={`${group}-${item.id}`}
              value={`${item.group} ${item.label} ${item.keywords ?? ""}`}
              onSelect={() => handleSelect(item)}
            >
              <span className="flex min-w-0 items-center gap-2">
                {item.icon && <item.icon />}
                <span className="truncate">{item.label}</span>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </React.Fragment>
    ));

  const renderEntityGroups = (items: SearchItem[]) =>
    groupBy(items).map(({ group, items: groupItems }) => (
      <CommandGroup key={`entity-${group}`} heading={group}>
        {groupItems.map((item) => (
          <CommandItem
            key={`${group}-${item.id}`}
            value={`${item.group} ${item.label} ${item.keywords ?? ""}`}
            onSelect={() => handleSelect(item)}
          >
            <span className="flex min-w-0 items-center gap-2">
              {item.icon && <item.icon />}
              <span className="truncate">{item.label}</span>
            </span>
          </CommandItem>
        ))}
      </CommandGroup>
    ));

  return (
    <>
      {variant === "icon" ? (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={() => handleOpenChange(true)}
          aria-label="全局搜索"
          title="全局搜索（⌘K）"
        >
          <Search className="size-4" />
        </Button>
      ) : variant === "bar" ? (
        <button
          type="button"
          onClick={() => handleOpenChange(true)}
          className="flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 text-muted-foreground text-sm transition-colors hover:bg-muted/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          aria-label="全局搜索"
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-left">搜索任务、发现、资产…</span>
          <kbd className="inline-flex h-5 shrink-0 select-none items-center gap-0.5 rounded border bg-background/60 px-1 font-medium text-[10px]">
            <span className="text-xs">⌘</span>K
          </kbd>
        </button>
      ) : (
        <Button
          onClick={() => handleOpenChange(true)}
          variant="link"
          className="px-0! font-normal text-muted-foreground hover:no-underline"
        >
          <Search data-icon="inline-start" />
          搜索
          <kbd className="inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1 text-[10px] font-medium">
            <span className="text-xs">⌘</span>K
          </kbd>
        </Button>
      )}
      <CommandDialog open={open} onOpenChange={handleOpenChange}>
        <Command>
          <CommandInput placeholder="搜索任务、发现、资产…" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>没有匹配的结果</CommandEmpty>
            {query ? (
              <>
                {renderGroups(searchItems)}
                {renderEntityGroups([...entityMatches, ...assetMatches])}
              </>
            ) : (
              renderGroups(recommendations)
            )}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
