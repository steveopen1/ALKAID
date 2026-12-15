"use client";

import * as React from "react";

import { Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { statusMeta } from "@/lib/status";
import { type Finding, type FindingStatus, MAX_FINDING_REMARK_RUNES, type Severity } from "@/lib/types";
import { cn } from "@/lib/utils";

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

type FindingDraft = {
  name: string;
  vulnclass: string;
  severity: Severity;
  status: FindingStatus;
  summary: string;
  evidence: string;
  report: string;
  remark: string;
};

function draftFromFinding(f: Finding): FindingDraft {
  return {
    name: f.name ?? "",
    vulnclass: f.vulnclass,
    severity: f.severity,
    status: f.status,
    summary: f.summary,
    evidence: f.evidence,
    report: f.report ?? "",
    remark: f.remark ?? "",
  };
}

export function FindingEditDialog({
  finding,
  open,
  onOpenChange,
  onSaved,
}: {
  finding: Finding;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (updated: Finding) => void;
}) {
  const [draft, setDraft] = React.useState<FindingDraft>(() => draftFromFinding(finding));
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setDraft(draftFromFinding(finding));
    }
  }, [open, finding]);

  const trimmedRemark = draft.remark.trim();
  const remarkRunes = Array.from(trimmedRemark).length;
  const remarkTooLong = remarkRunes > MAX_FINDING_REMARK_RUNES;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || remarkTooLong) return;

    const patchPayload: Parameters<typeof api.updateFinding>[1] = {};
    const nextName = draft.name.trim();
    const nextVulnClass = draft.vulnclass.trim();
    const nextSummary = draft.summary.trim();
    const nextEvidence = draft.evidence.trim() ? draft.evidence : "";
    const nextReport = draft.report.trim() ? draft.report : "";

    if (nextName !== (finding.name ?? "").trim()) patchPayload.name = nextName;
    if (nextVulnClass !== finding.vulnclass.trim()) patchPayload.vulnclass = nextVulnClass;
    if (draft.severity !== finding.severity) patchPayload.severity = draft.severity;
    if (draft.status !== finding.status) patchPayload.status = draft.status;
    if (nextSummary !== finding.summary.trim()) patchPayload.summary = nextSummary;
    if (nextEvidence !== finding.evidence) patchPayload.evidence = nextEvidence;
    if (nextReport !== (finding.report ?? "")) patchPayload.report = nextReport;
    if (trimmedRemark !== (finding.remark ?? "").trim()) patchPayload.remark = trimmedRemark;

    if (Object.keys(patchPayload).length === 0) {
      onOpenChange(false);
      return;
    }

    setSaving(true);
    try {
      const updated = await api.updateFinding(finding.id, patchPayload);
      onSaved(updated);
      onOpenChange(false);
    } catch (err) {
      toast.error(`保存失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-6 py-4">
          <DialogTitle>编辑漏洞</DialogTitle>
          <DialogDescription>修改漏洞名称、类别、等级、状态、摘要、证据、详细报告与人工备注。</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="finding-edit-name">漏洞名称</Label>
              <Input
                id="finding-edit-name"
                autoFocus
                value={draft.name}
                onChange={(e) => setDraft((cur) => ({ ...cur, name: e.target.value }))}
                placeholder="可读标题，留空回退类别"
                disabled={saving}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="finding-edit-vulnclass">漏洞类别</Label>
                <Input
                  id="finding-edit-vulnclass"
                  value={draft.vulnclass}
                  onChange={(e) => setDraft((cur) => ({ ...cur, vulnclass: e.target.value }))}
                  placeholder="如 sqli / xss"
                  disabled={saving}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>严重等级</Label>
                <Select
                  value={draft.severity}
                  onValueChange={(v) => setDraft((cur) => ({ ...cur, severity: v as Severity }))}
                  disabled={saving}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {SEVERITIES.map((sv) => (
                        <SelectItem key={sv} value={sv}>
                          {statusMeta("severity", sv).label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>处理状态</Label>
                <Select
                  value={draft.status}
                  onValueChange={(v) => setDraft((cur) => ({ ...cur, status: v as FindingStatus }))}
                  disabled={saving}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {FINDING_STATUSES.map((st) => (
                        <SelectItem key={st} value={st}>
                          {statusMeta("finding", st).label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="finding-edit-remark">人工备注</Label>
                <span
                  className={cn("text-xs tabular-nums", remarkTooLong ? "text-destructive" : "text-muted-foreground")}
                >
                  {remarkRunes} / {MAX_FINDING_REMARK_RUNES}
                </span>
              </div>
              <Textarea
                id="finding-edit-remark"
                rows={3}
                value={draft.remark}
                onChange={(e) => setDraft((cur) => ({ ...cur, remark: e.target.value }))}
                placeholder="复核/排查备忘，最多 2000 字"
                aria-invalid={remarkTooLong}
                disabled={saving}
              />
              {remarkTooLong ? (
                <p role="alert" className="text-destructive text-xs">
                  备注最多 {MAX_FINDING_REMARK_RUNES} 个字符
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="finding-edit-summary">摘要</Label>
              <Textarea
                id="finding-edit-summary"
                rows={3}
                value={draft.summary}
                onChange={(e) => setDraft((cur) => ({ ...cur, summary: e.target.value }))}
                placeholder="一句话摘要"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="finding-edit-evidence">证据 / PoC</Label>
              <Textarea
                id="finding-edit-evidence"
                rows={4}
                className="font-mono text-xs"
                value={draft.evidence}
                onChange={(e) => setDraft((cur) => ({ ...cur, evidence: e.target.value }))}
                placeholder="证据与复现要点"
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="finding-edit-report">详细报告（Markdown）</Label>
              <Textarea
                id="finding-edit-report"
                rows={6}
                className="font-mono text-xs"
                value={draft.report}
                onChange={(e) => setDraft((cur) => ({ ...cur, report: e.target.value }))}
                placeholder="Markdown 报告正文"
                disabled={saving}
              />
            </div>
          </div>

          <DialogFooter className="mx-0 mb-0 border-t px-6 py-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              取消
            </Button>
            <Button type="submit" disabled={saving || remarkTooLong}>
              {saving ? <Loader2Icon data-icon="inline-start" className="animate-spin" /> : null}
              {saving ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
