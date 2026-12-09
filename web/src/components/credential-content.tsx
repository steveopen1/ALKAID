"use client";

import * as React from "react";

import { ArrowUpRightIcon, ChevronDownIcon, ChevronUpIcon, CopyIcon, NetworkIcon } from "lucide-react";
import { toast } from "sonner";

import { HttpCodeBlock } from "@/components/http-code-block";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { toneClasses } from "@/lib/status";
import type { CredentialAccount, CredentialTraffic, CredentialTrafficDetail, TaskIntelligence } from "@/lib/types";
import { cn, copyText } from "@/lib/utils";

export function intelligencePreview(text: string, limit = 260) {
  const chars = Array.from(text);
  return chars.length > limit ? `${chars.slice(0, limit).join("")}…` : text;
}
const FIELDS = [
  ["username", "账号", "blue"],
  ["password", "密码", "violet"],
  ["token", "Token / API Key", "violet"],
  ["cookie", "Cookie", "amber"],
] as const;
function HighlightedOriginal({ text, accounts }: { text: string; accounts: CredentialAccount[] }) {
  const parts = React.useMemo(() => {
    const values = [
      ...new Set(accounts.flatMap((a) => [a.username, a.password, a.token, a.cookie]).filter((v): v is string => !!v)),
    ]
      .sort((a, b) => b.length - a.length)
      .slice(0, 200);
    if (!values.length) return [text];
    const re = new RegExp(`(${values.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
    return text.split(re);
  }, [text, accounts]);
  return (
    /* 内容可能上千字（实测单条 3~5KB 的 JSON）：限高 + 内部滚动。
       不限高时这条记录会把整行撑到 900px，表格视觉上被拉成「一根竖线」，
       相邻列的字被挤成逐字换行。 */
    <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all font-mono text-xs">
      {parts.map((part, i) =>
        i % 2 ? (
          <mark key={`${i}-${part}`} className="rounded bg-primary/15 px-0.5 text-primary">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </pre>
  );
}
function TrafficList({
  traffic,
  detail,
  onTraffic,
  onDetails,
}: {
  traffic: CredentialTraffic[];
  detail: boolean;
  onTraffic?: (id: string) => void;
  onDetails?: () => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  // 列表里只留 1 条：凭据卡 + 多条流量 + 证据三块叠在一格会把行撑到 600px（实测）。
  const limit = detail ? 3 : 1;
  const visible = detail && expanded ? traffic : traffic.slice(0, limit);
  const remaining = traffic.length - limit;
  return (
    <section aria-label="关联流量" className="min-w-0 space-y-2 rounded-lg border bg-muted/20 p-2.5">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <NetworkIcon className="size-3.5 text-muted-foreground" />
        关联流量
        <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-muted-foreground">{traffic.length} 条</span>
      </div>
      {!detail ? (
        /* 列表态不再逐条画流量行：一格里塞「凭据卡 + 流量条目 + 证据」会把行撑到 350px+，
           而且列表本来就不是逐条读报文的地方。留一行指路，点开详情统一看。 */
        <button
          type="button"
          onClick={onDetails}
          className="flex w-full items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          共 {traffic.length} 条可关联流量
          <ArrowUpRightIcon className="size-3" />
        </button>
      ) : null}
      <div className={cn("space-y-1.5", !detail && "hidden", detail && expanded && "max-h-80 overflow-y-auto pr-1")}>
        {visible.map((ref) => {
          let host = "",
            path = ref.url;
          try {
            const url = new URL(ref.url);
            host = url.host;
            path = `${url.pathname}${url.search}${url.hash}`;
          } catch {
            // Retain non-URL references as plain text.
          }
          const tone =
            ref.status >= 500
              ? "red"
              : ref.status >= 400
                ? "amber"
                : ref.status >= 300
                  ? "blue"
                  : ref.status >= 200
                    ? "green"
                    : "neutral";
          return (
            <button
              key={ref.id}
              type="button"
              title={ref.url}
              aria-label={`查看流量 ${ref.method} ${ref.url}，编号 ${ref.id}`}
              onClick={() => onTraffic?.(ref.id)}
              className={cn(
                "group flex w-full min-w-0 flex-col gap-1.5 rounded-md border bg-background text-left transition-colors hover:border-primary/40 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                // 列表态不要每条一个内边距盒子：列表里它只是「有这条流量」的指路条。
                detail ? "p-2" : "p-1.5",
              )}
            >
              <span className="flex w-full min-w-0 items-center gap-1.5">
                <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                  {ref.method || "HTTP"}
                </Badge>
                {ref.status > 0 ? (
                  <Badge variant="outline" className={cn("shrink-0 font-mono text-[10px]", toneClasses[tone])}>
                    {ref.status}
                  </Badge>
                ) : null}
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{host || "流量记录"}</span>
                <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
              </span>
              {detail ? <span className="block w-full truncate font-mono text-xs">{path}</span> : null}
              <span className="text-xs text-muted-foreground">
                {ref.side === "request" ? "请求中使用" : "响应中发现"}
              </span>
            </button>
          );
        })}
      </div>
      {detail && remaining > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-full text-xs text-muted-foreground"
          aria-expanded={detail ? expanded : undefined}
          onClick={detail ? () => setExpanded(!expanded) : onDetails}
        >
          {detail ? (expanded ? "收起流量" : `展开其余 ${remaining} 条流量`) : `还有 ${remaining} 条流量，查看详情`}
          {detail ? expanded ? <ChevronUpIcon /> : <ChevronDownIcon /> : <ArrowUpRightIcon />}
        </Button>
      ) : null}
    </section>
  );
}
export function CredentialContent({
  item,
  detail = false,
  enabled = false,
  onTraffic,
  onDetails,
}: {
  item: TaskIntelligence;
  detail?: boolean;
  enabled?: boolean;
  onTraffic?: (id: string) => void;
  onDetails?: () => void;
}) {
  const analysis = item.kind === "credential" ? item.credentials : undefined;
  const accounts = analysis?.accounts ?? [];
  const ready = accounts.length > 0;
  // 列表里只铺第一组：多组凭据叠起来能把一行撑到 400px+（实测）。
  const visibleAccounts = detail ? accounts : accounts.slice(0, 1);
  const fieldsTruncated =
    !detail &&
    visibleAccounts.some((a) =>
      [a.username, a.password, a.token, a.cookie, a.endpoint, a.label, a.protocol].some(
        (v) => v && Array.from(v).length > 80,
      ),
    );
  let pretty = item.content;
  try {
    pretty = JSON.stringify(JSON.parse(item.content), null, 2);
  } catch {
    // Plain-text reports keep their original representation.
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {analysis && analysis.state !== "error" ? (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <Badge variant="outline">
            {analysis.state === "processing"
              ? "正在整理"
              : analysis.state === "queued"
                ? "等待整理"
                : analysis.method === "rules"
                  ? "规则整理"
                  : "Agent 整理"}
          </Badge>
          {analysis.method === "rules" ? <span>未调用模型</span> : null}
          {detail && analysis.model ? (
            <span>
              {analysis.model} ·{" "}
              {analysis.input_tokens + analysis.output_tokens > 0
                ? `输入 ${analysis.input_tokens} / 输出 ${analysis.output_tokens} Token`
                : "模型未返回 Token 用量"}
            </span>
          ) : null}
        </div>
      ) : !analysis && enabled && item.kind === "credential" ? (
        <span className="text-xs text-muted-foreground">等待凭据整理</span>
      ) : null}
      {ready ? (
        <section
          className={cn("flex min-w-0 flex-col gap-2 overflow-y-auto", detail ? "max-h-96" : "max-h-80")}
          aria-label="结构化凭据"
        >
          {visibleAccounts.map((account, index) => (
            <div
              key={`${index}-${account.username ?? account.token ?? account.cookie}`}
              className={cn("flex min-w-0 flex-col rounded-lg border", detail ? "gap-2 p-2" : "gap-1 p-1.5")}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span className="shrink-0">凭据 {index + 1}</span>
                {account.label ? (
                  <span className="min-w-0 truncate">· {detail ? account.label : intelligencePreview(account.label, 60)}</span>
                ) : null}
                {account.protocol ? (
                  <Badge variant="outline" className="max-w-full whitespace-normal break-all">
                    {detail ? account.protocol : intelligencePreview(account.protocol, 40)}
                  </Badge>
                ) : null}
                {/* 端点与协议同一行：列表里少一行就少一分「挤」 */}
                {account.endpoint ? (
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-[11px]"
                    title={account.endpoint}
                  >
                    {detail ? account.endpoint : intelligencePreview(account.endpoint, 60)}
                  </span>
                ) : null}
              </div>
              {detail ? (
                <dl className="flex min-w-0 flex-col gap-1.5">
                  {FIELDS.map(([field, label, tone]) =>
                    account[field] ? (
                      <div key={field} className="flex min-w-0 items-start gap-2">
                        <dt className="min-w-10 shrink-0 pt-1 text-xs text-muted-foreground">{label}</dt>
                        <dd className="flex min-w-0 flex-1 items-start gap-1">
                          <code
                            data-credential-field={field}
                            className={cn(
                              "min-w-0 flex-1 whitespace-pre-wrap break-all rounded border px-1.5 py-1 font-mono text-xs",
                              toneClasses[tone],
                            )}
                          >
                            {account[field]}
                          </code>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`复制${label} ${index + 1}`}
                            onClick={async () => {
                              if (await copyText(account[field] ?? "")) toast.success(`${label}已复制`);
                              else toast.error("复制失败，请手动选择内容复制");
                            }}
                          >
                            <CopyIcon />
                          </Button>
                        </dd>
                      </div>
                    ) : null,
                  )}
                </dl>
              ) : (
                /* 列表态：账号/密码/Token/Cookie 压成一行内联标签，
                   避免「每字段一行 + 复制按钮」把表格行撑高（实测单行 599px）。 */
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  {FIELDS.map(([field, label, tone]) =>
                    account[field] ? (
                      <span key={field} className="flex min-w-0 items-center gap-1">
                        <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
                        <code
                          data-credential-field={field}
                          title={account[field] ?? ""}
                          className={cn(
                            "max-w-[24ch] truncate rounded border px-1 py-0.5 font-mono text-[11px]",
                            toneClasses[tone],
                          )}
                        >
                          {intelligencePreview(account[field] ?? "", 60)}
                        </code>
                      </span>
                    ) : null,
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
      ) : null}
      {!detail && ready && (accounts.length > 1 || fieldsTruncated || analysis?.traffic?.length) ? (
        <Button variant="link" size="sm" className="h-auto justify-start p-0 text-xs" onClick={onDetails}>
          {accounts.length > 1 ? `还有 ${accounts.length - 1} 组凭据，查看详情` : "查看完整凭据与全部流量"}
        </Button>
      ) : null}
      {ready && analysis?.note ? <p className="text-xs text-muted-foreground">{analysis.note}</p> : null}
      {analysis?.traffic?.length ? (
        <TrafficList
          key={item.id}
          traffic={analysis.traffic}
          detail={detail}
          onTraffic={onTraffic}
          onDetails={onDetails}
        />
      ) : null}
      {detail && analysis?.traffic_note ? (
        <p className="text-xs text-muted-foreground">{analysis.traffic_note}</p>
      ) : null}
      {!ready || detail ? (
        <div className={cn(detail ? "max-h-72 overflow-auto rounded-lg bg-muted p-3" : "")}>
          {ready ? <p className="mb-2 text-xs text-muted-foreground">原始上报内容</p> : null}
          <HighlightedOriginal text={detail ? pretty : intelligencePreview(pretty)} accounts={accounts} />
          {!detail && Array.from(pretty).length > 260 ? (
            <Button variant="link" size="sm" className="h-auto justify-start p-0 text-xs" onClick={onDetails}>
              查看完整内容
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function CredentialTrafficViewer({
  scope,
  scopeId,
  item,
  trafficId,
  onClose,
}: {
  scope: "tasks" | "assets";
  scopeId: string;
  item: TaskIntelligence | null;
  trafficId: string | null;
  onClose: () => void;
}) {
  const [data, setData] = React.useState<CredentialTrafficDetail | null>(null);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    if (!item || !trafficId) return;
    let alive = true;
    setData(null);
    setError("");
    api
      .credentialTraffic(scope, scopeId, item.id, trafficId)
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e: Error) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [scope, scopeId, item, trafficId]);
  const ref = data?.reference;
  const tone =
    !ref || ref.status <= 0
      ? "neutral"
      : ref.status >= 500
        ? "red"
        : ref.status >= 400
          ? "amber"
          : ref.status >= 300
            ? "blue"
            : "green";
  return (
    <Dialog
      open={!!trafficId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {/* 结构：头部固定 → 主体一层滚动。
          原来 DialogContent 自己是 overflow-y-auto，里面每个报文块又各自滚动，
          等于三层嵌套滚动条；标题也会跟着内容滚走。 */}
      <DialogContent className="flex max-h-[88dvh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className="shrink-0 border-b px-4 py-3 pr-12">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            凭据关联流量
            {ref ? (
              <>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {ref.method || "HTTP"}
                </Badge>
                {ref.status > 0 ? (
                  <Badge variant="outline" className={cn("font-mono text-[10px]", toneClasses[tone])}>
                    {ref.status}
                  </Badge>
                ) : null}
                <span className="text-xs font-normal text-muted-foreground">
                  {ref.side === "request" ? "请求包含匹配凭据" : "响应包含匹配凭据"} · 不代表认证验证成功
                </span>
              </>
            ) : null}
          </DialogTitle>
          <DialogDescription className="truncate font-mono text-xs" title={ref?.url ?? ""}>
            {ref?.url ?? (data ? "已绑定的真实流量" : "读取中…")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : data ? (
            <div className="flex min-h-0 flex-col gap-3">
              {data.unavailable ? (
                <Alert>
                  <AlertDescription>原始流量已删除或不可用，仅能查看下方绑定时保存的匹配片段。</AlertDescription>
                </Alert>
              ) : null}
              {/* 匹配片段：次要信息，默认折叠，避免把请求/响应挤到首屏之外 */}
              <details className="rounded-lg border bg-muted/20 px-3 py-2 text-xs">
                <summary className="cursor-pointer select-none text-muted-foreground">
                  绑定时保存的匹配片段（点开查看）
                </summary>
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px]">
                  {data.reference.excerpt}
                </pre>
              </details>
              {data.unavailable ? null : (
                <Tabs defaultValue="request" className="flex min-h-0 flex-col">
                  <TabsList className="w-fit">
                    <TabsTrigger value="request">请求 Request</TabsTrigger>
                    <TabsTrigger value="response">响应 Response</TabsTrigger>
                  </TabsList>
                  {/* 单栏宽代码区（原来两栏各半屏，报文被横向截断）：高度跟着弹窗走，
                      报文自己滚动，弹窗本身不再滚。 */}
                  <TabsContent value="request" className="mt-2 min-h-0">
                    <HttpCodeBlock raw={data.req ?? ""} className="mx-0 my-0 h-[54dvh]" heightClass="max-h-none" />
                  </TabsContent>
                  <TabsContent value="response" className="mt-2 min-h-0">
                    <HttpCodeBlock raw={data.resp ?? ""} className="mx-0 my-0 h-[54dvh]" heightClass="max-h-none" />
                  </TabsContent>
                </Tabs>
              )}
            </div>
          ) : (
            <Skeleton className="h-40" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
