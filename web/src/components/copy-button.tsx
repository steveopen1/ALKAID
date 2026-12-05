/**
 * copy-button.tsx：统一的「复制到剪贴板」按钮，内置成功反馈与非安全上下文降级。
 * 主要函数/类型：
 *   - CopyButton：复制按钮组件（text 为空时禁用）
 */
"use client";

import * as React from "react";

import { CheckIcon, CopyIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { cn, copyText } from "@/lib/utils";

type CopyButtonProps = {
  // 要复制的文本;为空则按钮禁用。
  text: string | null | undefined;
  // 复制成功后的 toast 文案,默认「已复制」。
  successMessage?: string;
  label?: React.ReactNode;
  size?: React.ComponentProps<typeof Button>["size"];
  variant?: React.ComponentProps<typeof Button>["variant"];
  className?: string;
};

// CopyButton 统一的「复制到剪贴板」按钮:内置成功/失败反馈,并在 HTTP 非安全上下文
// 下自动降级(见 copyText)。
export function CopyButton({
  text,
  successMessage = "已复制",
  label = "复制",
  size = "sm",
  variant = "outline",
  className,
}: CopyButtonProps) {  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function handleCopy() {
    if (!text) return;
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      toast.success(successMessage);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error("复制失败，请手动选择文本复制");
    }
  }

  return (
    <Button type="button" size={size} variant={variant} className={cn(className)} disabled={!text} onClick={handleCopy}>
      {copied ? <CheckIcon /> : <CopyIcon />}
      {label}
    </Button>
  );
}

/**
 * InlineCopy：表格行内的一键复制图标（悬停显现）。
 *
 * 与 CopyButton 的区别：不要文字、不弹 toast（密集表格里每条复制都弹一次会
 * 很吵），复制成功只在本位置显示 1.5s 对勾。默认阻止事件冒泡 —— 行本身通常
 * 可点击打开详情，复制不能顺手把详情也打开。
 */
export function InlineCopy({
  text,
  label = "复制",
  stopPropagation = true,
  className,
}: {
  text: string | null | undefined;
  label?: string;
  stopPropagation?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function handleCopy(e: React.MouseEvent) {
    if (stopPropagation) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!text) return;
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <button
      type="button"
      aria-label={copied ? "已复制" : label}
      title={copied ? "已复制" : label}
      disabled={!text}
      onClick={handleCopy}
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors",
        "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        // 触屏没有 hover：始终显示，否则这个功能在平板上等于不存在。
        "[@media(hover:none)]:opacity-60",
        "hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-0",
        copied && "text-emerald-500 opacity-100",
        className,
      )}
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </button>
  );
}
