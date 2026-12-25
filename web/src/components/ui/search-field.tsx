/**
 * search-field.tsx：全站统一的搜索输入框。
 *
 * 用成熟的搜索框习惯代替各页面手搓的「input + 绝对定位放大镜」：
 *   - 左侧放大镜，右侧清除按钮 / 加载态 / 快捷键提示；
 *   - Esc 清空（已为空则失焦），Enter 可立即提交；
 *   - 空值时显示快捷键提示，按 `/` 可从页面任意非输入位置聚焦；
 *   - type=search + enterKeyHint=search，可访问性与移动键盘都一致。
 */
"use client";

import * as React from "react";
import { SearchIcon, XIcon } from "lucide-react";

import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export function SearchField({
  value,
  onChange,
  placeholder,
  ariaLabel,
  loading = false,
  invalid = false,
  onSubmit,
  shortcut = false,
  className,
  inputClassName,
  title,
  id,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  loading?: boolean;
  invalid?: boolean;
  onSubmit?: () => void;
  /** 单个字符的聚焦快捷键；false 关闭。默认关闭，避免同页多个搜索框争抢。 */
  shortcut?: string | false;
  className?: string;
  inputClassName?: string;
  title?: string;
  id?: string;
  autoFocus?: boolean;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const hasValue = value.length > 0;
  const hotkey = typeof shortcut === "string" && shortcut.length === 1 ? shortcut : null;

  React.useEffect(() => {
    if (!hotkey) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== hotkey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      const input = inputRef.current;
      if (!input || input.getClientRects().length === 0) return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hotkey]);

  const clear = () => {
    onChange("");
    inputRef.current?.focus();
  };

  return (
    <InputGroup
      className={cn(
        "border-border/70 h-8 min-w-0 rounded-lg bg-background/40 shadow-none transition-colors dark:bg-input/20",
        "has-[[data-slot=input-group-control]:focus-visible]:border-ring/60 has-[[data-slot=input-group-control]:focus-visible]:ring-2 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/15",
        className,
      )}
      aria-busy={loading || undefined}
    >
      <InputGroupAddon align="inline-start" className="pr-0 pl-2.5">
        <SearchIcon className="text-muted-foreground size-4" aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        ref={inputRef}
        id={id}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (value) clear();
            else event.currentTarget.blur();
          } else if (event.key === "Enter" && onSubmit) {
            event.preventDefault();
            onSubmit();
          }
        }}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        aria-invalid={invalid || undefined}
        aria-keyshortcuts={hotkey ?? undefined}
        title={title}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        autoFocus={autoFocus}
        className={cn("h-full text-sm [&::-webkit-search-cancel-button]:appearance-none", inputClassName)}
      />
      <InputGroupAddon align="inline-end" className="gap-1 pr-1.5 pl-0">
        {loading ? <Spinner className="size-3.5" aria-hidden="true" /> : null}
        {hasValue ? (
          <InputGroupButton size="icon-xs" aria-label="清除搜索" title="清除搜索（Esc）" onClick={clear}>
            <XIcon aria-hidden="true" />
          </InputGroupButton>
        ) : hotkey ? (
          <Kbd aria-hidden="true" className="text-[10px]">
            {hotkey}
          </Kbd>
        ) : null}
      </InputGroupAddon>
    </InputGroup>
  );
}
