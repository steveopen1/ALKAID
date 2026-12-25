/**
 * assets-tab.tsx：任务资产面板（表格单一视图）。
 *
 * 2026-12 二次改版：
 *  - 去掉「卡片 / 表格」双视图，只保留表格 —— 任务资产是拿来扫读和核对的，
 *    卡片把同类信息拆成一格一格的，条目一多就只剩逐张翻看，反而不如表格；
 *  - 类型筛选加「全部」并支持取消：再点一次选中的类型卡即回到全部。原先只有
 *    六个互斥类型、没有「全部」，点过任何一个就再也回不到全量列表，某个类型
 *    恰好是 0 条时只剩下「当前分类暂无资产」，看起来像资产丢了；
 *  - 切换类型不再静默清空搜索词，而是把「类型 / 关键词」显示成可单独移除的
 *    筛选条件，任何一条筛选都能一次点掉；
 *  - 搜索框改成普通关键词输入：不再用等宽字体 + DSL 补全下拉，也不再提示
 *    DSL 语法。后端仍然接受 DSL，高级写法照旧可用，但界面上就是一个普通的
 *    搜索框。
 *
 * 主要函数/类型：
 *   - AssetsTab：资产列表主组件（类型筛选、关键词搜索、分页、轮询）。
 *   - AddTaskAssetsSheet：把选中资产创建/挂接到新任务的弹层。
 *   - AssetSearchBox：任务资产搜索框。
 *   - AssetTableRow / AllAssetRow：按类型与「全部」两种行渲染。
 */
"use client";

import * as React from "react";

import {
  AppWindowIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  GlobeIcon,
  LayersIcon,
  LinkIcon,
  type LucideIcon,
  NetworkIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ServerIcon,
  Trash2Icon,
  WaypointsIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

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
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { parseCompanyScopeText } from "@/lib/company-scope";
import { taskAssetSourceLabel } from "@/lib/task-assets";
import type { Asset, NewAssetType } from "@/lib/types";
import { cn, copyText, fmtBytes, statusTone } from "@/lib/utils";

const PAGE_SIZES = [25, 50, 100, 200];

const METHOD_COLOR: Record<string, string> = {
  DELETE: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300",
  GET: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  HEAD: "bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300",
  OPTIONS: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  PATCH: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  POST: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  PUT: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
};

/** 「全部」不是资产类型，单独用一个哨兵值，避免和后端枚举混在一起。 */
const ALL = "all" as const;
type TypeFilter = NewAssetType | typeof ALL;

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

const ALL_META: TypeMeta = { label: "全部", short: "全部", icon: LayersIcon, hex: "#94a3b8" };

const FILTERS: { key: TypeFilter }[] = [{ key: ALL }, ...TABS.map((item) => ({ key: item.key }))];

function metaOf(key: TypeFilter): TypeMeta {
  return key === ALL ? ALL_META : TYPE_META[key];
}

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

function serviceAddress(asset: Asset): string {
  return [firstText([asset.ip, asset.domain], ""), asset.port]
    .filter((value) => value !== undefined && value !== "")
    .join(":");
}

/** 表格主标识：一行里最该被认出来的那个值。 */
function primaryValue(asset: Asset): string {
  switch (asset.type) {
    case "root_domain":
    case "subdomain":
      return firstText([asset.domain], "—");
    case "ip":
      return firstText([asset.ip], "—");
    case "app":
      return firstText([asset.app_name, asset.url], "—");
    case "service":
      return firstText([asset.url, serviceAddress(asset)], "—");
    case "endpoint":
      return firstText([asset.url], "—");
  }
}

function recordValueText(asset: Asset): string {
  const value = asset.record_value;
  if (Array.isArray(value)) return value.filter(Boolean).join(", ");
  return value || "";
}

function paramTexts(asset: Asset): string[] {
  return (asset.params ?? []).map((param) => {
    const item = param as Record<string, string>;
    return item.name ? `${item.name}(${item.location || item.in || "?"})` : "?";
  });
}

/** 「全部」视图里每行展示的关键属性：标签 + 值，空的直接省掉。 */
type Fact = { label: string; value: string };

function assetFacts(asset: Asset): Fact[] {
  const facts: Fact[] = [];
  const push = (label: string, value?: string | number | null) => {
    if (value === undefined || value === null || String(value).trim() === "") return;
    facts.push({ label, value: String(value) });
  };
  switch (asset.type) {
    case "root_domain":
      push("ICP", asset.icp);
      break;
    case "subdomain":
      push("根域名", asset.root_domain);
      push("解析", [asset.record_type, recordValueText(asset)].filter(Boolean).join(" "));
      break;
    case "ip":
      push("C 段", asset.c_segment);
      push(
        "端口",
        (asset.open_ports ?? [])
          .map((item) => (item.service ? `${item.port}/${item.service}` : String(item.port)))
          .join(" "),
      );
      break;
    case "app":
      push("分类", asset.category);
      push("标题", asset.page_title);
      push("指纹", (asset.technologies ?? []).join(" "));
      break;
    case "service":
      push("地址", serviceAddress(asset));
      push("服务", firstText([asset.service_name, asset.service_type], ""));
      push("状态", asset.status_code);
      push("标题", asset.page_title);
      push("指纹", (asset.technologies ?? []).join(" "));
      push("响应", asset.content_length != null ? fmtBytes(asset.content_length, "") : "");
      break;
    case "endpoint":
      push("参数", paramTexts(asset).join(" "));
      break;
  }
  return facts;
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

/** 一键复制主标识（资产页最高频动作）。 */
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

// ── 表格行 ──────────────────────────────────────────────────────────────────

function RemoveButton({ asset, onRemove }: { asset: Asset; onRemove: (asset: Asset) => void }) {
  return (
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
}

function TypeCell({ type }: { type: NewAssetType }) {
  const meta = TYPE_META[type];
  const Icon = meta.icon;
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap text-xs">
      <Icon className="size-3.5 shrink-0" style={{ color: meta.hex }} />
      {meta.short}
    </span>
  );
}

function AssetIdentity({ asset }: { asset: Asset }) {
  const value = primaryValue(asset);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate font-medium font-mono text-xs" title={value}>
        {value}
      </span>
      {asset.type === "endpoint" ? <MethodBadge method={asset.method ?? ""} /> : null}
      {asset.status_code != null ? (
        <span
          className={cn("shrink-0 font-mono font-semibold text-[11px] tabular-nums", statusTone(asset.status_code))}
        >
          {asset.status_code}
        </span>
      ) : null}
      <CopyValue value={value} label="资产标识" />
    </span>
  );
}

/** 「全部」视图的一行：类型 + 标识 + 关键属性 + 来源。 */
function AllAssetRow({ asset, onRemove }: { asset: Asset; onRemove: (asset: Asset) => void }) {
  const facts = assetFacts(asset);
  return (
    <TableRow className="hover:bg-muted/30">
      <TableCell className="whitespace-nowrap">
        <TypeCell type={asset.type} />
      </TableCell>
      <TableCell className="max-w-[22rem]">
        <AssetIdentity asset={asset} />
      </TableCell>
      <TableCell className="max-w-[26rem] text-xs">
        {facts.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {facts.map((fact) => (
              <span key={`${fact.label}-${fact.value}`} className="whitespace-nowrap">
                <span className="text-muted-foreground">{fact.label} </span>
                <span className="font-mono">{fact.value}</span>
              </span>
            ))}
          </div>
        )}
      </TableCell>
      <TableCell>
        <SourceCell asset={asset} compact />
      </TableCell>
      <TableCell className="w-12 text-right">
        <RemoveButton asset={asset} onRemove={onRemove} />
      </TableCell>
    </TableRow>
  );
}

/** 单类型视图的行：保留每种资产各自的列，扫读时列就是语义。 */
function AssetTableRow({ asset, onRemove }: { asset: Asset; onRemove: (asset: Asset) => void }) {
  const first = <AssetIdentity asset={asset} />;
  const remove = <RemoveButton asset={asset} onRemove={onRemove} />;

  switch (asset.type) {
    case "root_domain":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="text-xs">{firstText([asset.icp], "—")}</TableCell>
          <TableCell>
            <SourceCell asset={asset} compact />
          </TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "subdomain":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="font-mono text-xs">{firstText([asset.root_domain], "—")}</TableCell>
          <TableCell className="text-xs">{firstText([asset.record_type], "—")}</TableCell>
          <TableCell className="max-w-xs truncate font-mono text-xs" title={recordValueText(asset)}>
            {recordValueText(asset) || "—"}
          </TableCell>
          <TableCell>
            <SourceCell asset={asset} compact />
          </TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "ip":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="font-mono text-xs">{firstText([asset.c_segment], "—")}</TableCell>
          <TableCell>
            <Chips items={asset.bound_domains ?? []} mono max={3} />
          </TableCell>
          <TableCell>
            <Chips
              items={(asset.open_ports ?? []).map((item) =>
                item.service ? `${item.port}/${item.service}` : String(item.port),
              )}
              mono
              max={6}
            />
          </TableCell>
          <TableCell>
            <SourceCell asset={asset} compact />
          </TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "app":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell>{first}</TableCell>
          <TableCell className="max-w-[16rem] truncate font-mono text-xs" title={asset.url}>
            {firstText([asset.url], "—")}
          </TableCell>
          <TableCell className="text-xs">{firstText([asset.category], "—")}</TableCell>
          <TableCell className="max-w-48 truncate text-xs">{firstText([asset.page_title], "—")}</TableCell>
          <TableCell>
            <Chips items={asset.technologies ?? []} max={4} />
          </TableCell>
          <TableCell>
            <SourceCell asset={asset} compact />
          </TableCell>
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
          <TableCell className="whitespace-nowrap text-xs">
            {firstText([asset.service_name, asset.service_type], "—")}
          </TableCell>
          <TableCell>
            {asset.status_code != null ? (
              <span className={cn("font-mono font-semibold text-xs tabular-nums", statusTone(asset.status_code))}>
                {asset.status_code}
              </span>
            ) : (
              "—"
            )}
          </TableCell>
          <TableCell
            className="max-w-40 truncate text-xs"
            title={[asset.page_title, ...(asset.technologies ?? [])].filter(Boolean).join(" · ")}
          >
            {firstText([asset.page_title, (asset.technologies ?? []).join(", ")], "—")}
          </TableCell>
          <TableCell className="whitespace-nowrap text-xs tabular-nums">
            {fmtBytes(asset.content_length, "—")}
          </TableCell>
          <TableCell>
            <SourceCell asset={asset} compact />
          </TableCell>
          <TableCell className="w-12 text-right">{remove}</TableCell>
        </TableRow>
      );
    case "endpoint":
      return (
        <TableRow className="hover:bg-muted/30">
          <TableCell className="w-16">
            <MethodBadge method={asset.method ?? ""} />
          </TableCell>
          <TableCell>{first}</TableCell>
          <TableCell>
            <Chips items={paramTexts(asset)} mono max={5} />
          </TableCell>
          <TableCell>
            <SourceCell asset={asset} compact />
          </TableCell>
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

const ALL_COLS = ["类型", "资产标识", "关键属性", "来源", ""];

// 骨架屏用固定 key，不用数组下标（下标做 key 会在刷新时错位复用节点）。
const SKELETON_ROWS = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"];
const SKELETON_CELLS = ["c1", "c2", "c3", "c4", "c5"];

// ── 关键词 → 查询表达式 ─────────────────────────────────────────────────────

/**
 * 判断输入是不是显式的 DSL 写法（有字段名 + 运算符，或 AND/OR 逻辑）。
 * 与全局资产页一致的判定，两端对「用户到底想搜什么」的理解才统一。
 */
/**
 * 后端 DSL 支持的字段名（与 db/asset_dsl.go 的白名单对齐）。
 * 判定「这是不是 DSL」必须靠白名单：只看「有 a=b 形状」会把
 * `api/v1?a=1` 这类真实 URL 当成表达式，用户搜接口路径就永远搜不到。
 */
const DSL_FIELDS = new Set([
  "id",
  "domain",
  "root_domain",
  "ip",
  "url",
  "page_title",
  "title",
  "icp",
  "service_name",
  "service_type",
  "app_name",
  "bundle_id",
  "category",
  "app_icp",
  "method",
  "record_type",
  "technology",
  "technologies",
  "tech",
  "port",
  "status",
  "status_code",
  "company_id",
  "task_id",
]);

/**
 * 判断输入是不是显式 DSL 写法。只有「已知字段名 + 比较运算符」或
 * 明确的两字符运算符（== / != / >= / <=）才算；普通关键词（含 URL、括号、
 * 等号）一律当关键词处理。
 *
 * 注意没有把单独的 AND / OR 当判据：用户可能就想搜含 "and" 的名字，
 * 而 `domain=a AND port>80` 这种真正的逻辑式已经由字段规则命中。
 */
function looksLikeDSL(value: string): boolean {
  if (/(==|!=|>=|<=)/.test(value)) return true;
  return [...value.matchAll(/([a-z_][a-z0-9_]*)\s*(=|<|>)/gi)].some((match) => DSL_FIELDS.has(match[1].toLowerCase()));
}

/**
 * 把搜索框输入转成后端查询串。
 *
 * 后端 /api/assets 的 dsl 参数走 DSL 解析器：`(`、`)`、`!` 等都是语法字符，
 * 普通关键词里一旦带上它们（比如 `api/v1?a=1`、`foo(bar)`）就会直接报
 * 「DSL 语法错误」。这个框现在对用户就是一个关键词框，所以：
 *   - 像 DSL（含字段运算符 / AND / OR）→ 原样传，高级用法不受影响；
 *   - 其余按空格/逗号切词，每个词加引号后以 AND 连接，等价于「全部包含」，
 *     且不会让运算符字符进入解析器。
 */
function toAssetQuery(value: string): string {
  const text = value.trim();
  if (!text) return "";
  if (looksLikeDSL(text)) return text;
  const terms = text
    .split(/[\s,，]+/)
    .map((term) => term.trim())
    .filter(Boolean)
    .map((term) => `"${term.replace(/"/g, "")}"`);
  return terms.join(" AND ");
}

// ── 搜索框 ──────────────────────────────────────────────────────────────────

/**
 * 任务资产搜索框：普通关键词输入。
 *
 * 有意不同于全局资产页的 DSL 搜索框 —— 那边是等宽字体 + 字段/运算符补全下拉，
 * 一眼就是「同一个组件」。这里只做一件事：输入关键词回车或停手就筛。
 * 后端仍兼容 DSL，所以老写法不会失效，但界面上不再教用户写表达式。
 */
function AssetSearchBox({
  value,
  onChange,
  loading,
  error,
  resultText,
}: {
  value: string;
  onChange: (value: string) => void;
  loading: boolean;
  error: string;
  resultText: string;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const hasValue = value.trim() !== "";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-2">
        <div
          className={cn(
            "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-transparent bg-muted/60 pr-1.5 pl-3",
            "transition-colors focus-within:border-border focus-within:bg-background",
          )}
        >
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          {/* 全局 :focus-visible 的 outline 盖过了工具类；内联关掉，只保留容器的轻微 focus-within 变化。 */}
          <Input
            ref={inputRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="搜索域名、IP、URL、标题…"
            aria-label="搜索测试资产"
            title="直接输入关键词即可；也支持 domain=example 这类高级语法"
            className="h-8 flex-1 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
            style={{ outline: "none" }}
          />
          {loading ? <Spinner className="size-3.5 shrink-0" /> : null}
          {hasValue ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className="shrink-0 rounded-full"
              aria-label="清除搜索"
              title="清除搜索"
              onClick={() => {
                onChange("");
                inputRef.current?.focus();
              }}
            >
              <XIcon />
            </Button>
          ) : null}
        </div>
        {hasValue ? <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{resultText}</span> : null}
      </div>
      {error ? <p className="pl-3 text-destructive text-xs [overflow-wrap:anywhere]">{error}</p> : null}
    </div>
  );
}

// ── 内容区（表格 + 分页）────────────────────────────────────────────────────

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
  query,
  onClearQuery,
  onShowAll,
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
  tab: TypeFilter;
  total: number;
  query: string;
  onClearQuery: () => void;
  onShowAll: () => void;
}) {
  const pageCount = Math.max(1, Math.ceil(total / size));
  const start = total === 0 ? 0 : page * size + 1;
  const end = Math.min(total, page * size + assets.length);
  const meta = metaOf(tab);
  const Icon = meta.icon;
  const searching = query.trim() !== "";

  if (!loaded) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">类型</TableHead>
                <TableHead>资产标识</TableHead>
                <TableHead>关键属性</TableHead>
                <TableHead className="w-24">来源</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {SKELETON_ROWS.map((rowKey) => (
                <TableRow key={rowKey}>
                  {SKELETON_CELLS.map((cellKey) => (
                    <TableCell key={cellKey}>
                      <Skeleton className="h-4 w-full max-w-40" />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
        <p className="font-medium text-sm">{searching ? "没有匹配的资产" : "当前分类暂无资产"}</p>
        <p className="max-w-sm text-muted-foreground text-xs">
          {searching
            ? `关键词「${query.trim()}」在本任务${tab === ALL ? "" : `的${meta.label}里`}没有命中。`
            : "Agent 在测试过程中登记的资产会自动出现在这里；也可以手动新增测试范围。"}
        </p>
        <div className="mt-1 flex items-center gap-2">
          {searching ? (
            <Button variant="outline" size="sm" onClick={onClearQuery}>
              清除关键词
            </Button>
          ) : null}
          {tab !== ALL ? (
            <Button variant="outline" size="sm" onClick={onShowAll}>
              查看全部资产
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="scrollbar-thin min-h-0 flex-1 overflow-auto rounded-xl border">
        {/* 最小宽度按「四列能放下来源」定：1280 宽的窗口里 64rem 会把来源列切掉一半，
            表格自己横向滚动，反而看不到最右边的来源和移出按钮。 */}
        <Table className="w-full min-w-[52rem]">
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              {(tab === ALL ? ALL_COLS : TABLE_COLS[tab]).map((column) => (
                <TableHead key={column}>{column}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {assets.map((asset) =>
              tab === ALL ? (
                <AllAssetRow key={asset.id} asset={asset} onRemove={onRemove} />
              ) : (
                <AssetTableRow key={asset.id} asset={asset} onRemove={onRemove} />
              ),
            )}
          </TableBody>
        </Table>
      </div>

      {/* 分页：页大小 + 区间 + 上一页/下一页 */}
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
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
  const [tab, setTab] = React.useState<TypeFilter>(ALL);
  const [page, setPage] = React.useState(0);
  const [size, setSize] = React.useState(50);
  const [query, setQuery] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [dslError, setDslError] = React.useState("");
  const [refreshKey, setRefreshKey] = React.useState(0);
  const [addOpen, setAddOpen] = React.useState(false);
  const [removeTarget, setRemoveTarget] = React.useState<Asset | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const assetsRequestRef = React.useRef(0);
  // 上一次后台轮询的数据签名：与上次一致就跳过 setState。
  const lastSigRef = React.useRef("");
  const searching = query.trim() !== "";

  // 查询 / 类型 / 页大小变化时回到第一页。
  // biome-ignore lint/correctness/useExhaustiveDependencies: these controls intentionally reset server pagination.
  React.useEffect(() => setPage(0), [tab, size, query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey is an explicit manual-reload trigger.
  React.useEffect(() => {
    let active = true;
    const keyword = query.trim();
    // API 侧用的是表达式（关键词会被转成 AND 连接的全文词），界面展示保留原始输入。
    const searchExpr = toAssetQuery(keyword);
    const typeParam = tab === ALL ? "" : tab;
    const request = ++assetsRequestRef.current;
    // silent：后台轮询用。不点亮加载态、结果没变不 setState。
    const load = async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [current, nextCounts] = await Promise.all([
          searchExpr
            ? api.searchTaskAssets(taskId, searchExpr, typeParam, size, page * size)
            : api.taskAssets(taskId, typeParam, size, page * size),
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
        if (keyword) {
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
    const debounce = setTimeout(() => void load(false), keyword ? 400 : 0);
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
  const filterListRef = React.useRef<HTMLDivElement>(null);

  // 选中同一类型再点一次 = 取消筛选，回到「全部」。没有这一步，用户点错一次
  // 就只能被困在某个分类里（该分类为空时尤其像「资产全没了」）。
  const selectType = (next: TypeFilter) => {
    setTab((current) => (current === next && next !== ALL ? ALL : next));
  };

  // 键盘左右切换（原生 tablist 语义）。
  const onTabKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = FILTERS.findIndex((item) => item.key === tab);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = FILTERS[(index + step + FILTERS.length) % FILTERS.length].key;
    setTab(next);
    const buttons = filterListRef.current?.querySelectorAll<HTMLButtonElement>("[role=tab]");
    buttons?.[(index + step + FILTERS.length) % FILTERS.length]?.focus();
  };

  // 副标题只在「真的没有资产」时才说没有资产，否则这里永远在说一句话：
  // 有资产的任务被写成「还没有关联任何资产」是最容易被当成故障的错文案。
  let hint = "当前任务关联的域名、IP、应用、服务与接口；Agent 新登记的资产会自动出现在这里。";
  if (totalAll === 0 && loaded) hint = "当前任务还没有关联任何资产；Agent 新登记的资产会自动出现在这里。";
  else if (searching) hint = `正在按关键词「${query.trim()}」筛选；清除关键词可查看全部资产。`;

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
          <p className="truncate text-muted-foreground text-xs">{hint}</p>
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

      {/* 类型筛选：全部 + 六类；再点一次选中的类型即取消 */}
      <div
        ref={filterListRef}
        role="tablist"
        aria-label="资产类型"
        onKeyDown={onTabKeyDown}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7"
      >
        {FILTERS.map((filter) => {
          const meta = metaOf(filter.key);
          const value = filter.key === ALL ? totalAll : (counts[filter.key] ?? 0);
          const selected = tab === filter.key;
          const share = totalAll ? (value / totalAll) * 100 : 0;
          const Icon = meta.icon;
          let hint = `只看${meta.label}`;
          if (filter.key === ALL) hint = "查看全部类型的资产";
          else if (selected) hint = `取消「${meta.label}」筛选，查看全部`;
          return (
            <button
              key={filter.key}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectType(filter.key)}
              title={hint}
              className={cn(
                "group flex min-w-0 flex-col gap-1 rounded-xl border px-3 py-2 text-left transition-all",
                selected
                  ? "border-transparent bg-card shadow-sm ring-2"
                  : "border-border/70 bg-card/40 hover:border-foreground/20 hover:bg-card",
              )}
              style={
                selected
                  ? ({ "--tw-ring-color": meta.hex, boxShadow: `0 4px 14px -6px ${meta.hex}80` } as React.CSSProperties)
                  : undefined
              }
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className="flex size-6 shrink-0 items-center justify-center rounded-md transition-colors"
                  style={{
                    background: selected ? meta.hex : `${meta.hex}1f`,
                    color: selected ? "#0b1220" : meta.hex,
                  }}
                >
                  <Icon className="size-3.5" />
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-xs",
                    selected ? "font-semibold" : "text-muted-foreground",
                  )}
                >
                  {meta.label}
                </span>
                <span className="shrink-0 font-semibold text-sm tabular-nums">{value}</span>
              </span>
              <span className="h-1 w-full overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full transition-[width] duration-300"
                  style={{ width: `${Math.max(value ? 4 : 0, share)}%`, background: meta.hex }}
                />
              </span>
            </button>
          );
        })}
      </div>

      {/* 工具行：搜索 + 生效中的筛选（每条都可单独移除） */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-56 flex-1">
          <AssetSearchBox
            value={query}
            onChange={setQuery}
            loading={loading}
            error={dslError}
            resultText={searching ? `${total} 条` : ""}
          />
        </div>
      </div>

      {searching || tab !== ALL ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">筛选</span>
          {tab !== ALL ? (
            <Badge variant="secondary" className="gap-1 font-normal">
              {metaOf(tab).label}
              <button type="button" aria-label="取消类型筛选" title="取消类型筛选" onClick={() => setTab(ALL)}>
                <XIcon className="size-3" />
              </button>
            </Badge>
          ) : null}
          {searching ? (
            <Badge variant="secondary" className="max-w-64 gap-1 font-normal">
              <span className="truncate" title={query.trim()}>
                关键词：{query.trim()}
              </span>
              <button type="button" aria-label="清除关键词" title="清除关键词" onClick={() => setQuery("")}>
                <XIcon className="size-3" />
              </button>
            </Badge>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => {
              setQuery("");
              setTab(ALL);
            }}
          >
            清除全部筛选
          </Button>
        </div>
      ) : null}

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
        query={query}
        onClearQuery={() => setQuery("")}
        onShowAll={() => setTab(ALL)}
      />

      <AddTaskAssetsSheet onAttached={refresh} onOpenChange={setAddOpen} open={addOpen} taskId={taskId} />

      {/*
        关闭一直允许：请求进行中也允许取消/点外关闭。
        之前 onOpenChange 里有 `!removing`、取消按钮也 disabled，等于把三个出口
        （Esc / 点外部 / 取消按钮）一起锁死；接口慢或挂住时弹窗变成关不掉的浮层，
        而且 disabled 的按钮没有任何说明。现在关掉只是收起弹窗，请求照常完成，
        完成后再刷新列表 —— 结果用 toast 告知，不需要用户盯着转圈。
      */}
      <AlertDialog open={Boolean(removeTarget)} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>移出当前任务？</AlertDialogTitle>
            <AlertDialogDescription className="[overflow-wrap:anywhere]">
              {removeTarget ? `将“${assetLabel(removeTarget)}”从当前任务的测试资产中移出。` : ""}
              全局资产、关联流量和历史黑板锚点会继续保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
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
