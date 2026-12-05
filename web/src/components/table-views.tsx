/**
 * table-views.tsx：表格的「保存筛选视图」与「密度切换」。
 *
 * 为什么先做这两个而不是虚拟滚动：流量/审计/工具执行都是**服务端分页**（每页
 * 20–100 行），页面里永远只有一页数据 —— 给 50 行做虚拟滚动是负优化。真正缺的
 * 是安全团队每天重复的那件事：同一组筛选条件（比如「只看登录失败」「只看 5xx」）
 * 每次进页面都要重新点一遍。保存视图直接解决它。
 *
 * 存储用 localStorage：单机单用户语义与当前登录模型一致；将来接多用户时
 * 换成服务端表即可，调用方接口不变。
 */
"use client";

import * as React from "react";

import { BookmarkIcon, CheckIcon, Rows3Icon, Rows4Icon, SaveIcon, Trash2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type SavedView = { name: string; value: Record<string, string> };

function readViews(key: string): SavedView[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is SavedView => !!v && typeof v.name === "string" && v.value && typeof v.value === "object",
    );
  } catch {
    return [];
  }
}

export function SavedViews({
  storageKey,
  current,
  onApply,
  className,
}: {
  storageKey: string;
  /** 当前筛选值；空串/「all」应已归一，保存的就是这份快照。 */
  current: Record<string, string>;
  onApply: (value: Record<string, string>) => void;
  className?: string;
}) {
  const [views, setViews] = React.useState<SavedView[]>([]);
  const [name, setName] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setViews(readViews(storageKey));
  }, [storageKey]);

  const persist = (next: SavedView[]) => {
    setViews(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // 隐私模式写不了：本次会话内仍然可用。
    }
  };

  const save = () => {
    const n = name.trim();
    if (!n) return;
    // 同名覆盖，避免反复保存产生一堆重复项。
    const next = [...views.filter((v) => v.name !== n), { name: n, value: current }];
    persist(next);
    setName("");
    setSaving(false);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={cn("h-8", className)}>
          <BookmarkIcon className="size-3.5" />
          视图
          {views.length > 0 ? <span className="text-muted-foreground tabular-nums">({views.length})</span> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs">保存的筛选视图</DropdownMenuLabel>
        {views.length === 0 ? (
          <div className="text-muted-foreground px-2 py-1.5 text-[11px]">还没有保存的视图。</div>
        ) : (
          views.map((v) => (
            <DropdownMenuItem key={v.name} onSelect={() => onApply(v.value)} className="justify-between gap-2">
              <span className="truncate">{v.name}</span>
              <span
                role="button"
                tabIndex={0}
                aria-label={`删除视图 ${v.name}`}
                className="text-muted-foreground hover:text-destructive shrink-0 rounded p-0.5"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  persist(views.filter((x) => x.name !== v.name));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    persist(views.filter((x) => x.name !== v.name));
                  }
                }}
              >
                <Trash2Icon className="size-3.5" />
              </span>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        {saving ? (
          <div className="flex items-center gap-1.5 px-2 py-1.5">
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save();
                if (e.key === "Escape") {
                  setSaving(false);
                  setName("");
                }
              }}
              placeholder="视图名称，回车保存"
              className="h-7 text-xs"
            />
            <Button size="icon-xs" variant="ghost" onClick={save} aria-label="保存视图" disabled={!name.trim()}>
              <CheckIcon className="size-3.5" />
            </Button>
          </div>
        ) : (
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setSaving(true); }} className="gap-2">
            <SaveIcon className="size-3.5" />
            保存当前筛选…
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── 密度 ──

const DENSITY_KEY = "alkaid_table_density";

/** Returns [dense, toggle, rowClassName]. rowClassName 加到 TableRow 上即可。 */
export function useTableDensity(): [boolean, () => void, string] {
  const [dense, setDense] = React.useState(false);

  React.useEffect(() => {
    try {
      setDense(localStorage.getItem(DENSITY_KEY) === "dense");
    } catch {
      // ignore
    }
  }, []);

  const toggle = React.useCallback(() => {
    setDense((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DENSITY_KEY, next ? "dense" : "comfortable");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // 用后代选择器压单元格内边距：不改变组件 API，任何 Table 都能复用。
  return [dense, toggle, dense ? "[&>td]:py-1 [&>th]:py-1" : ""];
}

export function DensityToggle({ dense, onToggle }: { dense: boolean; onToggle: () => void }) {
  return (
    <Button
      variant="outline"
      size="icon-sm"
      onClick={onToggle}
      aria-label={dense ? "切换为宽松行距" : "切换为紧凑行距"}
      title={dense ? "宽松行距" : "紧凑行距"}
    >
      {dense ? <Rows3Icon className="size-4" /> : <Rows4Icon className="size-4" />}
    </Button>
  );
}
