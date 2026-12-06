/**
 * finding-reader.tsx：漏洞详情阅读壳 —— 左侧章节导航 + 右侧连续文档。
 *
 * 参考 Gatyusha 的漏洞报告页：左边一列章节（漏洞概述 / 复现步骤与证据 /
 * 影响与根因 / 修复与复测），右边是连续的正文，滚动时左侧自动高亮当前章节。
 *
 * 为什么不直接把现有卡片往下堆：
 *   现在 FindingDetail 把"描述 / 风险 / 修复 / 复现 / 证据"平铺成一条长流，
 *   漏洞一复杂（十几个复现步骤）就找不到位置。加一层章节导航后，
 *   读者能先看目录建立结构感，也能直接跳到关心的部分。
 *
 * 实现取舍：
 *   - 章节内容仍由 FindingDetail 渲染（它已经处理了富化/复现/证据的全部逻辑），
 *     这里只负责"分节 + 导航 + 滚动高亮"，避免把 800 行的业务逻辑复制一遍。
 *   - 用 IntersectionObserver 而不是 scroll 事件：滚动事件要手算位置且频繁触发，
 *     observer 只在真正跨越章节边界时回调。
 */
"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export type ReaderSection = {
  /** 锚点 id，同时用于 URL hash。 */
  id: string;
  label: string;
  /** 一句话说明，鼠标悬停时显示，帮助读者判断该不该点。 */
  hint?: string;
  /** 该章节是否为空（例如没有修复建议）。空章节会在导航里变淡但仍保留。 */
  muted?: boolean;
};

/**
 * ReaderShell 只做布局与导航，不关心内容怎么渲染。
 *
 * children 需要按 sections 的顺序给出对应的 DOM 节点，每个节点必须带
 * `id={section.id}` 才能被 observer 捕获。
 */
export function ReaderShell({
  sections,
  children,
  className,
}: {
  sections: ReaderSection[];
  children: React.ReactNode;
  className?: string;
}) {
  const [active, setActive] = React.useState<string>(sections[0]?.id ?? "");
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // 滚动高亮：取"进入视口上半部分"的最后一个章节作为当前章节。
  //
  // 阈值用 rootMargin 把判定线下移到距顶部 30% 处，这样章节标题刚进入
  // 阅读位置时就高亮，而不是等它滑到最顶端。
  React.useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;

    const targets = sections
      .map((s) => root.querySelector<HTMLElement>(`#${CSS.escape(s.id)}`))
      .filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // 一次可能有多条回调（快速滚动）；取最靠上的那条作为当前章节。
        const visible = entries
          .filter((e) => e.isIntersecting)
          .map((e) => ({ id: e.target.id, top: e.boundingClientRect.top }))
          .sort((a, b) => a.top - b.top);
        if (visible.length > 0) setActive(visible[0].id);
      },
      { root, rootMargin: "-12% 0px -70% 0px", threshold: 0 },
    );
    for (const el of targets) observer.observe(el);
    return () => observer.disconnect();
  }, [sections]);

  const jump = (id: string) => {
    const root = scrollRef.current;
    const el = root?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (!root || !el) return;
    // 用相对容器的偏移滚动，而不是 scrollIntoView：
    // scrollIntoView 会连带滚动整个页面，在嵌套滚动容器里会把外层布局也顶走。
    root.scrollTo({ top: el.offsetTop - root.offsetTop - 8, behavior: "smooth" });
    setActive(id);
  };

  return (
    <div className={cn("grid gap-4 lg:grid-cols-[188px_minmax(0,1fr)]", className)}>
      {/* 章节导航：桌面端吸顶，窄屏折叠成横向滚动条 */}
      <nav className="lg:sticky lg:top-4 lg:self-start">
        <div className="mb-1.5 hidden px-2 font-medium text-[10px] text-muted-foreground tracking-wide lg:block">
          目录
        </div>
        <ul className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
          {sections.map((s) => (
            <li key={s.id} className="shrink-0 lg:shrink">
              <button
                type="button"
                onClick={() => jump(s.id)}
                title={s.hint}
                className={cn(
                  "w-full rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                  active === s.id
                    ? "bg-primary/10 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  s.muted && active !== s.id && "opacity-55",
                )}
              >
                <span className="flex items-center gap-1.5">
                  {/* 当前章节左侧加一条短竖线，在长文档里更容易定位 */}
                  <span
                    className={cn(
                      "h-3 w-0.5 shrink-0 rounded-full transition-colors",
                      active === s.id ? "bg-primary" : "bg-transparent",
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div ref={scrollRef} className="min-w-0 lg:max-h-[calc(100vh-11rem)] lg:overflow-y-auto lg:pr-1">
        {children}
      </div>
    </div>
  );
}

/**
 * ReaderSection 是单个章节的容器：提供锚点、标题、以及章节间的分隔。
 *
 * 标题用 <h2>，与 Gatyusha 一致（报告是文档，不是仪表盘，语义化标题更利于
 * 屏幕阅读器和浏览器大纲）。
 */
export function ReaderSection({
  id,
  label,
  hint,
  empty,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  /** 章节没有内容时传 true：渲染一条"暂无"提示而不是空标题。 */
  empty?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-4 border-t pt-3 first:border-t-0 first:pt-0">
      <div className="mb-2">
        <h2 className="font-semibold text-sm tracking-tight">{label}</h2>
        {hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p>}
      </div>
      {empty ? <p className="text-muted-foreground text-xs">暂无内容</p> : children}
    </section>
  );
}
