/**
 * mention-textarea.tsx：支持 @提及 自动补全的文本域，含搜索弹层、键盘导航与分页加载。
 * 主要函数/类型：
 *   - MentionTextarea：提及文本域组件（value/onValueChange 受控）
 */
"use client";

import * as React from "react";

import { AtSignIcon, ChevronRightIcon, Loader2Icon, XIcon } from "lucide-react";

import { EngineerAvatar, type EngineerRole } from "@/components/engineer-avatar";
import { Badge } from "@/components/ui/badge";
import { InputGroupTextarea } from "@/components/ui/input-group";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  activeMention,
  type ChatMention,
  mentionKinds,
  mentionSearch,
  mentionToken,
  selectedMentions,
} from "@/lib/chat-mentions";
import { cn } from "@/lib/utils";

const MENTION_GROUP: Record<string, string> = {
  finding: "漏洞",
  asset: "资产与接口",
  endpoint: "资产与接口",
  app: "资产与接口",
  service: "资产与接口",
  root_domain: "域名与 IP",
  subdomain: "域名与 IP",
  ip: "域名与 IP",
  company: "组织",
};

/**
 * MentionMember：可 @ 的团队成员（主 Agent / 规划 / 审核 / 各位工程师）。
 *
 * 为什么不在后端 mention 接口里加一类：
 *   团队成员是任务运行时的 UI 概念（Worker 由 intent 动态产生），后端
 *   chat_mentions 查的是漏洞/资产等持久记录。团队名单在会话页已经有完整数据，
 *   直接本地过滤即可，@ 成员的令牌就是纯文本 `@工程师 #2038`——主 Agent 读得懂，
 *   也不会污染"引用记录"的 token 解析。
 */
export type MentionMember = {
  id: string;
  /** 头像 seed，与团队流/左栏一致。 */
  seed: string;
  role: EngineerRole;
  label: string;
  description: string;
  /** Agent 清单里的自定义 Agent 需要生成不同的脸。 */
  variant?: boolean;
};

type Props = Omit<React.ComponentProps<"textarea">, "value" | "onChange" | "ref"> & {
  value: string;
  onValueChange: (value: string) => void;
  inputGroup?: boolean;
  /** 当前输入框的语义：咨询=主 Agent 对话；交接=给具体执行器发指令。 */
  mode?: "consult" | "handoff";
  /** 可 @ 的团队成员；不传则只提供漏洞/资产等记录引用。 */
  members?: MentionMember[];
};

export function MentionTextarea({
  value,
  onValueChange,
  onKeyDown,
  className,
  inputGroup,
  mode = "consult",
  members,
  disabled,
  ...props
}: Props) {
  const textarea = React.useRef<HTMLTextAreaElement>(null);
  const composing = React.useRef(false);
  const pendingKeyboardIndex = React.useRef<number | null>(null);
  const [cursor, setCursor] = React.useState<number | null>(null);
  const [dismissed, setDismissed] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [result, setResult] = React.useState<{
    key: string;
    items: ChatMention[];
    next_cursor?: string;
    error?: string;
    loadingMore?: boolean;
    pageError?: string;
  } | null>(null);
  const request = React.useRef<{ key: string; controller: AbortController; loadingMore: boolean } | null>(null);
  const listId = React.useId();
  const active = cursor === null ? null : activeMention(value, cursor);
  const search = mentionSearch(active?.query ?? "");
  const open = !!active && !dismissed && !disabled;
  const categories = search.categories;
  const requestKey = open && !categories.length ? `${search.kind}:${search.query}` : "";
  const loading = !!requestKey && result?.key !== requestKey;
  const items = result?.key === requestKey ? result.items : [];
  const error = result?.key === requestKey ? result.error : undefined;
  const nextCursor = result?.key === requestKey ? result.next_cursor : undefined;
  const loadingMore = result?.key === requestKey && result.loadingMore;
  const pageError = result?.key === requestKey ? result.pageError : undefined;
  // 团队成员按 label/描述本地过滤：@ 一开就能看到"主 Agent/规划/审核/工程师"，
  // 输入"工程"或"2038"也能立刻缩小到对应的人。
  const memberMatches = React.useMemo(() => {
    const list = members ?? [];
    const q = search.query.trim().toLowerCase();
    if (!list.length || !q) return list;
    return list.filter((m) => `${m.label} ${m.description}`.toLowerCase().includes(q));
  }, [members, search.query]);
  // 统一下拉候选：团队成员在前，记录分类/记录在后；键盘与点击共用一套 index。
  type MentionOption =
    | { key: string; type: "member"; member: MentionMember }
    | { key: string; type: "category"; kind: (typeof mentionKinds)[number] }
    | { key: string; type: "item"; item: ChatMention };
  const options = React.useMemo<MentionOption[]>(() => {
    const memberOptions: MentionOption[] = memberMatches.map((member) => ({
      key: `member:${member.id}`,
      type: "member",
      member,
    }));
    if (categories.length) {
      return [
        ...memberOptions,
        ...categories.map((kind) => ({ key: `kind:${kind.kind}`, type: "category" as const, kind })),
      ];
    }
    return [
      ...memberOptions,
      ...items.map((item) => ({ key: `${item.kind}:${item.id}`, type: "item" as const, item })),
    ];
  }, [memberMatches, categories, items]);
  const count = options.length;
  const selected = selectedMentions(value);

  // 下拉里的分组标题：团队成员 / 记录大类 / 具体记录类型。
  function optionGroup(option: MentionOption): string {
    if (option.type === "member") return "团队成员";
    if (option.type === "category") return MENTION_GROUP[option.kind.kind] ?? "其他";
    return mentionKinds.find((kind) => kind.kind === option.item.kind)?.label ?? option.item.kind;
  }

  React.useEffect(() => {
    if (!requestKey) return;
    setResult(null);
    const controller = new AbortController();
    request.current = { key: requestKey, controller, loadingMore: false };
    const timer = setTimeout(() => {
      api.chatMentions(search.kind, search.query, controller.signal).then(
        (page) => {
          if (!controller.signal.aborted) setResult({ key: requestKey, ...page });
        },
        (error: Error) => {
          if (!controller.signal.aborted) setResult({ key: requestKey, items: [], error: error.message });
        },
      );
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [requestKey, search.kind, search.query]);

  function loadMore() {
    const session = request.current;
    if (
      !nextCursor ||
      !session ||
      session.key !== requestKey ||
      session.controller.signal.aborted ||
      session.loadingMore
    )
      return;
    session.loadingMore = true;
    setResult((current) =>
      current?.key === requestKey ? { ...current, loadingMore: true, pageError: undefined } : current,
    );
    api
      .chatMentions(search.kind, search.query, session.controller.signal, nextCursor)
      .then(
        (page) => {
          if (session.controller.signal.aborted) return;
          setResult((current) => {
            if (current?.key !== session.key) return current;
            const seen = new Set(current.items.map((item) => `${item.kind}:${item.id}`));
            return {
              ...current,
              items: [...current.items, ...page.items.filter((item) => !seen.has(`${item.kind}:${item.id}`))],
              next_cursor: page.next_cursor,
              loadingMore: false,
            };
          });
        },
        (error: Error) => {
          if (!session.controller.signal.aborted)
            setResult((current) =>
              current?.key === session.key ? { ...current, loadingMore: false, pageError: error.message } : current,
            );
        },
      )
      .finally(() => {
        session.loadingMore = false;
      });
  }

  React.useEffect(() => {
    if (open) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, listId, open]);

  React.useEffect(() => {
    if (open && pendingKeyboardIndex.current !== null && pendingKeyboardIndex.current < count) {
      document.getElementById(`${listId}-${pendingKeyboardIndex.current}`)?.scrollIntoView({ block: "nearest" });
      pendingKeyboardIndex.current = null;
    }
  }, [count, listId, open]);

  function replaceActive(text: string, close: boolean) {
    if (!active) return;
    const next = value.slice(0, active.start) + text + value.slice(active.end);
    const caret = active.start + text.length;
    onValueChange(next);
    setCursor(caret);
    setDismissed(close);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(caret, caret);
    });
  }

  function choose(index: number) {
    const option = options[index];
    if (!option) return;
    if (option.type === "member") replaceActive(`@${option.member.label} `, true);
    else if (option.type === "category") replaceActive(`@${option.kind.label} `, false);
    else replaceActive(`${mentionToken(option.item)} `, true);
  }

  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (open) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(true);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (event.key === "ArrowDown" && count && activeIndex >= count - 1 && nextCursor) {
          pendingKeyboardIndex.current = count;
          setActiveIndex(count);
          loadMore();
          return;
        }
        if (count) setActiveIndex((index) => (index + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        if (event.key === "Tab" && (loading || !count)) {
          setDismissed(true);
          return;
        }
        event.preventDefault();
        if (!loading && count) choose(Math.min(activeIndex, count - 1));
        return;
      }
    }
    onKeyDown?.(event);
  }

  const Control = inputGroup ? InputGroupTextarea : Textarea;
  return (
    <div className="min-w-0 flex-1 self-stretch">
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) setDismissed(true);
        }}
      >
        <PopoverAnchor asChild>
          <div>
            <Control
              {...props}
              ref={textarea}
              value={value}
              disabled={disabled}
              className={className}
              aria-label={props["aria-label"] ?? "消息，输入 @ 引用记录"}
              aria-autocomplete="list"
              aria-controls={open ? listId : undefined}
              aria-expanded={open}
              aria-activedescendant={open && count ? `${listId}-${Math.min(activeIndex, count - 1)}` : undefined}
              onChange={(event) => {
                pendingKeyboardIndex.current = null;
                onValueChange(event.target.value);
                setCursor(event.target.selectionStart);
                setDismissed(false);
                setActiveIndex(0);
              }}
              onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={keyDown}
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          side="top"
          align="start"
          className="w-[min(28rem,calc(100vw-2rem))] gap-1 p-1.5"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target === textarea.current) event.preventDefault();
          }}
          aria-label="选择团队成员或引用记录"
        >
          <div className="flex items-center justify-between px-2 py-1 text-muted-foreground text-xs">
            <span>
              {mode === "handoff"
                ? "工作交接 · 引用记录"
                : members?.length
                  ? "咨询 · @ 团队成员或引用记录"
                  : "咨询 · 引用记录"}
              {categories.length
                ? ""
                : ` · 搜索${mentionKinds.find((kind) => kind.kind === search.kind)?.label ?? "全部记录"}`}
            </span>
            <span>↑↓ 选择 · Enter 确认 · Esc 关闭</span>
          </div>
          <div
            id={listId}
            role="listbox"
            aria-label="引用候选"
            className="max-h-60 overflow-y-auto"
            onScroll={(event) => {
              const list = event.currentTarget;
              if (list.scrollHeight - list.scrollTop - list.clientHeight < 64) loadMore();
            }}
          >
            {options.map((option, index) => {
              const group = optionGroup(option);
              const prev = index > 0 ? optionGroup(options[index - 1]) : "";
              return (
                <React.Fragment key={option.key}>
                  {group !== prev && (
                    <div className="text-muted-foreground px-2 pt-1.5 pb-0.5 text-[10px] font-medium">{group}</div>
                  )}
                  {option.type === "member" ? (
                    <button
                      id={`${listId}-${index}`}
                      type="button"
                      role="option"
                      aria-selected={activeIndex === index}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent",
                        activeIndex === index && "bg-accent",
                      )}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(index)}
                    >
                      <EngineerAvatar
                        seed={option.member.seed}
                        role={option.member.role}
                        size={20}
                        variant={option.member.variant}
                        title={option.member.label}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{option.member.label}</span>
                        <span className="block truncate text-muted-foreground text-xs">
                          {option.member.description}
                        </span>
                      </span>
                      <AtSignIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    </button>
                  ) : option.type === "category" ? (
                    <button
                      id={`${listId}-${index}`}
                      type="button"
                      role="option"
                      aria-selected={activeIndex === index}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent",
                        activeIndex === index && "bg-accent",
                      )}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(index)}
                    >
                      <AtSignIcon className="size-4 text-muted-foreground" />
                      <span>{option.kind.label}</span>
                      <ChevronRightIcon className="ml-auto size-4 text-muted-foreground" />
                    </button>
                  ) : (
                    <button
                      id={`${listId}-${index}`}
                      type="button"
                      role="option"
                      aria-selected={activeIndex === index}
                      className={cn(
                        "flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-left hover:bg-accent",
                        activeIndex === index && "bg-accent",
                      )}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(index)}
                    >
                      <span className="flex w-full items-center gap-2">
                        <Badge variant="outline">
                          {mentionKinds.find((kind) => kind.kind === option.item.kind)?.label}
                        </Badge>
                        <span className="truncate text-sm">{option.item.label}</span>
                        <span className="ml-auto shrink-0 text-muted-foreground text-xs">#{option.item.id}</span>
                      </span>
                      <span className="w-full truncate text-muted-foreground text-xs">{option.item.description}</span>
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>
          {!categories.length && (
            <p className="px-2 py-1 text-muted-foreground text-xs">
              {loadingMore && <span role="status">正在加载更多…</span>}
              {!loadingMore && nextCursor && (
                <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={loadMore}>
                  {pageError ? "加载失败，点击重试" : `已显示 ${items.length} 条，向下滚动加载更多`}
                </button>
              )}
              {!loadingMore && !nextCursor && !loading && !error && items.length > 0 && `已显示全部 ${items.length} 条`}
              {!loadingMore &&
                !nextCursor &&
                (loading || !!error || items.length === 0) &&
                "输入名称、地址或 ID 搜索记录"}
            </p>
          )}
        </PopoverContent>
      </Popover>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 px-1 pt-1">
          {selected.map((item) => (
            <Badge key={item.start} variant="secondary" className="max-w-full gap-1">
              <span className="max-w-64 truncate" title={item.label}>
                {item.label}
              </span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`移除引用 ${item.label}`}
                onClick={() => {
                  onValueChange(value.slice(0, item.start) + value.slice(item.start + item.token.length));
                  setCursor(null);
                }}
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
          <span className="text-muted-foreground text-xs">发送时读取最新详情 · 最多 10 条</span>
        </div>
      )}
    </div>
  );
}
