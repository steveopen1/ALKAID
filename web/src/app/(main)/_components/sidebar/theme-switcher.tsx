/**
 * theme-switcher.tsx：顶栏可见的主题选择器。
 *
 * 旧版只有一个太阳/月亮图标，点击会静默循环 light → dark → system，
 * 用户很难发现这是主题入口（也不知道当前/下一模式是什么）。这里改成
 * 带当前模式文字的菜单按钮：展开后可直接选择「浅色 / 深色 / 跟随系统」。
 */
"use client";

import * as React from "react";

import { Check, ChevronDown, Monitor, Moon, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { persistPreference } from "@/lib/preferences/preferences-storage";
import type { ThemeMode } from "@/lib/preferences/theme";
import { cn } from "@/lib/utils";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

const THEME_OPTIONS: {
  value: ThemeMode;
  label: string;
  hint: string;
  icon: typeof Sun;
}[] = [
  { value: "light", label: "浅色", hint: "明亮清爽的日间界面", icon: Sun },
  { value: "dark", label: "深色", hint: "低眩光的 Abyss 深空界面", icon: Moon },
  { value: "system", label: "跟随系统", hint: "随操作系统的外观设置切换", icon: Monitor },
];

export function ThemeSwitcher() {
  const [open, setOpen] = React.useState(false);
  const themeMode = usePreferencesStore((s) => s.themeMode);
  const setThemeMode = usePreferencesStore((s) => s.setThemeMode);
  const current = THEME_OPTIONS.find((option) => option.value === themeMode) ?? THEME_OPTIONS[0];
  const CurrentIcon = current.icon;

  const chooseTheme = (mode: ThemeMode) => {
    setThemeMode(mode);
    void persistPreference("theme_mode", mode);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5 px-2"
          aria-label={`主题：${current.label}。点击选择主题`}
          title="选择主题：浅色 / 深色 / 跟随系统"
        >
          <CurrentIcon className="size-4" />
          <span className="hidden text-xs xl:inline">主题 · {current.label}</span>
          <ChevronDown className="size-3 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-1.5">
        <div className="px-2 pb-1 pt-1.5 text-[11px] font-medium tracking-wide text-muted-foreground">主题模式</div>
        <div className="flex flex-col gap-0.5" role="radiogroup" aria-label="主题模式">
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon;
            const active = option.value === themeMode;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => chooseTheme(option.value)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent",
                  active && "bg-accent text-accent-foreground",
                )}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
                  <Icon className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{option.hint}</span>
                </span>
                {active ? <Check className="size-3.5 shrink-0" /> : null}
              </button>
            );
          })}
        </div>
        <p className="mt-1 border-t px-2 pt-2 text-[11px] leading-relaxed text-muted-foreground">
          选择立即生效，并保存到本地偏好。
        </p>
      </PopoverContent>
    </Popover>
  );
}
