/**
 * report-tab.tsx：任务报告面板 —— 生成 / 预览 / 导出。
 *
 * 之前这里只有一个只读的 Markdown 文本块：后端其实已经具备完整能力
 * （docx/md 双格式、异步生成、章节勾选、模板与封面元数据、客户交付链接、
 * 历史报告列表），但前端一个都没接上，用户只能看一段固定文字。
 *
 * 现在的结构参照成熟交付系统的报告页：
 *
 *   左侧：生成参数（标题/客户/格式/模板） + 章节勾选
 *   右侧：正文预览（Markdown 渲染）
 *
 * 为什么章节要做成"可勾选"而不是固定五章：
 *   给客户的报告经常要裁剪——内部复盘要完整 5 章，初步交付可能只给综述 +
 *   测试详情，渗透过程类报告不一定要"系统等级评定"。写死章节等于逼用户
 *   在 Word 里手删。
 */
"use client";

import * as React from "react";

import Link from "next/link";

import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  HistoryIcon,
  Loader2Icon,
  RefreshCwIcon,
  Share2Icon,
} from "lucide-react";
import { toast } from "sonner";

import { parseReport, ReportHeader, ReportReader } from "@/components/report-reader";
import { Button } from "@/components/ui/button";
import { ReportJobsStrip } from "./report-jobs-strip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { ReportTemplate } from "@/lib/types";
import { cn, copyText } from "@/lib/utils";

/** 报告的五个章节。id 与后端 reportx 的 ch1..ch5 一一对应。 */
const CHAPTERS = [
  { id: 1, label: "综述", hint: "项目背景、服务成果、整改结论" },
  { id: 2, label: "测试信息", hint: "人员信息、测试流程" },
  { id: 3, label: "测试详情", hint: "每个漏洞的复现与影响" },
  { id: 4, label: "漏洞等级评定", hint: "CVSS 评级依据" },
  { id: 5, label: "系统等级评定", hint: "整体风险结论" },
] as const;

type GenState = { status: string; error?: string; filename?: string };

export function ReportTab({ taskId }: { taskId: string }) {
  // ── 报告正文（Markdown）──
  const [report, setReport] = React.useState<string>("");
  const [loading, setLoading] = React.useState(true);
  const [copied, setCopied] = React.useState(false);

  // ── 生成参数 ──
  const [title, setTitle] = React.useState("");
  const [client, setClient] = React.useState("");
  const [format, setFormat] = React.useState<"docx" | "md">("docx");
  const [templateId, setTemplateId] = React.useState<number>(0);
  const [templates, setTemplates] = React.useState<ReportTemplate[]>([]);
  // 默认全选：不传 chapters 时后端也是全选，这里显式保存以便界面能反映真实状态。
  const [chapters, setChapters] = React.useState<number[]>(CHAPTERS.map((c) => c.id));

  // ── 生成任务状态 ──
  const [gen, setGen] = React.useState<GenState | null>(null);
  const [generating, setGenerating] = React.useState(false);

  const loadReport = React.useCallback(() => {
    setLoading(true);
    api
      .report(taskId)
      .then((text) => setReport(text))
      .catch(() => setReport(""))
      .finally(() => setLoading(false));
  }, [taskId]);

  React.useEffect(() => {
    loadReport();
  }, [loadReport]);

  // 模板列表：拉失败不阻塞页面（没有模板也能生成，只是封面用全局设置）。
  React.useEffect(() => {
    api
      .reportTemplates()
      .then((list) => setTemplates(list ?? []))
      .catch(() => setTemplates([]));
  }, []);

  /** 轮询生成状态。docx 要起 python 子进程，几秒到几十秒都正常。 */
  const pollStatus = React.useCallback(async () => {
    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const st = await api.reportStatus(taskId);
        setGen(st);
        if (st.status === "done") {
          setGenerating(false);
          toast.success(`报告已生成：${st.filename ?? "完成"}`);
          loadReport(); // 拿最新正文
          return;
        }
        if (st.status === "failed") {
          setGenerating(false);
          toast.error(st.error || "报告生成失败");
          return;
        }
      } catch {
        // 单次轮询失败不终止：网络抖动不该让用户以为生成挂了。
      }
    }
    setGenerating(false);
    toast.error("报告生成超时，请稍后在报告管理中查看");
  }, [taskId, loadReport]);

  const generate = () => {
    setGenerating(true);
    setGen({ status: "generating" });
    // 全选时不传 chapters：后端"不传 = 全选"，避免拼串在多语言环境下出岔子。
    const selected = chapters.length === CHAPTERS.length ? undefined : chapters;
    api
      .reportGenerate(taskId, {
        title: title || undefined,
        client: client || undefined,
        format,
        templateId: templateId || undefined,
        chapters: selected,
      })
      .then(() => pollStatus())
      .catch((e) => {
        setGenerating(false);
        toast.error(e instanceof Error ? e.message : "发起生成失败");
      });
  };

  const download = () => {
    // 直接用 <a> 触发下载：带 Authorization 的 fetch + blob 会在大文件上吃内存。
    const a = document.createElement("a");
    a.href = api.reportDownloadUrl(taskId);
    a.click();
  };

  const copy = async () => {
    if (!report) return;
    if (await copyText(report)) {
      setCopied(true);
      toast.success("已复制 Markdown");
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error("复制失败，请手动选择文本复制");
    }
  };

  const toggleChapter = (id: number) => {
    setChapters((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].sort((a, b) => a - b)));
  };

  const busy = generating || gen?.status === "generating";

  // 解析报告结构：186 条约 26 万字，必须拆成「列表 + 单条详情」才读得动。
  // useMemo 避免每次渲染重扫全文。
  const parsed = React.useMemo(() => parseReport(report), [report]);

  // 用 xl 而不是 lg：这一层里面还嵌着报告阅读器的列表列。
  // 1024px 下两层固定列叠加会把正文区压到 2px（实测标题逐字竖排），
  // 所以 1024 先上下堆叠，1280 起才并排。
  return (
    <div className="grid gap-3 xl:grid-cols-[300px_minmax(0,1fr)]">
    	{/* 报告作业：本任务的漏洞报告是否写完（完成/待完善/待补证）+ 批量补齐入口 */}
    	<div className="col-span-full">
    		<ReportJobsStrip taskId={taskId} />
    	</div>
      {/* ── 左栏：生成参数 + 章节 ── */}
      <div className="flex flex-col gap-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileTextIcon className="size-4" />
              生成报告
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <div className="space-y-1">
              <label className="font-medium text-[11px]" htmlFor="rp-title">
                报告标题
              </label>
              <Input
                id="rp-title"
                value={title}
                placeholder="留空自动生成"
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-[11px]" htmlFor="rp-client">
                客户名称
              </label>
              <Input
                id="rp-client"
                value={client}
                placeholder="显示在封面"
                onChange={(e) => setClient(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="font-medium text-[11px]" htmlFor="rp-format">
                  格式
                </label>
                <select
                  id="rp-format"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as "docx" | "md")}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="docx">Word (.docx)</option>
                  <option value="md">Markdown (.md)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[11px]" htmlFor="rp-template">
                  模板
                </label>
                <select
                  id="rp-template"
                  value={templateId}
                  onChange={(e) => setTemplateId(Number(e.target.value))}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value={0}>默认</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" onClick={generate} disabled={busy || chapters.length === 0}>
                {busy ? <Loader2Icon className="size-3.5 animate-spin" /> : <FileTextIcon className="size-3.5" />}
                {busy ? "生成中…" : "生成"}
              </Button>
              <Button size="sm" variant="outline" onClick={download} disabled={busy}>
                <DownloadIcon className="size-3.5" />
                下载
              </Button>
            </div>

            {/* 生成失败要把原因说清楚：docx 缺依赖、LLM 报错、超时都不一样 */}
            {gen?.status === "failed" && (
              <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2 py-1.5">
                <AlertTriangleIcon className="mt-0.5 size-3 shrink-0 text-destructive" />
                <p className="text-[10px] text-destructive leading-relaxed">{gen.error || "生成失败"}</p>
              </div>
            )}
            {gen?.status === "generating" && (
              <p className="text-[10px] text-muted-foreground">
                Word 报告需要起文档生成进程，通常几秒到几十秒，可留在本页等待。
              </p>
            )}
          </CardContent>
        </Card>

        {/* 章节勾选：控制报告包含哪几章 */}
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className="text-sm">包含章节</CardTitle>
            <span className="text-[10px] text-muted-foreground tabular-nums">
              {chapters.length}/{CHAPTERS.length}
            </span>
          </CardHeader>
          <CardContent className="space-y-1">
            {CHAPTERS.map((c) => {
              const on = chapters.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggleChapter(c.id)}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                    on ? "bg-primary/5" : "hover:bg-muted/50",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
                    )}
                  >
                    {on && <CheckIcon className="size-2.5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-xs">{c.label}</span>
                    <span className="mt-0.5 block text-[10px] text-muted-foreground leading-tight">{c.hint}</span>
                  </span>
                </button>
              );
            })}
            {chapters.length === 0 && <p className="text-[10px] text-destructive">至少要选一章，否则报告只有封面。</p>}
          </CardContent>
        </Card>
      </div>

      {/* ── 右栏：正文预览 ── */}
      <Card className="flex min-h-0 flex-col">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileTextIcon className="size-4" />
            报告正文
            {report && (
              <span className="font-normal text-[10px] text-muted-foreground">
                约 {report.length.toLocaleString()} 字
              </span>
            )}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            {/* 跳到报告管理：本任务生成过多份报告时，那里能看全部历史 */}
            <Button size="xs" variant="ghost" asChild>
              <Link href="/function/reports">
                <HistoryIcon className="size-3" />
                历史报告
              </Link>
            </Button>
            <Button size="xs" variant="ghost" onClick={loadReport} disabled={loading}>
              <RefreshCwIcon className={cn("size-3", loading && "animate-spin")} />
              刷新
            </Button>
            {report && (
              <>
                <Button size="xs" variant="outline" onClick={copy}>
                  {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                  复制
                </Button>
                <ShareLinkButton taskId={taskId} />
              </>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col p-0">
          <div className="min-h-[24rem] px-4 pb-4">
            {loading ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-muted-foreground text-sm">
                <Loader2Icon className="size-6 animate-spin opacity-40" />
                加载中…
              </div>
            ) : report ? (
              // 26 万字、186 条发现：必须拆成「左列表 + 右详情」才读得动
              <div className="space-y-3">
                <ReportHeader parsed={parsed} />
                <ReportReader parsed={parsed} />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-muted-foreground text-sm">
                <FileTextIcon className="size-8 opacity-40" />
                暂无报告。填写左侧参数后点「生成」。
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * 客户交付链接。
 *
 * 单独抽出来是因为它有独立的状态机（生成中 / 已有链接 / 复制），
 * 混在父组件里会让父组件的状态更乱。分享动作本身需要登录，
 * 链接是短期免登录的——这个区别要在 UI 上说清楚。
 */
function ShareLinkButton({ taskId }: { taskId: string }) {
  const [busy, setBusy] = React.useState(false);
  const [link, setLink] = React.useState<string>("");

  const create = () => {
    setBusy(true);
    // 用当前任务最新的报告记录 id：先查列表拿到属于本任务的那条。
    api
      .reports()
      .then((list) => {
        const mine = list
          .filter((r) => String(r.task_id ?? "") === String(taskId))
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        const latest = mine[0];
        if (!latest) {
          toast.error("还没有生成过报告，无法创建交付链接");
          return;
        }
        return api.reportShare(latest.id).then((r) => {
          setLink(r.url);
          toast.success(`交付链接已创建，${r.days} 天内有效`);
        });
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "创建交付链接失败"))
      .finally(() => setBusy(false));
  };

  return (
    <Button
      size="xs"
      variant="outline"
      disabled={busy}
      onClick={() => {
        if (link) {
          void copyText(link).then((ok) => {
            if (ok) toast.success("已复制交付链接");
            else toast.error("复制失败");
          });
          return;
        }
        create();
      }}
      title={link ? "点击复制链接" : "生成短期免登录下载链接"}
    >
      {busy ? <Loader2Icon className="size-3 animate-spin" /> : <Share2Icon className="size-3" />}
      {link ? "复制链接" : "交付链接"}
    </Button>
  );
}
