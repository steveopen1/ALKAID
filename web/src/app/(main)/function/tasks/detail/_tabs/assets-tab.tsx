/**
 * assets-tab.tsx：任务资产面板。
 *
 * 2026-12 重构：从「6 张列不一致的纯表格」改成「类型统计卡 + 卡片/表格双视图」。
 *  - 类型选择做成带图标、计数与占比条的统计卡（仍是 Tabs，保留键盘与无障碍语义）；
 *  - 默认卡片视图：每条资产一张卡，类型色带 + 等宽主标识 + 元信息键值行 + 来源；
 *  - 表格视图保留，用于快速扫读，列做了合并（服务 11 列 → 8 列）并统一了视觉；
 *  - 视图选择记在 localStorage，骨架屏替代表格中央的转圈。
 *
 * 主要函数/类型：
 *   - AssetsTab：资产列表主组件（类型统计卡、双视图、分页、轮询）。
 *   - AddTaskAssetsSheet：把选中资产创建/挂接到新任务的弹层。
 *   - AssetTile / AssetTable：卡片视图与表格视图。
 */
"use client";

import * as React from "react";

import {
  AppWindowIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  GlobeIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  type LucideIcon,
  LinkIcon,
  NetworkIcon,
  PlusIcon,
  RefreshCwIcon,
  Rows3Icon,
  ServerIcon,
  Trash2Icon,
  WaypointsIcon,
} from "lucide-react";
import { toast } from "sonner";

import { AssetDslSearch } from "@/components/asset-dsl-search";
import { ScopeTextEditor } from "@/components/scope-text-editor";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { parseCompanyScopeText } from "@/lib/company-scope";
import { taskAssetSourceLabel } from "@/lib/task-assets";
import type { Asset, NewAssetType } from "@/lib/types";
import { cn, copyText, fmtBytes, statusTone } from "@/lib/utils";

const PAGE_SIZES = [25, 50, 100, 200];
const VIEW_KEY = "alkaid_task_assets_view";

const METHOD_COLOR: Record<string, string> = {
  DELETE: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300",
  GET: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  HEAD: "bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300",
  OPTIONS: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  PATCH: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  POST: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  PUT: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
};

type TypeMeta = { label: string; short: string; icon: LucideIcon; hex: string };

/** 每类资产的视觉身份：图标 + 主题色（与覆盖图、情报模块同一套颜色语义）。 */
const TYPE_META: Record<NewAssetType, TypeMeta> = {
  root_domain: { label: "根域名", short: "域名", icon: GlobeIcon, hex: "#818cf8" },
  ip: { label: "IP", short: "IP", icon: NetworkIcon, hex: "#22d3ee" },
  subdomain: { label: "子域名", short: "子域", icon: WaypointsIcon, hex: "#60a5fa" },
  app: { label: "应用", short: "应用", icon: AppWindowIcon, hex: "#e879f9" },
  service: { label: "服务", short: "服务", icon: ServerIcon, hex: "#fbbf24" },
  endpoint: { label: "接口", short: "接口", icon: LinkIcon, hex: "#fb7185" },
};

const TABS = (Object.keys(TYPE_META) as NewAssetType[]).map((key) => ({ key, ...TYPE_META[key] }));

function firstText(values: Array<string | undefined>, fallback: string): string {
  return values.find((value) => value?.trim()) ?? fallback;
}

function assetLabel(asset: Asset): string {
  switch (asset.type) {
    case "root_domain":
    case "subdomain":
      return firstText([asset.domain], `#${asset.id}`);
    case "ip":
      return firstText([asset.ip], `#${asset.id}`);
    case "app":
      return firstText([asset.app_name, asset.url], `#${asset.id}`);
    case "service": {
      const host = firstText([asset.ip, asset.domain], "");
      const address = [host, asset.port].filter((value) => value !== undefined && value !== "").join(":");
      return firstText([asset.url, address, asset.service_name], `#${asset.id}`);
    }
    case "endpoint":
      return firstText([[asset.method, asset.url].filter(Boolean).join(" ")], `#${asset.id}`);
  }
}

/** 卡片主标识（等宽、最显眼的一行）与副标识。 */
function headline(asset: Asset): { title: string; subtitle: string } {
  switch (asset.type) {
    case "root_domain":
      return { title: firstText([asset.domain], `#${asset.id}`), subtitle: firstText([asset.icp], "无 ICP 备案") };
    case "subdomain":
      return { title: firstText([asset.domain], `#${asset.id}`), subtitle: firstText([asset.root_domain], "未归属根域名") };
    case "ip":
      return {
        title: firstText([asset.ip], `#${asset.id}`),
        subtitle: firstText([asset.c_segment], `已绑定 ${asset.bound_domains?.length ?? 0} 个域名`),
      };
    case "app":
      return { title: firstText([asset.app_name, asset.url], `#${asset.id}`), subtitle: firstText([asset.page_title], "") };
    case "service": {
      const host = firstText([asset.ip, asset.domain], "");
      const addr = [host, asset.port].filter((v) => v !== undefined && v !== "").join(":");
      return { title: firstText([asset.url, addr], `#${asset.id}`), subtitle: firstText([asset.service_name], "") };
    }
    case "endpoint":
      return { title: firstText([asset.url], `#${asset.id}`), subtitle: firstText([asset.method], "") };
  }
}

function MethodBadge({ method }: { method: string }) {
  const normalized = method.toUpperCase();
  return (
    <span
      className={cn(
        "inline-block shrink-0 rounded px-1.5 py-0.5 font-mono font-semibold text-[10px] leading-none",
        METHOD_COLOR[normalized] ?? "bg-muted text-muted-foreground",
      )}
    >
      {normalized || "—"}
    </span>
  );
}

function Chips({ items, mono, max = 6 }: { items: string[]; mono?: boolean; max?: number }) {
  const clean = items.filter(Boolean);
  if (clean.length === 0) return <span className="text-muted-foreground text-xs">—</span>;
  const shown = clean.slice(0, max);
  return (
    <div className="flex flex-wrap items-center gap-1">
      {shown.map((item) => (
        <Badge key={item} variant="outline" className={cn("font-normal", mono && "font-mono")}>
          {item}
        </Badge>
      ))}
      {clean.length > shown.length ? (
        <Badge variant="outline" className="font-normal text-muted-foreground">
          +{clean.length - shown.length}
        </Badge>
      ) : null}
    </div>
  );
}

function SourceCell({ asset, compact = false }: { asset: Asset; compact?: boolean }) {
  const source = firstText([asset.task_source], "legacy");
  const summary = firstText([asset.task_source_summary], "由历史任务资产关联迁移，暂无更详细来源说明");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className={cn("max-w-32 shrink-0 font-normal", compact && "text-[10px]")}>
          <span className="truncate">{taskAssetSourceLabel(source)}</span>
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="left" align="start" className="max-w-sm">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-medium">{taskAssetSourceLabel(source)}</span>
          <span className="[overflow-wrap:anywhere]">{summary}</span>
          {asset.task_source_node_id ? (
            <span className="font-mono opacity-80">来源节点 #{asset.task_source_node_id}</span>
          ) : null}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/** 一键复制主标识（资产页最高频动作，原来只能手动选中）。 */
function CopyValue({ value, label }: { value: string; label: string }) {
  if (!value || value === "—") return null;
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`复制${label}`}
      title={`复制${label}`}
      onClick={async () => {
        if (await copyText(value)) toast.success(`${label}已复制`);
        else toast.error("复制失败，请手动选择复制");
      }}
    >
      <CopyIcon />
    </Button>
  );
}

/** 元信息键值：卡片里成对排布，值用等宽字体。 */
function MetaItem({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 text-[10px] text-muted-foreground">{label}</span>
      <span className={cn("min-w-0 truncate text-xs", mono && "font-mono")}>{children}</span>
    </div>
  );
}

// ── 卡片视图 ────────────────────────────────────────────────────────────────

function AssetTile({ asset, onRemove }: { asset: Asset; onRemove: (asset: Asset) => void }) {
  const meta = TYPE_META[asset.type];
  const { title, subtitle } = headline(asset);
  const Icon = meta.icon;
  const ports = (asset.open_ports ?? []).map((item) => (item.service ? `${item.port}/${item.service}` : String(item.port)));
  const auths = (asset.auth ?? []).map((item) => {
    const rec = item as Record<string, string>;
    return rec.type || rec.username || "认证";
  });
  const params = (asset.params ?? []).map((param) => {
    const rec = param as Record<string, string>;
    return rec.name ? `${rec.name}(${rec.location || rec.in || "?"})` : "?";
  });
  return (
    <div
      className="group relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-card transition-all hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md"
      style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}
    >
      {/* 左侧类型色带：一眼分辨这条资产是哪一类 */}
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: meta.hex }} />
      <div className="flex min-w-0 flex-col gap-2 p-3 pl-4">
        <div className="flex min-w-0 items-start gap-2">
          <span
            className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md"
            style={{ background: `${meta.hex}1f`, color: meta.hex }}
          >
            <Icon className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <span className="truncate font-mono text-[13px] font-semibold leading-tight" title={title}>
                {title}
              </span>
              {asset.type === "endpoint" ? <MethodBadge method={asset.method || ""} /> : null}
              {asset.status_code != null ? (
                <span className={cn("shrink-0 font-mono text-[11px] font-semibold tabular-nums", statusTone(asset.status_code))}>
                  {asset.status_code}
                </span>
              ) : null}
            </div>
            {subtitle ? (
              <div className="truncate text-[11px] text-muted-foreground" title={subtitle}>
                {subtitle}
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <CopyValue value={title} label="资产标识" />
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => onRemove(asset)}
              aria-label={`将资产 ${assetLabel(asset)} 移出任务`}
              title="移出任务"
            >
              <Trash2Icon />
            </Button>
          </div>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
          {asset.type === "root_domain" ? <MetaItem label="ICP">{asset.icp || "—"}</MetaItem> : null}
          {asset.type === "subdomain" ? (
            <>
              <MetaItem label="根域名" mono>
                {asset.root_domain || "—"}
              </MetaItem>
              <MetaItem label="解析">
                {asset.record_type || "—"}{" "}
                <span className="font-mono">
                  {(Array.isArray(asset.record_value) ? asset.record_value.join(", ") : asset.record_value) || ""}
                </span>
              </MetaItem>
            </>
          ) : null}
          {asset.type === "ip" ? (
            <>
              <MetaItem label="C 段" mono>
                {asset.c_segment || "—"}
              </MetaItem>
              <MetaItem label="端口">
                {ports.length ? <Chips items={ports} mono max={4} /> : "—"}
              </MetaItem>
            </>
          ) : null}
          {asset.type === "app" ? (
            <>
              <MetaItem label="分类">{asset.category || "—"}</MetaItem>
              <MetaItem label="标题">{asset.page_title || "—"}</MetaItem>
            </>
          ) : null}
          {asset.type === "service" ? (
            <>
              <MetaItem label="端口" mono>
                {asset.port ?? "—"}
              </MetaItem>
              <MetaItem label="响应">{fmtBytes(asset.content_length, "—")}</MetaItem>
              {asset.page_title ? <MetaItem label="标题">{asset.page_title}</MetaItem> : null}
              {auths.length ? (
                <MetaItem label="认证">
                  <span className="inline-flex items-center gap-1">
                    <KeyRoundIcon className="size-3 text-muted-foreground" />
                    {auths.join(" / ")}
                  </span>
                </MetaItem>
              ) : null}
            </>
          ) : null}
          {asset.type === "endpoint" ? (
            <div className="sm:col-span-2">
              <MetaItem label="参数">{params.length ? <Chips items={params} mono max={6} /> : "—"}</MetaItem>
            </div>
          ) : null}
        </div>

        {(asset.technologies ?? []).length ? (
          <div className="flex min-w-0 flex-wrap gap-1">
            <Chips items={asset.technologies ?? []} max={5} />
          </div>
        ) : null}

        <div className="flex min-w-0 items-center gap-1.5 border-t border-border/50 pt-1.5">
          <SourceCell asset={asset} compact />
          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums">
            #{asset.id}
            {asset.last_seen ? ` · ${String(asset.last_seen).slice(5, 16)}` : ""}
          </span>
        </div>
      </div>
    </div>
  );
}

// ── 表格视图 ────────────────────────────────────────────────────────────────

function AssetTableRow({ asset, onRemove }: { asset: Asset; onRemove: (asset: Asset) => void }) {
  const meta = TYPE_META[asset.type];
  const Icon = meta.icon;
  const remove = (
    <Button
      variant="ghost"
      size="icon-xs"
      onClick={() => onRemove(asset)}
      aria-label={`将资产 ${assetLabel(asset)} 移出任务`}
      title="移出任务"
    >
      <Trash2Icon />
    </Button>
  );
  const first = (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon className="size-3.5 shrink-0" style={{ color: meta.hex }} />
      <span className="truncate font-mono text-xs font-medium">
        {asset.type === "root_domain" || asset.type === "subdomain" ? asset.domain : null}
        {asset.type === "ip" ? asset.ip : null}
        {asset.type === "app" ? firstText([asset.app_name, asset.url], "—") : null}
        {asset.type === "service" ? firstText([asset.url, [asset.ip || asset.domain, asset.port].filter(Boolean).join(":")], "—") : null}
        {asset.type === "endpoint" ? firstText([asset.url], "—") : null}
      </span>
      <CopyValue
        value={
          firstText([asset.domain, asset.ip, asset.url, asset.app_name], "")
        }
        label="资产标识"
      />
    </span>
  );

  switch (asset.type) {
    case "root_domain":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="text-xs">{asset.icp || "—"}</TableCell>
          <TableCell><SourceCell asset={asset} compact /></TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "subdomain":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="font-mono text-xs">{asset.root_domain || "—"}</TableCell>
          <TableCell className="text-xs">{asset.record_type || "—"}</TableCell>
          <TableCell className="max-w-xs truncate font-mono text-xs">
            {(Array.isArray(asset.record_value) ? asset.record_value.join(", ") : asset.record_value) || "—"}
          </TableCell>
          <TableCell><SourceCell asset={asset} compact /></TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "ip":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="font-mono text-xs">{asset.c_segment || "—"}</TableCell>
          <TableCell><Chips items={asset.bound_domains ?? []} mono max={3} /></TableCell>
          <TableCell>
            <Chips
              items={(asset.open_ports ?? []).map((item) => (item.service ? `${item.port}/${item.service}` : String(item.port)))}
              mono
              max={6}
            />
          </TableCell>
          <TableCell><SourceCell asset={asset} compact /></TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "app":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="max-w-[16rem] truncate font-mono text-xs" title={asset.url}>{asset.url || "—"}</TableCell>
          <TableCell className="text-xs">{asset.category || "—"}</TableCell>
          <TableCell className="max-w-48 truncate text-xs">{asset.page_title || "—"}</TableCell>
          <TableCell><Chips items={asset.technologies ?? []} max={4} /></TableCell>
          <TableCell><SourceCell asset={asset} compact /></TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "service":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="whitespace-nowrap font-mono text-xs">
            {firstText([asset.ip], "—")}
            {asset.port != null ? <span className="text-muted-foreground">:{asset.port}</span> : null}
          </TableCell>
          <TableCell className="whitespace-nowrap text-xs">{asset.service_name || asset.service_type || "—"}</TableCell>
          <TableCell>
            {asset.status_code != null ? (
              <span className={cn("font-mono text-xs font-semibold tabular-nums", statusTone(asset.status_code))}>
                {asset.status_code}
              </span>
            ) : (
              "—"
            )}
          </TableCell>
          <TableCell className="max-w-40 truncate text-xs" title={[asset.page_title, ...(asset.technologies ?? [])].filter(Boolean).join(" · ")}>
            {firstText([asset.page_title, (asset.technologies ?? []).join(", ")], "—")}
          </TableCell>
          <TableCell className="whitespace-nowrap text-xs tabular-nums">{fmtBytes(asset.content_length, "—")}</TableCell>
          <TableCell><SourceCell asset={asset} compact /></TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "endpoint":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell className="w-16"><MethodBadge method={asset.method || ""} /></TableCell>
          <TableCell>{first}</TableCell>
          <TableCell>
            <Chips
              items={(asset.params ?? []).map((param) => {
                const item = param as Record<string, string>;
                return item.name ? `${item.name}(${item.location || item.in || "?"})` : "?";
              })}
              mono
              max={5}
            />
          </TableCell>
          <TableCell><SourceCell asset={asset} compact /></TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
  }
}

const TABLE_COLS: Record<NewAssetType, string[]> = {
  root_domain: ["域名", "ICP 备案", "来源", ""],
  ip: ["IP", "C 段", "绑定域名", "开放端口", "来源", ""],
  subdomain: ["域名", "根域名", "解析类型", "解析值", "来源", ""],
  app: ["应用", "地址", "分类", "标题", "指纹", "来源", ""],
  service: ["地址 / 服务", "IP:端口", "服务类型", "状态码", "标题 / 指纹", "响应长度", "来源", ""],
  endpoint: ["方法", "完整地址", "参数", "来源", ""],
};

// ── 内容区（卡片 / 表格双视图 + 分页）──────────────────────────────────────

type ViewMode = "grid" | "table";

function AssetsPanel({
  assets,
  counts,
  loaded,
  loading,
  onPage,
  onRemove,
  onSize,
  page,
  size,
  tab,
  total,
  view,
}: {
  assets: Asset[];
  counts: Record<string, number>;
  loaded: boolean;
  loading: boolean;
  onPage: (page: number) => void;
  onRemove: (asset: Asset) => void;
  onSize: (size: number) => void;
  page: number;
  size: number;
  tab: NewAssetType;
  total: number;
  view: ViewMode;
}) {
  const pageCount = Math.max(1, Math.ceil(total / size));
  const start = total === 0 ? 0 : page * size + 1;
  const end = Math.min(total, page * size + assets.length);
  const meta = TYPE_META[tab];
  const Icon = meta.icon;

  if (!loaded) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-[8.5rem] w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  if (assets.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-16 text-center">
        <span
          className="flex size-11 items-center justify-center rounded-full"
          style={{ background: `${meta.hex}1f`, color: meta.hex }}
        >
          <Icon className="size-5" />
        </span>
        <p className="text-sm font-medium">当前分类暂无资产</p>
        <p className="max-w-sm text-xs text-muted-foreground">
          Agent 在测试过程中登记的资产会自动出现在这里；也可以手动新增测试范围。
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto pb-1">
        {view === "grid" ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {assets.map((asset) => (
              <AssetTile key={asset.id} asset={asset} onRemove={onRemove} />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table className="min-w-[56rem]">
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  {TABLE_COLS[tab].map((column, index) => (
                    <TableHead key={`${column}-${index}`}>{column}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {assets.map((asset) => (
                  <AssetTableRow key={asset.id} asset={asset} onRemove={onRemove} />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* 分页：页大小 + 区间 + 上一页/下一页 */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Select
          value={String(size)}
          onValueChange={(value) => {
            onSize(Number(value));
            onPage(0);
          }}
        >
          <SelectTrigger size="sm" className="w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {PAGE_SIZES.map((value) => (
                <SelectItem key={value} value={String(value)}>
                  {value} / 页
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <span className="tabular-nums">
          {start}–{end} / {total}
        </span>
        {loading ? <Spinner className="size-3.5" /> : null}
        {pageCount > 1 ? (
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              size="icon-sm"
              disabled={page <= 0}
              onClick={() => onPage(Math.max(0, page - 1))}
              aria-label="上一页"
            >
              <ChevronLeftIcon />
            </Button>
            <span className="tabular-nums">
              {page + 1} / {pageCount}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              disabled={page + 1 >= pageCount}
              onClick={() => onPage(Math.min(pageCount - 1, page + 1))}
              aria-label="下一页"
            >
              <ChevronRightIcon />
            </Button>
          </div>
        ) : (
          <span className="ml-auto">{counts[tab] ?? total} 条</span>
        )}
      </div>
    </div>
  );
}

// ── 新增资产弹层 ────────────────────────────────────────────────────────────

function AddTaskAssetsSheet({
  onAttached,
  onOpenChange,
  open,
  taskId,
}: {
  onAttached: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  taskId: string;
}) {
  const [scopeText, setScopeText] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const parsedScope = React.useMemo(() => parseCompanyScopeText(scopeText), [scopeText]);

  React.useEffect(() => {
    if (!open) return;
    setScopeText("");
  }, [open]);

  const attach = async () => {
    if (parsedScope.rules.length === 0 || parsedScope.errors.length > 0) return;
    setSaving(true);
    try {
      const result = await api.registerTaskAssetScopes(taskId, parsedScope.rules);
      const assetSummary = result.assets_linked + result.assets_existing;
      toast.success(`已登记 ${result.requested} 条范围，关联 ${assetSummary} 项域名/IP 资产`);
      onAttached();
      onOpenChange(false);
    } catch (reason) {
      toast.error(`新增失败：${String((reason as Error)?.message ?? reason)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>新增测试资产</SheetTitle>
          <SheetDescription>
            直接填写测试范围。域名和 IP 会创建或复用全局资产；CIDR、ICP 和关键词作为 Agent 范围上下文。
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4">
          <ScopeTextEditor
            id="task-asset-scope"
            value={scopeText}
            onValueChange={setScopeText}
            parsed={parsedScope}
            label="测试资产与范围"
            description="每行一条，自动识别域名、IP、CIDR、ICP 备案和关键词。"
          />
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            取消
          </Button>
          <Button
            onClick={() => void attach()}
            disabled={saving || parsedScope.rules.length === 0 || parsedScope.errors.length > 0}
          >
            {saving ? <Spinner data-icon="inline-start" /> : <PlusIcon data-icon="inline-start" />}
            登记 {parsedScope.rules.length > 0 ? parsedScope.rules.length : ""} 条
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// ── 主组件 ──────────────────────────────────────────────────────────────────

export function AssetsTab({ taskId }: { taskId: string }) {
  const [rows, setRows] = React.useState<Asset[]>([]);
  const [total, setTotal] = React.useState(0);
  const [counts, setCounts] = React.useState<Record<string, number>>({});
  const [loaded, setLoaded] = React.useState(false);
  const [tab, setTab] = React.useState<NewAssetType>("service");
  const [page, setPage] = React.useState(0);
  const [size, setSize] = React.useState(50);
  const [query, setQuery] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [dslError, setDslError] = React.useState("");
  const [refreshKey, setRefreshKey] = React.useState(0);
  const [addOpen, setAddOpen] = React.useState(false);
  const [removeTarget, setRemoveTarget] = React.useState<Asset | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [view, setView] = React.useState<ViewMode>("grid");
  const assetsRequestRef = React.useRef(0);
  // 上一次后台轮询的数据签名：与上次一致就跳过 setState。
  const lastSigRef = React.useRef("");
  const dslMode = query.trim() !== "";

  // 视图偏好持久化（老用户默认网格，也可切回表格扫读）。
  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_KEY);
      if (saved === "grid" || saved === "table") setView(saved);
    } catch {
      // localStorage 不可用（隐私模式）时保持默认视图。
    }
  }, []);
  const switchView = (next: ViewMode) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // 忽略写入失败。
    }
  };

  React.useEffect(() => {
    setPage(0);
    setRows([]);
    setLoaded(false);
  }, []);

  // 切换类型会重置搜索（DSL 字段随类型变化，沿用全局资产视图的行为）。
  // biome-ignore lint/correctness/useExhaustiveDependencies: tab changes intentionally reset tab-local controls.
  React.useEffect(() => {
    setQuery("");
    setDslError("");
  }, [tab]);

  // 查询 / 类型 / 页大小变化时回到第一页。
  // biome-ignore lint/correctness/useExhaustiveDependencies: these controls intentionally reset server pagination.
  React.useEffect(() => setPage(0), [tab, size, query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey is an explicit manual-reload trigger.
  React.useEffect(() => {
    let active = true;
    const dsl = query.trim();
    const request = ++assetsRequestRef.current;
    // silent：后台轮询用。不点亮「搜索中…」、结果没变不 setState。
    const load = async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [current, nextCounts] = await Promise.all([
          dsl
            ? api.searchTaskAssets(taskId, dsl, tab, size, page * size)
            : api.taskAssets(taskId, tab, size, page * size),
          api.assetCounts(taskId),
        ]);
        if (!active || assetsRequestRef.current !== request) return;
        const sig = JSON.stringify([current.assets, current.total, nextCounts ?? {}]);
        if (silent && sig === lastSigRef.current) return;
        lastSigRef.current = sig;
        setRows(current.assets);
        setTotal(current.total);
        setCounts(nextCounts ?? {});
        setDslError("");
      } catch (reason) {
        if (!active || assetsRequestRef.current !== request) return;
        const message = String((reason as Error)?.message ?? reason);
        if (dsl) {
          setDslError(message);
          setRows([]);
          setTotal(0);
        } else {
          toast.error(`加载任务资产失败：${message}`);
        }
      } finally {
        if (active && assetsRequestRef.current === request) {
          setLoading(false);
          setLoaded(true);
        }
      }
    };
    const debounce = setTimeout(() => void load(false), dsl ? 400 : 0);
    const timer = setInterval(() => {
      if (!document.hidden) void load(true);
    }, 10_000);
    return () => {
      active = false;
      clearTimeout(debounce);
      clearInterval(timer);
    };
  }, [page, query, refreshKey, size, tab, taskId]);

  React.useEffect(() => {
    const maxPage = Math.max(0, Math.ceil(total / size) - 1);
    if (page > maxPage) setPage(maxPage);
  }, [page, size, total]);

  const refresh = React.useCallback(() => {
    setLoaded(false);
    setRefreshKey((current) => current + 1);
  }, []);

  const remove = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await api.detachTaskAsset(taskId, removeTarget.id);
      toast.success(`已将 ${assetLabel(removeTarget)} 移出当前任务`);
      setRemoveTarget(null);
      refresh();
    } catch (reason) {
      toast.error(`移出失败：${String((reason as Error)?.message ?? reason)}`);
    } finally {
      setRemoving(false);
    }
  };

  const totalAll = TABS.reduce((sum, item) => sum + (counts[item.key] ?? 0), 0);
  const tabListRef = React.useRef<HTMLDivElement>(null);

  // 键盘左右切换类型（原生 tablist 语义）。
  const onTabKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = TABS.findIndex((item) => item.key === tab);
    const next = event.key === "ArrowRight" ? (index + 1) % TABS.length : (index - 1 + TABS.length) % TABS.length;
    setTab(TABS[next].key);
    const buttons = tabListRef.current?.querySelectorAll<HTMLButtonElement>("[role=tab]");
    buttons?.[next]?.focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* 标题 + 总量 + 类型分布条 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="flex items-baseline gap-2 font-medium text-sm">
            测试资产
            <span className="font-semibold text-lg tabular-nums">{totalAll}</span>
            <span className="text-muted-foreground text-xs">项</span>
          </h2>
          <p className="truncate text-muted-foreground text-xs">
            当前任务关联的域名、IP、应用、服务与接口；Agent 新登记的资产会自动出现在这里。
          </p>
        </div>
        {totalAll > 0 ? (
          <div className="flex min-w-[10rem] max-w-xs flex-1 items-center gap-2">
            <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              {TABS.map((item) => {
                const value = counts[item.key] ?? 0;
                if (!value) return null;
                return (
                  <span
                    key={item.key}
                    title={`${item.label} ${value}`}
                    style={{ width: `${(value / totalAll) * 100}%`, background: item.hex }}
                  />
                );
              })}
            </div>
          </div>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={refresh} title="重新读取资产库">
            <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
            刷新
          </Button>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <PlusIcon data-icon="inline-start" />
            新增测试资产
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(value) => setTab(value as NewAssetType)} className="flex min-h-0 flex-1 flex-col gap-3">
        {/* 类型统计卡：图标 + 名称 + 数量 + 占比条，替代原来的扁平分页签 */}
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="资产类型"
          onKeyDown={onTabKeyDown}
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6"
        >
          {TABS.map((item) => {
            const value = counts[item.key] ?? 0;
            const selected = tab === item.key;
            const share = totalAll ? (value / totalAll) * 100 : 0;
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`assets-panel-${item.key}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(item.key)}
                className={cn(
                  "group flex min-w-0 flex-col gap-1 rounded-xl border px-3 py-2 text-left transition-all",
                  selected
                    ? "border-transparent bg-card shadow-sm ring-2"
                    : "border-border/70 bg-card/40 hover:border-foreground/20 hover:bg-card",
                )}
                style={
                  selected
                    ? ({ "--tw-ring-color": item.hex, boxShadow: `0 4px 14px -6px ${item.hex}80` } as React.CSSProperties)
                    : undefined
                }
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="flex size-6 shrink-0 items-center justify-center rounded-md transition-colors"
                    style={{
                      background: selected ? item.hex : `${item.hex}1f`,
                      color: selected ? "#0b1220" : item.hex,
                    }}
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <span className={cn("min-w-0 flex-1 truncate text-xs", selected ? "font-semibold" : "text-muted-foreground")}>
                    {item.label}
                  </span>
                  <span className="shrink-0 font-semibold text-sm tabular-nums">{value}</span>
                </span>
                <span className="h-1 w-full overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full transition-[width] duration-300"
                    style={{ width: `${Math.max(value ? 4 : 0, share)}%`, background: item.hex }}
                  />
                </span>
              </button>
            );
          })}
        </div>

        {/* 工具行：DSL 搜索 + 视图切换 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-56 flex-1">
            <AssetDslSearch query={query} onChange={setQuery} loading={loading} error={dslError} count={dslMode ? total : undefined} />
          </div>
          <div className="flex items-center rounded-lg border p-0.5" role="group" aria-label="视图切换">
            <Button
              variant={view === "grid" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              aria-pressed={view === "grid"}
              onClick={() => switchView("grid")}
              title="卡片视图"
            >
              <LayoutGridIcon className="size-3.5" />
              卡片
            </Button>
            <Button
              variant={view === "table" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              aria-pressed={view === "table"}
              onClick={() => switchView("table")}
              title="表格视图"
            >
              <Rows3Icon className="size-3.5" />
              表格
            </Button>
          </div>
        </div>

        <TabsContent value={tab} className="mt-0 flex min-h-0 flex-1 flex-col">
          <AssetsPanel
            assets={rows}
            counts={counts}
            loaded={loaded}
            loading={loading}
            onPage={setPage}
            onRemove={setRemoveTarget}
            onSize={setSize}
            page={page}
            size={size}
            tab={tab}
            total={total}
            view={view}
          />
        </TabsContent>
      </Tabs>

      <AddTaskAssetsSheet onAttached={refresh} onOpenChange={setAddOpen} open={addOpen} taskId={taskId} />

      <AlertDialog open={Boolean(removeTarget)} onOpenChange={(open) => !open && !removing && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>移出当前任务？</AlertDialogTitle>
            <AlertDialogDescription className="[overflow-wrap:anywhere]">
              {removeTarget ? `将“${assetLabel(removeTarget)}”从当前任务的测试资产中移出。` : ""}
              全局资产、关联流量和历史黑板锚点会继续保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={removing}
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              {removing ? <Spinner data-icon="inline-start" /> : <Trash2Icon data-icon="inline-start" />}
              {removing ? "移出中" : "确认移出"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
