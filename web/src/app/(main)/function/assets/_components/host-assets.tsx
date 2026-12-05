/**
 * host-assets.tsx：宿主标签页的资产表格，按企业分组展示主域名/子域名/IP/服务，选中行联动其发现列表。
 * 主要函数/类型：
 *   - HostAssets：表格主体，选中行后经 api.findingsPage 拉取该宿主资产下的发现
 */
"use client";

import { useEffect, useState } from "react";

import { Globe, Loader2, RotateCcw } from "lucide-react";

import { InlineCopy } from "@/components/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { AssetHostRow, Finding, Severity } from "@/lib/types";
import { cn } from "@/lib/utils";

const severityText: Record<Severity, string> = { critical: "严重", high: "高危", medium: "中危", low: "低危" };
const severityClass: Record<Severity, string> = {
  critical: "bg-red-600 text-white",
  high: "bg-orange-500 text-white",
  medium: "bg-yellow-500 text-black",
  low: "bg-slate-500 text-white",
};

export function HostAssets({
  rows,
  selectedKey,
  onSelect,
}: {
  rows: AssetHostRow[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
}) {
  const selected = rows.find((row) => row.key === selectedKey) ?? null;
  const [findings, setFindings] = useState<Finding[]>([]);
  const [findingTotal, setFindingTotal] = useState(0);
  const [loadingFindings, setLoadingFindings] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!selected) {
      setFindings([]);
      setFindingTotal(0);
      return;
    }
    let cancelled = false;
    setLoadingFindings(true);
    setError("");
    api
      .findingsPage({ page: 1, pageSize: 50, sort: "severity", assetIDs: selected.asset_ids })
      .then((result) => {
        if (cancelled) return;
        setFindings(result.items ?? []);
        setFindingTotal(result.total ?? 0);
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : String(err)))
      .finally(() => !cancelled && setLoadingFindings(false));
    return () => {
      cancelled = true;
    };
  }, [selected]);

  let previousCompany = "";
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[1120px] table-fixed text-sm">
          <thead className="bg-muted/40">
            <tr className="border-b text-left">
              <th className="w-[96px] px-4 py-3 font-medium whitespace-nowrap">企业</th>
              <th className="w-[170px] px-4 py-3 font-medium whitespace-nowrap">主域名</th>
              <th className="w-[230px] px-4 py-3 font-medium whitespace-nowrap">子域名</th>
              <th className="w-[140px] px-4 py-3 font-medium whitespace-nowrap">IP</th>
              <th className="px-4 py-3 font-medium whitespace-nowrap">应用 / 服务 / 接口</th>
              <th className="w-[200px] px-4 py-3 text-right font-medium whitespace-nowrap">发现数</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const company = row.company_name || "未归属";
              const showCompany = company !== previousCompany;
              previousCompany = company;
              const primarySubdomain = row.subdomains[0] ?? "";
              return (
                <tr
                  key={row.key}
                  tabIndex={0}
                  aria-pressed={selectedKey === row.key}
                  className={`cursor-pointer border-b outline-none transition-colors last:border-0 focus-visible:ring-2 focus-visible:ring-ring ${selectedKey === row.key ? "bg-muted" : "hover:bg-muted/40"}`}
                  onClick={() => onSelect(selectedKey === row.key ? null : row.key)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelect(selectedKey === row.key ? null : row.key);
                    }
                  }}
                >
                  <td className="truncate px-4 py-3 font-medium" title={company}>{showCompany ? company : ""}</td>
                  <td className="overflow-hidden px-4 py-3">
                    <span className="group flex items-center gap-1">
                      <span className="truncate">{row.root_domain || "—"}</span>
                      <InlineCopy text={row.root_domain} label="复制主域名" />
                    </span>
                  </td>
                  <td className="overflow-hidden px-4 py-3">
                    <span className="group flex items-center gap-1">
                      <span className="truncate">{primarySubdomain || "—"}</span>
                      <InlineCopy text={primarySubdomain} label="复制子域名" />
                    </span>
                    {row.subdomains.length > 1 && (
                      <span className="ml-2 text-xs text-muted-foreground" title={row.subdomains.slice(1).join("\n")}>
                        +{row.subdomains.length - 1} 其他
                      </span>
                    )}
                  </td>
                  <td className="overflow-hidden px-4 py-3 font-mono text-xs">
                    <span className="group flex items-center gap-1">
                      <span className="truncate">{row.ip || "—"}</span>
                      <InlineCopy text={row.ip} label="复制 IP" />
                    </span>
                  </td>
                  <td className="max-w-[360px] px-4 py-3">
                    <div className="truncate" title={row.services.map((service) => service.label).join("\n")}>
                      {row.services[0]?.label || "—"}
                      {row.services.length > 1 && (
                        <span className="ml-2 text-xs text-muted-foreground">+{row.services.length - 1}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {row.critical > 0 && <Badge className="bg-red-600 text-white">严 {row.critical}</Badge>}
                      {row.high > 0 && <Badge className="bg-orange-500 text-white">高 {row.high}</Badge>}
                      {row.medium > 0 && <Badge className="bg-yellow-500 text-black">中 {row.medium}</Badge>}
                      {row.low > 0 && <Badge className="bg-slate-500 text-white">低 {row.low}</Badge>}
                      <span className="ml-1 font-medium">{row.finding_count}</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selected && (
        <section className="rounded-md border">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <Globe className="size-4" />
                {selected.ip} 的发现
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {selected.root_domain || "裸 IP"} · {findingTotal} 条
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onSelect(null)}>
              <RotateCcw className="size-4" />
              取消筛选
            </Button>
          </div>
          {loadingFindings ? (
            <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              加载发现…
            </div>
          ) : error ? (
            <div className="p-4 text-sm text-destructive">{error}</div>
          ) : findings.length === 0 ? (
            <div className="p-6 text-sm text-muted-foreground">该宿主暂无发现。</div>
          ) : (
            <div className="divide-y">
              {findings.map((finding) => (
                <article key={finding.id} className="grid gap-2 px-4 py-3 md:grid-cols-[minmax(3.5rem,auto)_minmax(0,1fr)_auto] md:items-start">
                  {/* shrink-0 + whitespace-nowrap：严重度徽章不能被压窄。
                      此前 grid 的 auto 列在窄容器里会被挤到极窄，徽章内文字
                      被迫逐字换行，把标题列也带成一行一个字。 */}
                  <Badge className={cn("shrink-0 self-start whitespace-nowrap", severityClass[finding.severity])}>
                    {severityText[finding.severity]}
                  </Badge>
                  <div className="min-w-0">
                    <div className="font-medium break-words">{finding.name || finding.vulnclass}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {finding.vulnclass} · {finding.summary || "暂无摘要"}
                    </div>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {finding.task_description || `任务 #${finding.task_id || "—"}`}
                  </span>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
