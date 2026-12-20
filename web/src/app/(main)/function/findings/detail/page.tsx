/**
 * page.tsx：发现详情页，展示单条发现的概要、攻击链路、流量与复测面板，支持改严重度与处理状态。
 * 主要函数/类型：
 *   - FindingDetailPage / FindingDetailInner：经 api.getFinding 加载发现并渲染各标签页
 *   - FieldRow / fmtTime：右侧状态面板字段行与时间格式化
 */
"use client";

import * as React from "react";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BotIcon,
  BrainIcon,
  FileTextIcon,
  Loader2Icon,
  ShieldAlertIcon,
  SparklesIcon,
} from "lucide-react";
import { toast } from "sonner";

import { CopyButton } from "@/components/copy-button";
import { FindingAutoChat } from "@/components/finding-auto-chat";
import { FindingDetail } from "@/components/finding-detail";
import { FindingForensicsPanel } from "@/components/finding-forensics-panel";
import { FindingReproductionPanel } from "@/components/finding-reproduction-panel";
import { FindingReproPanel } from "@/components/finding-repro-panel";
import { FindingRetestPanel } from "@/components/finding-retest-panel";
import { FindingTrafficPanel } from "@/components/finding-traffic-panel";
import { Markdown } from "@/components/markdown";
import { StatusBadge } from "@/components/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { statusMeta } from "@/lib/status";
import type { Finding, FindingStatus, Severity } from "@/lib/types";
import { vulnClassLabel } from "@/lib/vulnclass";

import { FindingEditDialog } from "./finding-edit-dialog";
import { FindingLineageView } from "./lineage";

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const FINDING_STATUSES: FindingStatus[] = [
  "pending",
  "in_progress",
  "confirmed",
  "resolved",
  "fixed",
  "false_positive",
  "ignored",
  "duplicate",
  "risk_accepted",
];

function fmtTime(ts: string) {
  return new Date(ts).toLocaleString("zh-CN");
}

function usesStructuredReproduction(report: string) {
  return (
    /^##\s+(?:复现步骤|测试过程|复现过程)\s*$/im.test(report) && /^\s*(?:###\s*)?步骤\s*\d+[.、:：)）]/im.test(report)
  );
}

// FieldRow is one label/value line in the right-hand status panel.
function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <span className="shrink-0 pt-0.5 text-muted-foreground text-xs">{label}</span>
      <div className="flex min-w-0 flex-col items-end gap-1 text-right text-sm">{children}</div>
    </div>
  );
}

function FindingDetailInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";
  const contextTaskId = searchParams.get("context_task") ?? "";
  const backHref = contextTaskId ? `/function/tasks/detail?id=${contextTaskId}&tab=findings` : "/function/findings";
  const [finding, setFinding] = React.useState<Finding | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const [forensicsOpen, setForensicsOpen] = React.useState(false);
  // 只用于按钮文案（有缓存 = 查看攻击链路）；实际数据由抽屉自己拉。
  const [forensicsReady, setForensicsReady] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    api
      .findingForensics(id)
      .then((value) => {
        if (alive) setForensicsReady(value?.status === "done");
      })
      .catch(() => {
        // 仅用于按钮文案；失败时保持「还原攻击现场」。
      });
    return () => {
      alive = false;
    };
  }, [id]);
  const [loaded, setLoaded] = React.useState(false);
  // 初始 tab 支持从 URL 带过来（列表/报告/大屏跳转直接落到指定视图）。
  // 只白名单接受已知值，防止 `?tab=<乱填>` 落进一个没有任何内容的空白 tab。
  const initialTab = React.useMemo(() => {
    const raw = searchParams.get("tab") ?? "";
    return raw === "lineage" || raw === "evidence" || raw === "overview" ? raw : "overview";
    // searchParams 变化时不该重置用户已切换的 tab，所以只取首次值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams.get]);
  const [tab, setTab] = React.useState(initialTab);
  const loadSeq = React.useRef(0);
  const [reportGenerating, setReportGenerating] = React.useState(false);
  const [reportJob, setReportJob] = React.useState<import("@/lib/types").FindingReportJob | null>(null);
  const [autoChatOpen, setAutoChatOpen] = React.useState(false);
  const [reportChatOpen, setReportChatOpen] = React.useState(false);
  // 与列表页同一套兜底：name 缺失时用摘要，别让英文 vulnclass 占着标题位置。
  const title =
    finding?.name || finding?.summary || (finding?.vulnclass ? vulnClassLabel(finding.vulnclass) : "") || "未分类";

  const load = React.useCallback(() => {
    const seq = ++loadSeq.current;
    if (!id) {
      setFinding(null);
      setLoaded(true);
      return;
    }
    api
      .getFinding(id, contextTaskId || undefined)
      .then((f) => {
        if (loadSeq.current === seq) setFinding(f);
      })
      .catch(() => {
        if (loadSeq.current === seq) setFinding(null);
      })
      .finally(() => {
        if (loadSeq.current === seq) setLoaded(true);
      });
  }, [contextTaskId, id]);
  React.useEffect(() => {
    // id/context 切换时不能继续展示或编辑上一条发现。
    setFinding(null);
    setLoaded(false);
    load();
  }, [load]);

  const changeSeverity = React.useCallback(
    async (next: Severity) => {
      if (!finding || finding.inherited || next === finding.severity) return;
      const prev = finding.severity;
      setFinding({ ...finding, severity: next });
      try {
        const updated = await api.setFindingSeverity(id, next);
        setFinding((cur) => (cur?.id === finding.id ? updated : cur));
        toast.success(`严重等级已改为「${statusMeta("severity", next).label}」`);
      } catch (e) {
        setFinding((cur) => (cur?.id === finding.id ? { ...cur, severity: prev } : cur));
        toast.error(`更新失败：${(e as Error).message}`);
      }
    },
    [finding, id],
  );

  const changeStatus = React.useCallback(
    async (next: FindingStatus) => {
      if (!finding || finding.inherited || next === finding.status) return;
      const prev = finding.status;
      setFinding({ ...finding, status: next });
      try {
        const updated = await api.setFindingStatus(id, next);
        setFinding((cur) => (cur?.id === finding.id ? updated : cur));
        toast.success(`处理状态已改为「${statusMeta("finding", next).label}」`);
      } catch (e) {
        setFinding((cur) => (cur?.id === finding.id ? { ...cur, status: prev } : cur));
        toast.error(`更新失败：${(e as Error).message}`);
      }
    },
    [finding, id],
  );

  // 报告作业：作业由「发现入库」时创建、后台调度器按租约领取；排队中/生成中每 5s 刷新。
  React.useEffect(() => {
  	let alive = true;
  	let timer: ReturnType<typeof setTimeout>;
  	async function poll() {
  		try {
  			const job = await api.findingReportJob(id);
  			if (!alive) return;
  			setReportJob(job);
  			if (job && (job.status === "queued" || job.status === "running")) timer = setTimeout(poll, 5000);
  		} catch {
  			// 历史漏洞没有作业记录：静默忽略，不影响详情页。
  		}
  	}
  	void poll();
  	return () => {
  		alive = false;
  		clearTimeout(timer);
  	};
  }, [id]);

  const generateReport = React.useCallback(async () => {
    if (!finding || finding.inherited || reportGenerating) return;
    setReportGenerating(true);
    try {
      await api.generateFindingReport(id);
      toast.success("已提交生成请求，报告 Agent 将补全步骤与详细报告");
      // The reporter runs asynchronously. Refresh once after it has had a
      // chance to persist the report, while keeping the button available if
      // the run is delayed or interrupted.
      window.setTimeout(() => void load(), 2000);
    } catch (e) {
      toast.error(`提交生成请求失败：${(e as Error).message}`);
    } finally {
      setReportGenerating(false);
    }
  }, [finding, id, load, reportGenerating]);

  if (!finding) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="text-muted-foreground">{loaded ? `未找到发现 ${id}` : "加载中…"}</p>
        {loaded && (
          <Button asChild variant="outline">
            <Link href={backHref}>
              <ArrowLeftIcon /> 返回发现列表
            </Link>
          </Button>
        )}
      </div>
    );
  }

  const structuredReproduction = usesStructuredReproduction(finding.report || "");

  return (
    <>
      <Tabs value={tab} onValueChange={setTab} className="flex flex-1 flex-col gap-0">
        {/* Sticky header */}
        <header className="sticky top-0 z-10 flex flex-col gap-2 border-b bg-background/95 px-4 py-2.5 backdrop-blur lg:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="ghost" size="icon" className="size-7">
              <Link href={backHref}>
                <ArrowLeftIcon />
              </Link>
            </Button>
            <ShieldAlertIcon className="size-4 text-muted-foreground" />
            {finding.case_id ? (
              <Button asChild variant="outline" size="sm">
                <Link
                  href={`/function/findings/case?id=${finding.case_id}${contextTaskId ? `&context_task=${contextTaskId}` : ""}`}
                >
                  所属漏洞文件夹
                </Link>
              </Button>
            ) : null}
            <h1 className="max-w-md truncate font-semibold text-sm" title={title}>
              {title}
            </h1>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground text-xs">
              #{finding.id}
            </code>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <StatusBadge domain="severity" value={finding.severity} dot />
            <StatusBadge domain="finding" value={finding.status} dot />
            {!finding.inherited ? (
              <Button variant="outline" size="sm" onClick={() => setEditOpen(true)} title="编辑漏洞内容与备注">
                编辑
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAutoChatOpen(true)}
              title="在当前页面打开 Auto Agent 对话"
            >
              <BotIcon data-icon="inline-start" />
              询问 Auto Agent
            </Button>
            {!finding.inherited ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReportChatOpen(true)}
                title="打开当前漏洞报告撰写对话"
              >
                <FileTextIcon data-icon="inline-start" />
                调整报告
              </Button>
            ) : null}
            {reportJob ? (
            <Badge variant="outline">{REPORT_JOB_LABEL[reportJob.status] ?? reportJob.status}</Badge>
            ) : null}
            {(reportJob?.status === "failed" || reportJob?.status === "need_evidence" || reportJob?.status === "cancelled") ? (
            <Button variant="ghost" size="sm" onClick={() => void (reportJob && api.retryFindingReportJob(reportJob.id).then(() => setReportJob({ ...reportJob, status: "queued" })))}>
            重试报告
            </Button>
            ) : null}
            {(reportJob?.status === "queued" || reportJob?.status === "running") ? (
            <Button variant="ghost" size="sm" onClick={() => void (reportJob && api.cancelFindingReportJob(reportJob.id).then(() => setReportJob({ ...reportJob, status: "cancelled" })))}>
            取消生成
            </Button>
            ) : null}
            {finding.inherited && finding.source_task_id && (
              <Badge variant="outline">来源任务 #{finding.source_task_id} · 只读</Badge>
            )}
          </div>
          <TabsList>
            <TabsTrigger value="overview">概览</TabsTrigger>
            <TabsTrigger value="lineage">链路图</TabsTrigger>
            <TabsTrigger value="evidence">复现与证据</TabsTrigger>
            <TabsTrigger value="retest">复测过程</TabsTrigger>
          </TabsList>
        </header>

        {/* Tab content */}
        <div className="flex-1 p-4 lg:p-6">
          {/* 概览：左（摘要 + 证据）/ 右（状态区） */}
          <TabsContent value="overview" className="mt-0">
            {reportJob?.status === "need_evidence" ? (
            <Alert variant="destructive" className="mb-2">
            <AlertDescription>
            待补证：{reportJob.missing || "报告缺口未填写"}{reportJob.has_draft ? "；已保留草稿（未覆盖正式报告）。" : "。"}
            </AlertDescription>
            </Alert>
            ) : null}
            <div className="grid gap-4 lg:grid-cols-3">
              {/* 左栏 */}
              <div className="flex flex-col gap-4 lg:col-span-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-sm">备注</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {finding.remark ? (
                      <p className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{finding.remark}</p>
                    ) : (
                      <p className="text-muted-foreground text-sm">
                        {finding.inherited ? "（暂无备注）" : "暂无备注；点击右上角「编辑」可添加人工备注。"}
                      </p>
                    )}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle className="text-sm">摘要</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
                      {finding.summary || "（无摘要）"}
                    </p>
                  </CardContent>
                </Card>
                {structuredReproduction ? (
                  <FindingReproductionPanel finding={finding} contextTask={contextTaskId || undefined} />
                ) : (
                  <>
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-sm">证据 / PoC</CardTitle>
                      </CardHeader>
                      <CardContent>
                        {finding.evidence ? (
                          <pre className="max-h-[46vh] overflow-auto whitespace-pre-wrap rounded-md bg-muted px-3 py-2 font-mono text-xs">
                            {finding.evidence}
                          </pre>
                        ) : (
                          <p className="text-muted-foreground text-sm">（无证据）</p>
                        )}
                      </CardContent>
                    </Card>
                    <FindingTrafficPanel
                      key={`traffic:${id}`}
                      findingId={id}
                      contextTask={contextTaskId || undefined}
                      readOnly={finding.inherited}
                      onChanged={load}
                    />
                    <Card>
                      <CardHeader className="flex flex-row items-center justify-between">
                        <CardTitle className="text-sm">详细报告</CardTitle>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {finding.report && <CopyButton text={finding.report} successMessage="已复制详细报告" />}
                          {!finding.inherited ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void generateReport()}
                              disabled={reportGenerating}
                              title="由报告撰写 Agent 生成，不使用 Auto Agent"
                            >
                              {reportGenerating ? (
                                <Loader2Icon data-icon="inline-start" className="animate-spin" />
                              ) : (
                                <FileTextIcon data-icon="inline-start" />
                              )}
                              {finding.report ? "重新生成步骤与报告" : "生成步骤与报告"}
                            </Button>
                          ) : null}
                        </div>
                      </CardHeader>
                      <CardContent>
                        {finding.report_stale ? (
                          <Alert>
                            <AlertDescription>流量证据已变更，详细报告待更新。</AlertDescription>
                          </Alert>
                        ) : null}
                        {finding.report ? (
                          <Markdown text={finding.report} />
                        ) : (
                          <p className="text-muted-foreground text-sm">暂无详细报告。</p>
                        )}
                      </CardContent>
                    </Card>
                  </>
                )}
              </div>

              {/* 右栏：状态区 */}
              <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
                <Card className="h-fit">
                  <CardHeader>
                    <CardTitle className="text-sm">状态</CardTitle>
                  </CardHeader>
                  <CardContent className="divide-y">
                    {/* 漏洞 ID */}
                    <FieldRow label="漏洞 ID">
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground text-xs">
                        #{finding.id}
                      </code>
                    </FieldRow>

                    {/* 严重等级 */}
                    <FieldRow label="严重等级">
                      {finding.inherited ? (
                        <StatusBadge domain="severity" value={finding.severity} dot />
                      ) : (
                        <Select value={finding.severity} onValueChange={(v) => changeSeverity(v as Severity)}>
                          <SelectTrigger
                            size="sm"
                            className="h-7 w-auto border-none px-1 shadow-none focus-visible:ring-0"
                          >
                            <StatusBadge domain="severity" value={finding.severity} dot />
                          </SelectTrigger>
                          <SelectContent position="popper" align="end">
                            <SelectGroup>
                              {SEVERITIES.map((sv) => (
                                <SelectItem key={sv} value={sv}>
                                  {statusMeta("severity", sv).label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      )}
                    </FieldRow>

                    {/* 处理状态 */}
                    <FieldRow label="处理状态">
                      {finding.inherited ? (
                        <StatusBadge domain="finding" value={finding.status} dot />
                      ) : (
                        <Select value={finding.status} onValueChange={(v) => changeStatus(v as FindingStatus)}>
                          <SelectTrigger
                            size="sm"
                            className="h-7 w-auto border-none px-1 shadow-none focus-visible:ring-0"
                          >
                            <StatusBadge domain="finding" value={finding.status} dot />
                          </SelectTrigger>
                          <SelectContent position="popper" align="end">
                            <SelectGroup>
                              {FINDING_STATUSES.map((st) => (
                                <SelectItem key={st} value={st}>
                                  {statusMeta("finding", st).label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      )}
                    </FieldRow>

                    {/* 漏洞类型 */}
                    <FieldRow label="漏洞类型">
                      {finding.vulnclass ? (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs">{vulnClassLabel(finding.vulnclass)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </FieldRow>

                    {/* 涉及资产 */}
                    <FieldRow label="涉及资产">
                      {finding.assets && finding.assets.length > 0 ? (
                        <div className="flex flex-wrap justify-end gap-1">
                          {finding.assets.map((a) => (
                            <code
                              key={a.id}
                              className="max-w-[16rem] truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
                              title={`${a.type} · ${a.label}`}
                            >
                              {a.label}
                            </code>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </FieldRow>

                    {/* 所属任务 */}
                    <FieldRow label="所属任务">
                      {finding.task_id ? (
                        <Link
                          href={`/function/tasks/detail?id=${finding.task_id}`}
                          className="inline-flex max-w-[16rem] items-center gap-1 text-link hover:underline"
                          title={finding.task_description}
                        >
                          <span className="truncate">{finding.task_description || `#${finding.task_id}`}</span>
                          <ArrowUpRightIcon className="size-3 shrink-0" />
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—（任务已删除）</span>
                      )}
                    </FieldRow>

                    {/* 发现时间 */}
                    <FieldRow label="发现时间">
                      <span className="tabular-nums">{fmtTime(finding.ts)}</span>
                    </FieldRow>
                  </CardContent>
                </Card>
                <FindingReproPanel findingId={id} />
              </div>
            </div>
          </TabsContent>

          {/* 链路图：从任务初始节点回溯到本漏洞节点的攻击链路 */}
          {/* 复现与证据（ 证据驱动交付）：结构化复现过程分步 + 每步证据截图 +
            跳真实流量包 + AI 富化。组件按 node_id 取数，与详情页的 finding_id 口径不同，
            所以传整个 finding 让它自己解析 node_id。 */}
          <TabsContent value="evidence" className="mt-0">
            <FindingDetail finding={finding} onChanged={() => void load()} />
          </TabsContent>

          {/* 复测过程：与「复现与证据」同级的一等 tab。
              每次复测只追加一条记录，不改动上面的概览/复现/证据 —— 所以它必须是
              独立 tab（不是塞在概览右栏的小卡片），用户点进来才看得到完整历史。 */}
          <TabsContent value="retest" className="mt-0">
            <FindingRetestPanel
              key={`retest:${id}`}
              findingId={id}
              readOnly={finding.inherited}
              onCompleted={load}
            />
          </TabsContent>

          <TabsContent value="lineage" className="mt-0">
            <div className="flex flex-col gap-3">
              {/* 攻击现场还原的入口：链路图是简化版，这里给"完整复盘"。
                  已有缓存时文案变成「查看攻击链路」，点开就是报告。 */}
              <div className="flex flex-wrap items-center gap-2 rounded-none border bg-transparent px-3 py-2">
                <BrainIcon className="size-4 shrink-0 text-link" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-xs">攻击现场还原</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    复盘发现步骤、命令、意图来源与代码成因，生成可学习的完整报告
                  </p>
                </div>
                <Button size="sm" onClick={() => setForensicsOpen(true)}>
                  <SparklesIcon data-icon="inline-start" />
                  {forensicsReady ? "查看攻击链路" : "还原攻击现场"}
                </Button>
              </div>
              <FindingLineageView findingId={finding.id} />
            </div>
          </TabsContent>
        </div>
      </Tabs>
      <FindingEditDialog
        finding={finding}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={(updated) => {
          setFinding(updated);
          toast.success("已保存");
        }}
      />
      <FindingForensicsPanel findingId={finding.id} open={forensicsOpen} onOpenChange={setForensicsOpen} />
      <FindingAutoChat findingId={finding.id} findingTitle={title} open={autoChatOpen} onOpenChange={setAutoChatOpen} />
      <FindingAutoChat
        findingId={finding.id}
        findingTitle={title}
        agentKey="reporter"
        agentLabel="报告撰写 Agent"
        promptPlaceholder="描述要如何调整漏洞报告…"
        modal
        initialConversationId={finding.report_conversation_id}
        open={reportChatOpen}
        onOpenChange={setReportChatOpen}
      />
    </>
  );
}

// useSearchParams must sit under a Suspense boundary for static export.
export default function FindingDetailPage() {
  return (
    <React.Suspense fallback={null}>
      <FindingDetailInner />
    </React.Suspense>
  );
}

// REPORT_JOB_LABEL：报告作业状态中文标签（与后端 7 态一致；"待完善" 用 report_stale 派生）。
const REPORT_JOB_LABEL: Record<string, string> = {
  queued: "等待生成",
  running: "生成中",
  need_evidence: "待补证",
  completed: "报告完成",
  failed: "生成失败",
  cancelled: "已取消",
  superseded: "证据已更新",
};
