/**
 * appearance-controls.tsx：顶栏「外观」设置（原 LayoutControls 的轻量版）。
 *
 * 新导航换成顶部全局栏 + 模块局部栏后，原布局面板里的「侧栏变体 / 侧栏收起 /
 * 顶栏吸顶」已经没有对应实现，继续摆在那里只会点了没反应。这里保留仍然生效的
 * 三项：字体、主题模式、内容宽度；其余排版交给新外壳自己的折叠/沉浸模式。
 */
"use client";

import { MonitorIcon, MoonIcon, SettingsIcon, SunIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type FontKey, fontOptions } from "@/lib/fonts/registry";
import type { ContentLayout } from "@/lib/preferences/layout";
import { applyContentLayout, applyFont } from "@/lib/preferences/layout-utils";
import { PREFERENCE_DEFAULTS } from "@/lib/preferences/preferences-config";
import { persistPreference } from "@/lib/preferences/preferences-storage";
import type { ThemeMode } from "@/lib/preferences/theme";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

export function AppearanceControls() {
  const themeMode = usePreferencesStore((s) => s.themeMode);
  const setThemeMode = usePreferencesStore((s) => s.setThemeMode);
  const contentLayout = usePreferencesStore((s) => s.contentLayout);
  const setContentLayout = usePreferencesStore((s) => s.setContentLayout);
  const font = usePreferencesStore((s) => s.font);
  const setFont = usePreferencesStore((s) => s.setFont);

  const onThemeModeChange = (mode: ThemeMode | "") => {
    if (!mode) return;
    setThemeMode(mode);
    void persistPreference("theme_mode", mode);
  };

  const onContentLayoutChange = (layout: ContentLayout | "") => {
    if (!layout) return;
    applyContentLayout(layout);
    setContentLayout(layout);
    void persistPreference("content_layout", layout);
  };

  const onFontChange = (value: FontKey | "") => {
    if (!value) return;
    applyFont(value);
    setFont(value);
    void persistPreference("font", value);
  };

  const restore = () => {
    onThemeModeChange(PREFERENCE_DEFAULTS.theme_mode);
    onContentLayoutChange(PREFERENCE_DEFAULTS.content_layout);
    onFontChange(PREFERENCE_DEFAULTS.font);
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="外观设置" title="外观设置">
          <SettingsIcon className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <div className="flex flex-col gap-4">
          <div className="space-y-1">
            <h4 className="font-medium text-sm leading-none">外观</h4>
            <p className="text-muted-foreground text-xs">字体、主题与内容宽度。</p>
          </div>

          <div className="space-y-1">
            <Label className="font-medium text-xs">字体</Label>
            <Select value={font} onValueChange={onFontChange}>
              <SelectTrigger size="sm" className="w-full text-xs">
                <SelectValue placeholder="选择字体" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {fontOptions.map((item) => (
                    <SelectItem key={item.key} className="text-xs" value={item.key}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label className="font-medium text-xs">主题模式</Label>
            <ToggleGroup
              size="sm"
              spacing={0}
              variant="outline"
              type="single"
              value={themeMode}
              onValueChange={onThemeModeChange}
              className="w-full **:data-[slot=toggle-group-item]:flex-1 **:data-[slot=toggle-group-item]:text-xs"
            >
              <ToggleGroupItem value="light" aria-label="切换浅色主题">
                <SunIcon className="size-3.5" />
              </ToggleGroupItem>
              <ToggleGroupItem value="dark" aria-label="切换深色主题">
                <MoonIcon className="size-3.5" />
              </ToggleGroupItem>
              <ToggleGroupItem value="system" aria-label="跟随系统主题">
                <MonitorIcon className="size-3.5" />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="space-y-1">
            <Label className="font-medium text-xs">内容宽度</Label>
            <ToggleGroup
              size="sm"
              spacing={0}
              variant="outline"
              type="single"
              value={contentLayout}
              onValueChange={onContentLayoutChange}
              className="w-full **:data-[slot=toggle-group-item]:flex-1 **:data-[slot=toggle-group-item]:text-xs"
            >
              <ToggleGroupItem value="centered">居中</ToggleGroupItem>
              <ToggleGroupItem value="full-width">全宽</ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="flex items-center justify-between border-t pt-3">
            <span className="text-muted-foreground text-[10px]">沉浸模式：⇧F</span>
            <Button variant="ghost" size="xs" onClick={restore}>
              恢复默认
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
