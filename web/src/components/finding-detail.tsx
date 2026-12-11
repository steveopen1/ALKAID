"use client";

import * as React from "react";

import {
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  ExternalLinkIcon,
  ImagePlusIcon,
  Link2Icon,
  Loader2Icon,
  PencilIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { ReaderSection, ReaderShell } from "@/components/finding-reader";
import { StatusBadge } from "@/components/status-badge";
import { CapturedTrafficViewer } from "@/components/traffic-evidence-viewer";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { t, ti } from "@/lib/i18n-lite";
import type {
  Enrichment,
  Finding,
  FindingEvidenceItem,
  FindingStatus,
  Reproduction,
  TrafficExchange,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUSES: FindingStatus[] = ["open", "confirmed", "fixed", "false_positive", "ignored"];
const SEVERITIES = ["critical", "high", "medium", "low"];

// openPacket opens the exact recorded packet in the 流量 page in a NEW TAB (so the
// finding stays open for side-by-side screenshotting).
function openPacket(exchangeId: string) {
  window.open(`/function/traffic?exchange=${encodeURIComponent(exchangeId)}`, "_blank", "noopener");
}

// FindingDetail is the shared rich body for a finding — used by both the global
// findings page and the task-detail findings tab. It lazy-loads the enrichment,
// offers "AI 分析", editable name/target/severity/status, and renders the
// structured sections (description / risk / remediation / evidence).
export function FindingDetail({ finding, onChanged }: { finding: Finding; onChanged?: () => void }) {
  const nodeId = finding.node_id || finding.id;
  const [enr, setEnr] = React.useState<Enrichment | null>(null);
  const [repro, setRepro] = React.useState<Reproduction | null>(null);
  const [analyzing, setAnalyzing] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [form, setForm] = React.useState({ name: "", target: "", severity: "", status: "open" });

  // Load persisted enrichment; also detect an in-flight AI-分析 job so returning to
  // this finding mid-analysis resumes the spinner (the job runs server-side and is
  // never lost to a page switch).
  React.useEffect(() => {
    let alive = true;
    api
      .findingDetail(nodeId)
      .then((r) => {
        if (!alive) return;
        setEnr(r.enrichment);
        setRepro(r.reproduction ?? null);
      })
      .catch(() => {});
    api
      .findingEnrichStatus(nodeId)
      .then((j) => {
        if (alive && j.status === "analyzing") setAnalyzing(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [nodeId]);

  // While a job is analyzing, poll status until it terminates. Runs whether the job
  // was started here (button) or detected on mount (resume). The generation can take
  // minutes for stored findings; polling keeps the UI honest without holding a request.
  React.useEffect(() => {
    if (!analyzing) return;
    let alive = true;
    const iv = setInterval(() => {
      api
        .findingEnrichStatus(nodeId)
        .then((j) => {
          if (!alive) return;
          if (j.status === "done") {
            if (j.enrichment) setEnr(j.enrichment);
            setAnalyzing(false);
            toast.success(t("findings.analyzeDone"));
            onChanged?.();
          } else if (j.status === "failed") {
            setAnalyzing(false);
            toast.error(ti("findings.analyzeFailed", { msg: j.error || "" }));
          } else if (j.status === "idle") {
            setAnalyzing(false); // job dropped (e.g. server restart) — stop the spinner
          }
        })
        .catch(() => {});
    }, 3000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [analyzing, nodeId, onChanged]);

  const name = enr?.name || finding.enr_name || finding.vulnclass;
  const target = enr?.target || finding.enr_target || "";
  const severity = enr?.severity || finding.severity;
  const status = (enr?.status || finding.status || "open") as FindingStatus;


  function startEdit() {
    setForm({ name, target, severity, status });
    setEditing(true);
  }
  function save() {
    persist(form);
    setEditing(false);
  }

  // persist writes the triage fields and, when confirming an un-enriched finding,
  // seamlessly picks up the auto-started 富化 (确认即富化): the server kicks the job,
  // we flip on the analyzing spinner and the existing poll streams in the result.
  function persist(patch: { name: string; target: string; severity: string; status: string }) {
    api
      .findingUpdate(nodeId, { ...patch, locale: "zh-CN" })
      .then((r) => {
        setEnr(r.enrichment);
        toast.success(t("findings.saved"));
        if (r.enriching) {
          setAnalyzing(true);
          toast.info(t("findings.autoEnriching"));
        }
        onChanged?.();
      })
      .catch((err) => toast.error((err as Error).message));
  }

  // setStatus flips just the status from the header pill (no edit mode) — the common
  // "triage → 已确认" action; confirming auto-enriches via persist().
  function setStatus(next: string) {
    if (next === status) return;
    persist({ name, target, severity, status: next });
  }

  // copyReport assembles a plain-markdown version of the whole finding (名称/严重度/
  // 目标/CVSS + 描述/风险/修复 + 结构化复现) to the clipboard — the 复制 button, for
  // pasting a single vuln into tickets/chat without exporting a full report.
  function copyReport() {
    const L: string[] = [`# ${name}`];
    const meta = [`${t("findings.colSeverity")}：${t(`status.severity.${severity}`)}`];
    if (target) meta.push(`${t("findings.colTarget")}：${target}`);
    if (enr && enr.cvss_score > 0)
      meta.push(`CVSS ${enr.cvss_score.toFixed(1)}${enr.cvss_vector ? ` ${enr.cvss_vector}` : ""}`);
    L.push(meta.join("　·　"));
    const desc = enr?.description?.length ? enr.description : finding.summary ? [finding.summary] : [];
    if (desc.length) L.push(`\n## ${t("findings.descLabel")}`, ...desc);
    if (enr?.risk_analysis?.length)
      L.push(`\n## ${t("findings.riskAnalysis")}`, ...enr.risk_analysis.map((r, i) => `${i + 1}. ${r}`));
    if (enr?.remediation?.length)
      L.push(`\n## ${t("findings.remediation")}`, ...enr.remediation.map((r, i) => `${i + 1}. ${r}`));
    if (repro?.entry_point || (repro?.steps?.length ?? 0) > 0) {
      L.push(`\n## ${t("findings.testProcess")}`);
      if (repro?.entry_point) L.push(`${t("findings.reproEntry")}：${repro.entry_point}`);
      (repro?.steps ?? []).forEach((st, i) => {
        const d = [st.expected, st.proves].filter(Boolean).join(" ｜ ");
        L.push(`\n${t("findings.reproStep")} ${i + 1}${d ? ` — ${d}` : ""}`);
        if (st.request?.trim()) L.push(st.request.trim());
        if (st.response?.trim()) L.push(`${t("findings.reproResponse")}:\n${st.response.trim()}`);
      });
    }
    navigator.clipboard.writeText(L.join("\n")).then(
      () => toast.success(t("findings.copied")),
      () => toast.error(t("findings.copyFailed")),
    );
  }

  // 章节定义：顺序即阅读顺序。空章节把 muted 置真，导航里变淡但仍可点，
  // 让读者明确知道"这一节没有内容"而不是"我是不是漏看了"。
  const readerSections = [
    { id: "sec-overview", label: t("findings.descLabel"), hint: "这是什么问题、影响哪个目标" },
    { id: "sec-repro", label: t("findings.testProcess"), hint: "分步复现，每步可展开真实流量包" },
    {
      id: "sec-impact",
      label: t("findings.riskAnalysis"),
      hint: "为什么会发生、能造成什么后果",
      muted: !(enr?.risk_analysis?.length ?? 0),
    },
    {
      id: "sec-remediation",
      label: t("findings.remediation"),
      hint: "客户方开发可以照此整改",
      muted: !(enr?.remediation?.length ?? 0),
    },
    { id: "sec-traffic", label: t("findings.evidence"), hint: "支撑结论的真实流量记录" },
  ];

  return (
    <div className="min-w-0 space-y-3 px-2 py-2">
      {/* ── header: name + badges + actions ── */}
      {editing ? (
        <div className="flex flex-col gap-2 rounded-md border bg-background p-3">
          <Input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder={t("findings.colName")}
          />
          <div className="flex flex-wrap gap-2">
            <Input
              value={form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
              placeholder={t("findings.colTarget")}
              className="w-56"
            />
            <Select value={form.severity} onValueChange={(v) => setForm({ ...form, severity: v })}>
              <SelectTrigger size="sm" className="w-28">
                <SelectValue placeholder={t("findings.colSeverity")} />
              </SelectTrigger>
              <SelectContent>
                {SEVERITIES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`status.severity.${s}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger size="sm" className="w-32">
                <SelectValue placeholder={t("findings.statusLabel")} />
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`status.findingStatus.${s}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" onClick={save}>
              <CheckIcon /> {t("common.save")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(false)}>
              <XIcon /> {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {/* row 1: name + severity + interactive status pill + actions */}
          <div className="flex items-center gap-2.5">
            <span className="min-w-0 flex-1 truncate font-semibold text-base tracking-tight" title={name}>
              {name}
            </span>
            <StatusBadge domain="severity" value={severity} dot />
            {/* 状态下拉 pill：直接改状态/确认，无需进编辑；选"已确认"即触发后台自动富化 */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  title={t("findings.statusLabel")}
                >
                  <StatusBadge
                    domain="findingStatus"
                    value={status}
                    dot
                    className="cursor-pointer transition hover:brightness-95"
                  />
                  <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[8.5rem]">
                <DropdownMenuRadioGroup value={status} onValueChange={setStatus}>
                  {STATUSES.map((sv) => (
                    <DropdownMenuRadioItem key={sv} value={sv} className="gap-2">
                      <StatusBadge domain="findingStatus" value={sv} dot />
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <div className="flex shrink-0 gap-1.5">
              <Button size="sm" variant="ghost" onClick={copyReport} title={t("findings.copyReport")}>
                <CopyIcon /> <span className="hidden lg:inline">{t("findings.copyReport")}</span>
              </Button>
              <Button size="sm" variant="outline" onClick={startEdit}>
                <PencilIcon /> {t("findings.edit")}
              </Button>
            </div>
          </div>
          {/* row 2: target + CVSS (wraps freely, never affects the actions) */}
          {(target || (enr && enr.cvss_score > 0)) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
              {target && (
                <code className="max-w-full break-all rounded bg-muted px-1.5 py-0.5 font-mono">{target}</code>
              )}
              {enr && enr.cvss_score > 0 && (
                <span className="break-all">
                  {t("findings.cvss")} {enr.cvss_score.toFixed(1)}
                  {enr.cvss_vector ? ` · ${enr.cvss_vector}` : ""}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── analyzing / not-analyzed hint ── */}
      {analyzing && (
        <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <Loader2Icon className="size-3 animate-spin" /> {t("findings.analyzingHint")}
        </p>
      )}

      {/* ── 正文：左侧章节导航 + 右侧分节阅读 ──
          章节顺序按"先判断这是什么、再看他怎么证明、最后怎么修"排，
          和交付报告的阅读顺序一致。空章节也保留（导航里变淡），
          避免读者以为"没看到"和"不存在"是两回事。 */}
      <ReaderShell sections={readerSections}>
        <div className="space-y-4">
          {/* 1. 漏洞概述 */}
          <ReaderSection
            id="sec-overview"
            label={t("findings.descLabel")}
            hint="这是什么问题、影响哪个目标"
            empty={(enr?.description?.length ? enr.description : finding.summary ? [finding.summary] : []).length === 0}
          >
            {(enr?.description?.length ? enr.description : finding.summary ? [finding.summary] : []).map((p, i) => (
              <p key={i} className="break-words text-sm leading-relaxed">
                {p}
              </p>
            ))}
            {enr?.module && <Meta label={t("findings.module")}>{enr.module}</Meta>}
          </ReaderSection>

          {/* 2. 复现步骤与证据 —— 报告的核心：能照着做出来 */}
          <ReaderSection id="sec-repro" label={t("findings.testProcess")} hint="分步复现过程，每步可展开真实流量包">
            <ReproductionSection nodeId={String(nodeId)} repro={repro} blocks={enr?.test_process ?? []} bare />
          </ReaderSection>

          {/* 3. 影响与根因 + 4. 修复建议：优先 enrichment；缺失时回退读报告正文。
              背景：结构化富化依赖「AI 分析」那条独立 LLM 链路（已下线），
              报告 Markdown（findings.report）的「根因分析 / 修复建议」是当前唯一权威来源。 */}
          {(() => {
            const risk = enr?.risk_analysis?.length ? enr.risk_analysis : reportBullets(finding.report, ["根因分析", "影响与根因", "风险分析"]);
            const fix = enr?.remediation?.length ? enr.remediation : reportBullets(finding.report, ["修复建议", "修复方案", "整改建议"]);
            return (
              <>
                <ReaderSection id="sec-impact" label={t("findings.riskAnalysis")} hint="为什么会发生、能造成什么后果" empty={risk.length === 0}>
                  {risk.length ? (
                    <ol className="ml-4 list-decimal space-y-1 break-words text-sm">
                      {risk.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ol>
                  ) : null}
                </ReaderSection>
                <ReaderSection id="sec-remediation" label={t("findings.remediation")} hint="客户方开发可以照此整改" empty={fix.length === 0}>
                  {fix.length ? (
                    <ol className="ml-4 list-decimal space-y-1 break-words text-sm">
                      {fix.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ol>
                  ) : null}
                </ReaderSection>
              </>
            );
          })()}

          {/* 5. 关联流量：证据来源，可进截图模式复核 */}
          <ReaderSection id="sec-traffic" label={t("findings.evidence")} hint="支撑结论的真实流量记录">
            <TrafficLinksSection nodeId={String(nodeId)} bare />
          </ReaderSection>
        </div>
      </ReaderShell>
    </div>
  );
}

// TrafficLinksSection 展示该漏洞关联的真实流量（证据来源）：每条可「截图」进截图模式、可解除关联。
function TrafficLinksSection({ nodeId, bare = false }: { nodeId: string; bare?: boolean }) {
  const [items, setItems] = React.useState<TrafficExchange[]>([]);
  const [shot, setShot] = React.useState<TrafficExchange | null>(null);

  const load = React.useCallback(() => {
    api
      .findingTrafficList(nodeId)
      .then(setItems)
      .catch(() => {});
  }, [nodeId]);
  React.useEffect(() => {
    load();
  }, [load]);

  if (items.length === 0) return null;

  function unlink(ex: TrafficExchange) {
    api
      .findingTrafficUnlink(nodeId, ex.id)
      .then(load)
      .catch((e) => toast.error((e as Error).message));
  }

  const body = (
    <>
      <div className="min-w-0 space-y-1">
        {items.map((ex) => (
          <div key={ex.id} className="group flex items-center gap-2 rounded-md border px-2 py-1.5">
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{ex.method}</span>
            <span
              className={cn(
                "shrink-0 font-mono font-semibold text-xs tabular-nums",
                ex.status >= 500
                  ? "text-red-500"
                  : ex.status >= 400
                    ? "text-amber-500"
                    : ex.status >= 300
                      ? "text-blue-500"
                      : "text-emerald-500",
              )}
            >
              {ex.status}
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left font-mono text-muted-foreground text-xs hover:text-link hover:underline"
              title={t("findings.jumpTrafficHint")}
              onClick={() => openPacket(ex.id)}
            >
              {ex.url}
            </button>
            <Button variant="ghost" size="sm" className="h-7 shrink-0 gap-1" onClick={() => openPacket(ex.id)}>
              <ExternalLinkIcon className="size-3.5" /> {t("findings.jumpTraffic")}
            </Button>
            <Button variant="ghost" size="sm" className="h-7 shrink-0 gap-1" onClick={() => setShot(ex)}>
              <CameraIcon className="size-3.5" /> {t("traffic.shotMode")}
            </Button>
            <button
              type="button"
              aria-label={t("findings.unlinkTraffic")}
              className="shrink-0 rounded p-1 text-destructive opacity-0 transition hover:bg-destructive/10 group-hover:opacity-100"
              onClick={() => unlink(ex)}
            >
              <Trash2Icon className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
      <CapturedTrafficViewer id={shot?.id ?? null} onClose={() => setShot(null)} />
    </>
  );
  if (bare) return body;
  return (
    <Section
      label={
        <span className="inline-flex items-center gap-1.5">
          <Link2Icon className="size-3.5" />
          {t("findings.linkedTraffic")}
          <span className="tabular-nums">· {items.length}</span>
        </span>
      }
    >
      {body}
    </Section>
  );
}

// ReproductionSection 渲染复现过程并把证据截图按【步骤】归位：
//  - 有结构化 reproduction（agent 就地记录）→ 显式分步：入口/前置头 + 每步(说明+逐字请求) + 该步证据上传区 + 来源脚注 + 概览证据区。
//  - 否则 → 平铺 test_process（兼容旧富化）+ 单一证据区。
// 证据与步骤的对应：finding_evidence.step_index == 步骤号(1..N)，0 = 概览/未归属。
function ReproductionSection({
  nodeId,
  repro,
  blocks,
  /** true = 标题由外层 ReaderSection 提供，本组件只渲染内容，避免标题出现两次。 */
  bare = false,
}: {
  nodeId: string;
  repro: Reproduction | null;
  blocks: { type: string; content: string }[];
  bare?: boolean;
}) {
  const [items, setItems] = React.useState<FindingEvidenceItem[]>([]);
  const [lightbox, setLightbox] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    api
      .findingEvidenceList(nodeId)
      .then(setItems)
      .catch(() => {});
  }, [nodeId]);
  React.useEffect(() => {
    load();
  }, [load]);

  const byStep = React.useMemo(() => {
    const m = new Map<number, FindingEvidenceItem[]>();
    for (const it of items) {
      const k = it.evidence.step_index || 0;
      (m.get(k) ?? m.set(k, []).get(k)!).push(it);
    }
    return m;
  }, [items]);

  const steps = repro?.steps ?? [];
  const hasStructured = steps.length > 0 || !!repro?.entry_point;

  const inner = (
    <>
      <div className="min-w-0 space-y-3">
        {hasStructured ? (
          <>
            {/* 入口点 / 前置条件 */}
            {(repro?.entry_point || (repro?.prerequisites?.length ?? 0) > 0) && (
              <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                {repro?.entry_point && (
                  <p className="break-words">
                    <span className="text-muted-foreground">{t("findings.reproEntry")}：</span>
                    <code className="break-all font-mono">{repro.entry_point}</code>
                  </p>
                )}
                {(repro?.prerequisites?.length ?? 0) > 0 && (
                  <div className="mt-1">
                    <span className="text-muted-foreground">{t("findings.reproPrereq")}：</span>
                    <ul className="ml-4 list-disc break-words">
                      {repro?.prerequisites?.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {/* 分步：每步 说明 + 逐字请求 + 该步证据 */}
            {steps.map((st, i) => {
              const n = i + 1;
              const desc = [st.expected, st.proves].filter(Boolean).join(" ｜ ");
              return (
                <div key={n} className="rounded-md border px-3 py-2">
                  <div className="flex items-baseline gap-2">
                    <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-link text-xs tabular-nums">
                      {t("findings.reproStep")} {n}
                    </span>
                    {desc && <span className="min-w-0 flex-1 break-words text-sm">{desc}</span>}
                    {st.exchange_id && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto h-6 shrink-0 gap-1 self-start px-2 text-xs"
                        title={t("findings.jumpTrafficHint")}
                        onClick={() => openPacket(st.exchange_id!)}
                      >
                        <ExternalLinkIcon className="size-3.5" /> {t("findings.jumpTraffic")}
                      </Button>
                    )}
                  </div>
                  {/* 关键请求/响应（agent 记录的标准 HTTP 报文关键部分）；完整流量包靠步骤头部「查看流量包」跳转。 */}
                  {st.request?.trim() && (
                    <pre className="mt-1.5 min-w-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded bg-muted px-3 py-2 font-mono text-xs">
                      {st.request}
                    </pre>
                  )}
                  {st.response?.trim() && (
                    <>
                      <div className="mt-1.5 font-medium text-muted-foreground text-xs">
                        {t("findings.reproResponse")}
                      </div>
                      <pre className="mt-0.5 min-w-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded bg-muted px-3 py-2 font-mono text-xs">
                        {st.response}
                      </pre>
                    </>
                  )}
                  <EvidenceStrip
                    nodeId={nodeId}
                    stepIndex={n}
                    items={byStep.get(n) ?? []}
                    onZoom={setLightbox}
                    onChanged={load}
                    suggestedCaption={
                      (st.proves || st.expected || "").trim()
                        ? `${t("findings.reproStep")} ${n}：${(st.proves || st.expected || "").trim().split("\n")[0].slice(0, 120)}`
                        : undefined
                    }
                  />
                </div>
              );
            })}
            {repro?.provenance && (
              <p className="break-words text-muted-foreground text-xs">
                {t("findings.reproProvenance")}：{repro.provenance}
              </p>
            )}
            {/* 概览/未归属证据 */}
            <div className="rounded-md border border-dashed px-3 py-2">
              <div className="mb-1 font-medium text-muted-foreground text-xs">{t("findings.reproOverviewShots")}</div>
              <EvidenceStrip
                nodeId={nodeId}
                stepIndex={0}
                items={byStep.get(0) ?? []}
                onZoom={setLightbox}
                onChanged={load}
              />
            </div>
          </>
        ) : (
          <>
            {/* 旧富化：平铺 test_process */}
            {blocks.length > 0 && (
              <div className="min-w-0 space-y-1.5">
                {blocks.map((b, i) =>
                  b.type === "code" ? (
                    <pre
                      key={i}
                      className="min-w-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 font-mono text-xs"
                    >
                      {b.content}
                    </pre>
                  ) : (
                    <p key={i} className="break-words text-sm leading-relaxed">
                      {b.content}
                    </p>
                  ),
                )}
              </div>
            )}
            <div className="rounded-md border border-dashed px-3 py-2">
              <div className="mb-1 inline-flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
                <ImagePlusIcon className="size-3.5" />
                {t("findings.evidenceShots")}
              </div>
              <EvidenceStrip
                nodeId={nodeId}
                stepIndex={0}
                items={byStep.get(0) ?? []}
                onZoom={setLightbox}
                onChanged={load}
              />
            </div>
          </>
        )}
      </div>

      {lightbox && (
        // biome-ignore lint/a11y/noStaticElementInteractions: click-anywhere to dismiss
        // biome-ignore lint/a11y/useKeyWithClickEvents: 灯箱遮罩靠 Esc / 关闭按钮退出，遮罩本身不必可聚焦
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          onClick={() => setLightbox(null)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setLightbox(null);
          }}
        >
          <img src={lightbox} alt="evidence" className="max-h-full max-w-full rounded-md object-contain shadow-2xl" />
          <button
            type="button"
            aria-label={t("common.close")}
            className="absolute top-4 right-4 rounded-full bg-background/90 p-2 shadow"
            onClick={() => setLightbox(null)}
          >
            <XIcon className="size-5" />
          </button>
        </div>
      )}
    </>
  );
  // bare 模式（外层已有标题）只返回内容；否则自己套一层 Section 标题。
  return bare ? inner : <Section label={t("findings.testProcess")}>{inner}</Section>;
}

// EvidenceStrip 是一个步骤（或概览区）下的证据截图条：缩略图 + 图注(失焦存) + 删除 + 上传(绑定 stepIndex)。
function EvidenceStrip({
  nodeId,
  stepIndex,
  items,
  onZoom,
  onChanged,
  suggestedCaption,
}: {
  nodeId: string;
  stepIndex: number;
  items: FindingEvidenceItem[];
  onZoom: (url: string) => void;
  onChanged: () => void;
  // Step-derived caption (from the agent's 复现 step text); pre-fills empty captions so
  // 图注 is auto-written yet editable. New uploads already carry a server-derived caption.
  suggestedCaption?: string;
}) {
  const [uploading, setUploading] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  async function doUpload(files: File[]) {
    if (!files.length) return;
    setUploading(true);
    try {
      for (const f of files) {
        await api.findingEvidenceUpload(nodeId, f, "", stepIndex);
      }
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  function onFiles(files: FileList | null) {
    if (files?.length) doUpload(Array.from(files));
  }
  // 粘贴截图：截图后直接 Ctrl/Cmd+V 粘到该步（聚焦上传区后粘贴），省去"先存盘再上传"。
  function onPaste(e: React.ClipboardEvent) {
    const imgs = Array.from(e.clipboardData?.items ?? [])
      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
      .map((it) => it.getAsFile())
      .filter((f): f is File => !!f);
    if (imgs.length) {
      e.preventDefault();
      doUpload(imgs);
    }
  }
  function onDrop(e: React.DragEvent) {
    const imgs = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("image/"));
    if (imgs.length) {
      e.preventDefault();
      doUpload(imgs);
    }
  }

  function saveCaption(it: FindingEvidenceItem, caption: string) {
    if (caption === it.evidence.caption) return;
    api
      .findingEvidenceUpdate(nodeId, it.evidence.id, {
        caption,
        step_index: it.evidence.step_index,
        sort_order: it.evidence.sort_order,
      })
      .then(onChanged)
      .catch((e) => toast.error((e as Error).message));
  }

  function remove(it: FindingEvidenceItem) {
    api
      .findingEvidenceDelete(nodeId, it.evidence.id)
      .then(onChanged)
      .catch((e) => toast.error((e as Error).message));
  }

  return (
    <div className="mt-2 flex flex-wrap gap-2.5">
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif"
        multiple
        hidden
        onChange={(e) => onFiles(e.target.files)}
      />
      {items.map((it) => (
        <figure key={it.evidence.id} className="group relative w-40 overflow-hidden rounded-md border bg-card">
          {/* biome-ignore lint/a11y/noStaticElementInteractions: click-to-zoom thumbnail */}
          <img
            src={it.url}
            alt={it.evidence.caption || "evidence"}
            className="h-24 w-full cursor-zoom-in bg-muted object-cover"
            aria-label={it.evidence.caption || "evidence"}
            onClick={() => onZoom(it.url)}
            onKeyDown={(e) => {
              // 缩略图可点击放大 —— 键盘用户也要能放大（Enter/Space）。
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onZoom(it.url);
              }
            }}
          />
          <button
            type="button"
            aria-label={t("findings.deleteShot")}
            className="absolute top-1 right-1 rounded bg-background/80 p-1 text-destructive opacity-0 shadow-sm transition hover:bg-background group-hover:opacity-100"
            onClick={() => remove(it)}
          >
            <Trash2Icon className="size-3.5" />
          </button>
          <input
            defaultValue={it.evidence.caption || suggestedCaption || ""}
            placeholder={t("findings.shotCaption")}
            className="w-full border-t bg-transparent px-2 py-1 text-xs outline-none placeholder:text-muted-foreground/60 focus:bg-muted/40"
            onBlur={(e) => saveCaption(it, e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
        </figure>
      ))}
      {/* 可点击/拖拽/粘贴 的上传区：点"选择文件"开文件框；聚焦此区后 Ctrl/Cmd+V 粘贴截图；或直接拖图进来 */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: focusable paste/drop zone */}
      <div
        onPaste={onPaste}
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
        aria-label={t("findings.uploadShot")}
        className="flex h-[116px] w-40 flex-col items-center justify-center gap-1 rounded-md border border-dashed text-muted-foreground outline-none transition hover:border-primary hover:text-link focus:border-primary focus:ring-2 focus:ring-primary/30 aria-disabled:opacity-60"
        aria-disabled={uploading}
      >
        {uploading ? <Loader2Icon className="size-4 animate-spin" /> : <ImagePlusIcon className="size-4" />}
        <span className="px-1 text-center text-xs leading-tight">
          {uploading ? t("findings.uploadingShot") : t("findings.pasteOrDrop")}
        </span>
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
          className="text-[10px] text-link underline-offset-2 hover:underline disabled:opacity-60"
        >
          {t("findings.chooseFile")}
        </button>
      </div>
    </div>
  );
}

function Section({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-center gap-2 border-border/60 border-b pb-1 font-semibold text-foreground text-sm tracking-tight">
        <span className="h-3.5 w-1 rounded-full bg-primary/70" />
        {label}
      </div>
      {children}
    </div>
  );
}
function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span>{children}</span>
    </div>
  );
}

// reportBullets 从报告 Markdown 抽某一节的要点列表。
// 用于「AI 分析」下线后以报告正文作为根因/修复的数据源：报告是唯一权威，
// enrichment 缺失时章节不再空白。
function reportBullets(report: string | undefined | null, headings: string[]): string[] {
  const text = report ?? "";
  const pattern = new RegExp(`^##\\s+(?:${headings.join("|")})\\s*$`, "im");
  const match = text.match(pattern);
  if (!match || match.index === undefined) return [];
  const tail = text.slice(match.index + match[0].length);
  const end = tail.search(/^##\\s+/m);
  const body = (end >= 0 ? tail.slice(0, end) : tail).trim();
  return body
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.、)）])\s*/, "").trim())
    .filter((line) => line && !/^```/.test(line));
}
