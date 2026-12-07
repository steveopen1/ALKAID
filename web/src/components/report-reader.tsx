/**
 * report-reader.tsx：项目报告的「左目录 + 右正文」阅读器。
 *
 * 为什么需要：
 *   报告是一整篇 Markdown（实测 186 条发现、26 万字）。之前直接把整篇丢进
 *   Markdown 组件，结果是一条无限长的流水账——读者既找不到某条漏洞，
 *   也不知道总共有多少条、哪条最严重。
 *
 *   Gatyusha 的报告页是「左侧漏洞列表 + 右侧单条详情」，读者点哪条看哪条。
 *   这里复刻的正是这个结构。
 *
 * 解析策略（不引入 Markdown 解析依赖）：
 *   报告由后端固定模板生成，结构稳定：
 *     # 标题
 *     （资产清单 / 任务目标 / 生成时间）
 *     ## 摘要
 *     - 确认发现：N 个
 *     - 资产：...
 *     ## 发现
 *     ### 1. [CRITICAL] 名称
 *     正文...
 *     **PoC / 证据：**
 *     ...
 *     ### 2. [HIGH] ...
 *
 *   所以按行扫描 `### N. [SEVERITY] 名称` 切分即可，比上解析器更可控——
 *   一旦模板变了，正则失配会直接退化成"整篇平铺"，而不是悄悄丢内容。
 */
"use client";

import * as React from "react";

import { ChevronDownIcon, SearchIcon } from "lucide-react";

import { Markdown } from "@/components/markdown";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type ReportFinding = {
  /** 报告内的序号（1-based）。 */
  index: number;
  /** critical / high / medium / low / info。 */
  severity: string;
  /** 标题（去掉序号与严重度后的部分）。 */
  title: string;
  /** 该条的完整正文（含 PoC/证据段）。 */
  body: string;
};

export type ParsedReport = {
  /** 报告主标题（第一个 # 行）。 */
  title: string;
  /** 标题与「## 摘要」之前的内容（资产清单、任务目标、生成时间）。 */
  preamble: string;
  /** 「## 摘要」一节的内容。 */
  summary: string;
  /** 按严重度排序后的发现列表。 */
  findings: ReportFinding[];
  /** 无法解析出发现时，整篇原文（退化为平铺阅读）。 */
  raw: string;
};

const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

/** 严重度 → 徽标配色。与全局 severity 语义色保持一致。 */
const SEVERITY_TONE: Record<string, string> = {
  critical: "bg-rose-500/15 text-rose-600 dark:text-rose-300",
  high: "bg-orange-500/15 text-orange-600 dark:text-orange-300",
  medium: "bg-amber-500/15 text-amber-600 dark:text-amber-300",
  low: "bg-sky-500/15 text-sky-600 dark:text-sky-300",
  info: "bg-muted text-muted-foreground",
};

const SEVERITY_LABEL: Record<string, string> = {
  critical: "严重",
  high: "高危",
  medium: "中危",
  low: "低危",
  info: "信息",
};

/**
 * 解析报告 Markdown。
 *
 * 关键取舍：**不猜结构**。如果没有 `## 发现` 或一条 `###` 都没匹配到，
 * 就返回 findings=[] 并把原文放进 raw，让调用方退化成平铺——这比
 * "尽力拼凑出一堆错误的条目"要好，读者至少不会看到错的内容。
 */
export function parseReport(md: string): ParsedReport {
  const lines = md.split(/\r?\n/);
  const out: ParsedReport = { title: "", preamble: "", summary: "", findings: [], raw: md };

  const titleIdx = lines.findIndex((l) => /^#\s+/.test(l));
  if (titleIdx >= 0) out.title = lines[titleIdx].replace(/^#\s+/, "").trim();

  // 定位三个关键锚点
  const summaryIdx = lines.findIndex((l) => /^##\s*摘要\s*$/.test(l));
  const findingsIdx = lines.findIndex((l) => /^##\s*发现\s*$/.test(l));

  // 前言：标题之后、摘要之前
  if (titleIdx >= 0) {
    let end = lines.length;
    if (summaryIdx >= 0) end = summaryIdx;
    else if (findingsIdx >= 0) end = findingsIdx;
    out.preamble = lines
      .slice(titleIdx + 1, end)
      .join("\n")
      .trim();
  }

  // 摘要：从「## 摘要」到「## 发现」
  if (summaryIdx >= 0) {
    const end = findingsIdx > summaryIdx ? findingsIdx : lines.length;
    out.summary = lines
      .slice(summaryIdx + 1, end)
      .join("\n")
      .trim();
  }

  // 发现：从「## 发现」开始按 ### 切分
  if (findingsIdx >= 0) {
    const tail = lines.slice(findingsIdx + 1);
    // 匹配 `### 12. [CRITICAL] 标题` / `### 12. [严重] 标题`（兼容中文严重度）
    const headRe = /^###\s*(\d+)[.、]\s*\[([^\]]+)\]\s*(.*)$/;
    const marks: { line: number; index: number; severity: string; title: string }[] = [];
    tail.forEach((l, i) => {
      const m = l.match(headRe);
      if (!m) return;
      marks.push({
        line: i,
        index: Number(m[1]),
        severity: m[2].trim().toLowerCase(),
        title: m[3].trim(),
      });
    });

    for (let i = 0; i < marks.length; i++) {
      const start = marks[i].line + 1;
      const end = i + 1 < marks.length ? marks[i + 1].line : tail.length;
      out.findings.push({
        index: marks[i].index,
        severity: marks[i].severity,
        title: marks[i].title,
        body: tail.slice(start, end).join("\n").trim(),
      });
    }

    // 按严重度排序：客户最关心 CRITICAL，不该埋在 186 条中间。
    // 同严重度内保持原序号顺序（报告里的序号本身有意义，可能被引用）。
    out.findings.sort((a, b) => {
      const sa = SEVERITY_ORDER[a.severity] ?? 9;
      const sb = SEVERITY_ORDER[b.severity] ?? 9;
      if (sa !== sb) return sa - sb;
      return a.index - b.index;
    });
  }

  return out;
}

/** 统计各严重度条数，用于顶部概览。 */
export function countBySeverity(findings: ReportFinding[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of findings) out[f.severity] = (out[f.severity] ?? 0) + 1;
  return out;
}

/**
 * ReportReader 是报告页的主体：左侧发现列表（可搜索），右侧单条正文。
 *
 * 选择"列表 + 详情"而不是"可折叠长列表"的理由：
 *   186 条折叠列表仍是 186 个 DOM 节点全展开，滚动和搜索都卡；
 *   而且读者通常只关心一条，没必要把其余 185 条都渲染一遍。
 */
export function ReportReader({ parsed }: { parsed: ParsedReport }) {
  const [q, setQ] = React.useState("");
  const [activeIdx, setActiveIdx] = React.useState<number | null>(null);

  const filtered = React.useMemo(() => {
    const kw = q.trim().toLowerCase();
    if (!kw) return parsed.findings;
    return parsed.findings.filter((f) => `${f.title} ${f.severity} ${f.body}`.toLowerCase().includes(kw));
  }, [parsed.findings, q]);

  // 选中项：默认第一条（按严重度排序后的第一条 = 最严重的那条）。
  const active = parsed.findings.find((f) => f.index === activeIdx) ?? filtered[0] ?? parsed.findings[0] ?? null;

  if (parsed.findings.length === 0) {
    // 解析不出结构就整篇平铺：宁可给原始内容，也不要展示一个空页面。
    return <Markdown text={parsed.raw} />;
  }

  // 与外层参数栏叠加时 1024px 放不下两列固定宽度，改用 xl 断点。
  return (
    <div className="grid gap-3 xl:grid-cols-[300px_minmax(0,1fr)]">
      {/* ── 左侧：发现列表 ── */}
      <div className="flex min-h-0 flex-col gap-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`搜索 ${parsed.findings.length} 条发现`}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <div className="max-h-[calc(100vh-20rem)] min-h-0 overflow-y-auto rounded-lg border">
          {filtered.length === 0 ? (
            <p className="p-4 text-center text-muted-foreground text-xs">没有匹配的发现</p>
          ) : (
            filtered.map((f) => (
              <button
                key={f.index}
                type="button"
                onClick={() => setActiveIdx(f.index)}
                className={cn(
                  "flex w-full items-start gap-2 border-b px-2.5 py-2 text-left transition-colors last:border-b-0",
                  active?.index === f.index ? "bg-primary/8" : "hover:bg-muted/50",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 shrink-0 rounded px-1 py-0.5 font-medium text-[9px]",
                    SEVERITY_TONE[f.severity] ?? SEVERITY_TONE.info,
                  )}
                >
                  {SEVERITY_LABEL[f.severity] ?? f.severity}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="mr-1 font-mono text-[10px] text-muted-foreground tabular-nums">#{f.index}</span>
                  <span className="line-clamp-2 text-xs leading-snug">{f.title}</span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* ── 右侧：单条详情 ── */}
      <div className="min-w-0">
        {active ? (
          <article className="rounded-lg border">
            <header className="border-b px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 font-medium text-[10px]",
                    SEVERITY_TONE[active.severity] ?? SEVERITY_TONE.info,
                  )}
                >
                  {SEVERITY_LABEL[active.severity] ?? active.severity}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">#{active.index}</span>
              </div>
              <h2 className="mt-1.5 font-semibold text-sm leading-snug">{active.title}</h2>
            </header>
            <div className="max-h-[calc(100vh-22rem)] overflow-y-auto px-4 py-3">
              <Markdown text={active.body} />
            </div>
          </article>
        ) : (
          <p className="text-muted-foreground text-sm">选择左侧一条发现查看详情</p>
        )}
      </div>
    </div>
  );
}

/**
 * ReportHeader：报告概览条（标题 + 严重度分布 + 折叠的前言/摘要）。
 *
 * 前言里是资产清单和任务目标——内容有用但很长，默认折叠，
 * 避免一进页面就被几百行资产列表推走。
 */
export function ReportHeader({ parsed }: { parsed: ParsedReport }) {
  const [open, setOpen] = React.useState(false);
  const counts = React.useMemo(() => countBySeverity(parsed.findings), [parsed.findings]);
  const total = parsed.findings.length;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="min-w-0 flex-1 truncate font-semibold text-base" title={parsed.title}>
          {parsed.title || "渗透测试报告"}
        </h1>
        <span className="text-muted-foreground text-xs tabular-nums">{total} 条发现</span>
        {/* 严重度分布：用纯色块 + 数字，不用图表——条数不多时图表反而是噪音 */}
        <div className="flex items-center gap-1.5">
          {(["critical", "high", "medium", "low"] as const).map((sev) =>
            counts[sev] ? (
              <span
                key={sev}
                className={cn("rounded px-1.5 py-0.5 font-medium text-[10px] tabular-nums", SEVERITY_TONE[sev])}
              >
                {SEVERITY_LABEL[sev]} {counts[sev]}
              </span>
            ) : null,
          )}
        </div>
      </div>

      {(parsed.preamble || parsed.summary) && (
        <div className="rounded-md border bg-muted/20">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="flex w-full items-center gap-1 px-3 py-1.5 text-left text-[11px] text-muted-foreground hover:text-foreground"
          >
            <ChevronDownIcon className={cn("size-3 transition-transform", !open && "-rotate-90")} />
            {open ? "收起范围与摘要" : "展开范围与摘要"}
          </button>
          {open && (
            <div className="space-y-2 border-t px-3 py-2">
              {parsed.summary && <Markdown text={parsed.summary} />}
              {parsed.preamble && (
                <details className="min-w-0">
                  <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">
                    测试范围与任务信息
                  </summary>
                  <div className="mt-1">
                    <Markdown text={parsed.preamble} />
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
