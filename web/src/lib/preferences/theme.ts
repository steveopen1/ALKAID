/**
 * theme.ts：主题模式与主题预设的选项常量及取值类型定义。
 * 主要函数/类型：
 *   - THEME_MODE_OPTIONS / ThemeMode / ResolvedThemeMode：浅色/深色/跟随系统选项
 *   - THEME_PRESET_OPTIONS / ThemePreset：主题预设列表（generated 区块维护）
 */
export const THEME_MODE_OPTIONS = [
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
  { label: "System", value: "system" },
] as const;

export const THEME_MODE_VALUES = THEME_MODE_OPTIONS.map((o) => o.value);
export type ThemeMode = (typeof THEME_MODE_VALUES)[number];
export type ResolvedThemeMode = "light" | "dark";

// --- generated:themePresets:start ---
// 只保留 Abyss。其余预设（Default / Brutalist / Soft Pop / Tangerine）已移除：
// 全站统一一套深空配色，多一套预设就多一份"某个组件只在旧预设下正确"的风险。

export const THEME_PRESET_OPTIONS = [
  {
    label: "Abyss",
    labelZh: "深空",
    value: "abyss",
    primary: {
      light: "oklch(0.4223 0.0354 252)",
      dark: "oklch(0.7568 0.117 253)",
    },
  },
] as const;

export const THEME_PRESET_VALUES = THEME_PRESET_OPTIONS.map((p) => p.value);

export type ThemePreset = (typeof THEME_PRESET_OPTIONS)[number]["value"];

// --- generated:themePresets:end ---
