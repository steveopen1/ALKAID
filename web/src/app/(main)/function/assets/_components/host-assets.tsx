/**
 * host-assets.tsx：宿主标签页的资产表格，按企业分组展示主域名/子域名/IP/服务，选中行联动其发现列表。
 * 主要函数/类型：
 *   - HostAssets：表格主体，选中行后经 api.findingsPage 拉取该宿主资产下的发现
 */
"use client";

import { useEffect, useState } from "react";

import Link from "next/link";

import { Globe, Loader2 } from "lucide-react";

import { InlineCopy } from "@/components/copy-button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import type { AssetHostRow, AssetIconItem, Finding, Severity } from "@/lib/types";
import { cn } from "@/lib/utils";

const severityText: Record<Severity, string> = { critical: "严重", high: "高危", medium: "中危", low: "低危" };
const severityClass: Record<Severity, string> = {
  critical: "bg-red-600 text-white",
  high: "bg-orange-500 text-white",
  medium: "bg-yellow-500 text-black",
  low: "bg-slate-500 text-white",
};

function HostFavicon({ host, icon }: { host?: string; icon?: AssetIconItem }) {
  const [failed, setFailed] = useState(false);
  if (!host) return null;
  if (icon?.has_icon && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={api.assetIconUrl(icon.host, icon.fetched_at)}
        alt=""
        className="size-4 shrink-0 rounded-sm"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return <Globe className="size-3.5 shrink-0 text-muted-foreground/60" />;
}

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
  const [icons, setIcons] = useState<Record<string, AssetIconItem>>({});

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .assetIcons()
        .then((r) => {
          if (!alive) return;
          setIcons(Object.fromEntries(r.items.map((item) => [item.host.toLowerCase(), item])));
        })
        .catch(() => {
          // 图标只是装饰；失败不影响资产表格。
        });
    void load();
    const timer = setInterval(load, 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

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
              <th className="w-[96px] whitespace-nowrap px-4 py-3 font-medium">企业</th>
              <th className="w-[170px] whitespace-nowrap px-4 py-3 font-medium">主域名</th>
              <th className="w-[230px] whitespace-nowrap px-4 py-3 font-medium">子域名</th>
              <th className="w-[140px] whitespace-nowrap px-4 py-3 font-medium">IP</th>
              <th className="whitespace-nowrap px-4 py-3 font-medium">应用 / 服务 / 接口</th>
              <th className="w-[200px] whitespace-nowrap px-4 py-3 text-right font-medium">发现数</th>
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
                  <td className="truncate px-4 py-3 font-medium" title={company}>
                    {showCompany ? company : ""}
                  </td>
                  <td className="overflow-hidden px-4 py-3">
                    <span className="group flex items-center gap-1.5">
                      <HostFavicon
                        host={row.root_domain || row.ip}
                        icon={icons[(row.root_domain || row.ip || "").toLowerCase()]}
                      />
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
                      <span className="ml-2 text-muted-foreground text-xs" title={row.subdomains.slice(1).join("\n")}>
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
                        <span className="ml-2 text-muted-foreground text-xs">+{row.services.length - 1}</span>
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

      {/* 宿主发现：改为右侧抽屉。
          之前是内嵌在表格下方的一段，三列 grid 在窄容器里会把正文列压成 0
          （任务描述常是一整条 URL，auto 列按 max-content 撑到上千像素），
          表现就是正文逐字竖排。抽屉里单列堆叠，不存在列宽竞争。 */}
      <Sheet open={selected !== null} onOpenChange={(open) => !open && onSelect(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-xl">
          {selected && (
            <>
              <SheetHeader className="border-b p-4 pr-12">
                <SheetTitle className="flex items-center gap-2 text-sm">
                  <Globe className="size-4 shrink-0" />
                  <span className="min-w-0 truncate">{selected.ip} 的发现</span>
                  <span className="shrink-0 font-normal text-muted-foreground text-xs tabular-nums">
                    {findingTotal} 条
                  </span>
                </SheetTitle>
                <SheetDescription className="truncate text-xs">{selected.root_domain || "裸 IP"}</SheetDescription>
              </SheetHeader>

              <ScrollArea className="min-h-0 flex-1">
                {loadingFindings ? (
                  <div className="flex items-center gap-2 p-6 text-muted-foreground text-sm">
                    <Loader2 className="size-4 animate-spin" />
                    加载发现…
                  </div>
                ) : error ? (
                  <div className="p-4 text-destructive text-sm">{error}</div>
                ) : findings.length === 0 ? (
                  <div className="p-6 text-muted-foreground text-sm">该宿主暂无发现。</div>
                ) : (
                  <div className="flex flex-col gap-2 p-3">
                    {findings.map((finding) => (
                      <article key={finding.id} className="rounded-md border px-3 py-2.5">
                        <div className="flex items-start gap-2">
                          <Badge
                            className={cn("shrink-0 self-start whitespace-nowrap", severityClass[finding.severity])}
                          >
                            {severityText[finding.severity]}
                          </Badge>
                          <Link
                            href={`/function/findings/detail/?id=${finding.id}`}
                            className="min-w-0 flex-1 font-medium text-sm leading-snug [overflow-wrap:anywhere] hover:text-primary hover:underline"
                            title={finding.name || finding.vulnclass}
                          >
                            {finding.name || finding.vulnclass}
                          </Link>
                        </div>
                        {/* 摘要里常带长 URL：anywhere 才能在抽屉宽度内正常折行 */}
                        <p className="mt-1 line-clamp-4 text-muted-foreground text-xs leading-relaxed [overflow-wrap:anywhere]">
                          {finding.summary || "暂无摘要"}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-muted-foreground/70">
                          <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono">{finding.vulnclass}</span>
                          <span className="min-w-0 flex-1 truncate">
                            {finding.task_description || `任务 #${finding.task_id || "—"}`}
                          </span>
                        </div>
                      </article>
                    ))}
                    {findingTotal > findings.length && (
                      <p className="py-1 text-center text-[11px] text-muted-foreground">
                        仅显示前 {findings.length} 条，共 {findingTotal} 条
                      </p>
                    )}
                  </div>
                )}
              </ScrollArea>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
