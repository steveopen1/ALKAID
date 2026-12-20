/**
 * page.tsx：发现列表页，提供平铺 / 按任务分组 / 资产树三种视图，支持筛选、导出、行内编辑、复测与深入。
 * 主要函数/类型：
 *   - FindingsPage：页面主体，拉取 api.findingsPage / findingGroups / findingAssetTree 及统计
 *   - AssetTreeState / GroupFindingsState / FlatFindingsState：三种视图各自的快照状态
 *   - findingGroupKey：任务分组键（未分配任务用哨兵值）
 */
"use client";

import * as React from "react";

import Link from "next/link";

import {
  ArrowUpRightIcon,
  BugIcon,
  ChevronRightIcon,
  ClockIcon,
  DownloadIcon,
  InfoIcon,
  SearchIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { FilteredEmptyState } from "@/components/filtered-empty-state";
import { FindingCaseList } from "@/components/finding-case-list";
import { FindingDateFilter, type FindingDateRange } from "@/components/finding-date-filter";
import { FindingRetestDialog } from "@/components/finding-retest-dialog";
import { PageSkeleton } from "@/components/page-state";
import { RefreshingBar } from "@/components/loading-indicator";
import { usePoll } from "@/hooks/use-poll";
import { SelectAllToolbarButton } from "@/components/select-all-control";
import { DistributionBar, MiniTrend, type VizTone } from "@/components/biz-viz";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { getLocalStorageValue, setLocalStorageValue } from "@/lib/local-storage.client";
import { SEVERITY_FILTER_OPTIONS, statusMeta } from "@/lib/status";
import type {
  ActiveFindingRetest,
  Finding,
  FindingAssetNode,
  FindingCaseListRow,
  FindingGroup,
  FindingStats,
  FindingStatus,
  Severity,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { VULN_CLASS_LABELS, vulnClassLabel, vulnClassTone } from "@/lib/vulnclass";

import { AssetTree, assetPathOf } from "./_components/asset-tree";
import {
  FINDING_STATUSES,
  type FindingEdit,
  type FindingReport,
  FindingsTable,
  findingRowKey,
  fmtTime,
  isSameFinding,
  SEVERITIES,
  UNASSIGNED_TASK,
} from "./_components/findings-table";

const FINDING_LIST_PREFERENCE_KEY = "alkaid_finding_list_preferences";

// 列表视图:flat = 跨任务平铺大表(默认);grouped = 按任务分组折叠;
// asset = 左侧资产树 + 右侧该子树下的发现。
type FindingView = "cases" | "flat" | "grouped" | "asset";

const FINDING_VIEWS: FindingView[] = ["cases", "flat", "grouped", "asset"];

// 资产树的一次性快照。与另外两个视图不同,资产视图不轮询:进入视图、改筛选、
// 或本页改动了发现之后才重新查询。
interface AssetTreeState {
  nodes: FindingAssetNode[];
  findingTotal: number;
  truncated: boolean;
  droppedKinds: string[];
  loaded: boolean;
  loading: boolean;
}

const EMPTY_ASSET_TREE: AssetTreeState = {
  nodes: [],
  findingTotal: 0,
  truncated: false,
  droppedKinds: [],
  loaded: false,
  loading: false,
};

// 分组视图里每个已展开任务组自带一份分页状态,彼此独立。
interface GroupFindingsState {
  caseRows: FindingCaseListRow[];
  items: Finding[];
  total: number;
  page: number;
  pageSize: number;
  loaded: boolean;
  loading: boolean;
}

// 平铺视图的页码单独放 state(而非塞进快照),筛选一变就能连带重置并触发重新加载。
interface FlatFindingsState {
  caseRows: FindingCaseListRow[];
  items: Finding[];
  total: number;
  loaded: boolean;
  loading: boolean;
}

const EMPTY_FLAT_STATE: FlatFindingsState = { caseRows: [], items: [], total: 0, loaded: false, loading: false };

function findingGroupKey(group: FindingGroup) {
  return group.task_id === null ? UNASSIGNED_TASK : String(group.task_id);
}

const EMPTY_STATS: FindingStats = {
  total: 0,
  pending: 0,
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  vulnclasses: [],
  tasks: [],
};

// FindingsViz 是发现页顶部的两块图：类型分布（横向堆叠）+ 近 14 天趋势。
//
// 数据来自 stats（后端一次 GROUP BY），不是前端拿当前页聚合 —— 分页数据
// 聚合出来是局部趋势，会让人把「这一页只有 3 个」误读成「今天只发现 3 个」。
function FindingsViz({
  stats,
  selected,
  onSelectClass,
  onClearClass,
}: {
  stats: FindingStats;
  selected?: string;
  onSelectClass?: (label: string) => void;
  onClearClass?: () => void;
}) {
  const classSegments = React.useMemo(() => {
    const rows = stats.by_vulnclass ?? [];
    // 类型 → 语义色：映射收敛到 lib/vulnclass.vulnClassTone（列表徽标也用同一张表）。
    const toneOf = (vc: string): VizTone => vulnClassTone(vc) as VizTone;
    // 「其他」这个桶必须唯一：以前先把前 8 名原样画出来、再把第 9 名之后的合并成「其他」，
    // 如果前 8 名里本来就有一类叫「其他」（vulnclass=other / 未分类），
    // 页面上就会出现两个「其他」（而且图例 key 也撞了）。
    // 现在：先把"本身就是其他/未分类"的类单独摘出来，一起并进那个聚合桶。
    const isOtherish = (vc: string) => {
      const label = vulnClassLabel(vc);
      return vc === "other" || vc === "unknown" || label === "其他" || label === "未分类" || !label;
    };
    const sorted = [...rows].sort((a, b) => b.count - a.count);
    const otherishCount = sorted.filter((r) => isOtherish(r.vulnclass)).reduce((sum, r) => sum + r.count, 0);
    const named = sorted.filter((r) => !isOtherish(r.vulnclass));
    const head = named.slice(0, 8);
    const restCount = named.slice(8).reduce((sum, r) => sum + r.count, 0) + otherishCount;
    // 中文标签可能撞车（两个不同 key 映射到同一个显示名）：按 label 合并，保证图例唯一。
    const merged = new Map<string, { label: string; value: number; tone: VizTone }>();
    for (const r of head) {
      const label = vulnClassLabel(r.vulnclass);
      const hit = merged.get(label);
      if (hit) hit.value += r.count;
      else merged.set(label, { label, value: r.count, tone: toneOf(r.vulnclass) });
    }
    const segs = [...merged.values()];
    if (restCount > 0) segs.push({ label: "其他", value: restCount, tone: "slate" });
    return segs;
  }, [stats.by_vulnclass]);

  const hasTypeData = (stats.by_vulnclass ?? []).length > 0;
  const daily = stats.daily ?? [];
  const hasTrend = daily.some((d) => d.count > 0);

  if (!hasTypeData && !hasTrend) return null;

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card className="py-3">
        <CardContent className="px-4">
          <DistributionBar
            segments={classSegments}
            title="漏洞类型分布"
            onSelect={onSelectClass}
            selected={selected}
            action={
              // 下钻后必须有一条明确的回路：再点一次同一条，或点这里，都能回到「全部」。
              selected && onClearClass ? (
                <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={onClearClass}>
                  <XIcon className="size-3" />
                  全部
                </Button>
              ) : null
            }
          />
        </CardContent>
      </Card>
      <Card className="py-3">
        <CardContent className="px-4">
          <MiniTrend
            points={daily.map((d) => ({ label: d.day, value: d.count }))}
            title="近 14 天新增"
            tone="blue"
            height={44}
          />
        </CardContent>
      </Card>
    </div>
  );
}

export default function FindingsPage() {
  const [view, setView] = React.useState<FindingView>("cases");
  const [severity, setSeverity] = React.useState<"all" | Severity>("all");
  const [status, setStatus] = React.useState<"all" | FindingStatus>("all");
  const [vulnclass, setVulnclass] = React.useState<string>("all");
  // 从类型色条下钻前的视图：点「全部」时回到这里，而不是永远停在平铺列表。
  const preDrillView = React.useRef<FindingView>("cases");
  const clearClassFilter = React.useCallback(() => {
    setVulnclass("all");
    setView(preDrillView.current ?? "cases");
  }, []);
  const [task, setTask] = React.useState<string>("all");
  const [sort, setSort] = React.useState<"severity" | "time">("severity");
  const [search, setSearch] = React.useState("");
  // 两路轮询共用同一个 hook 实现（隐藏暂停 / 在飞跳过 / 失败退避）。
  // 列表与统计各自独立，所以用两个实例。
  const runPoll = usePoll({ intervalMs: 5000 });
  const runStatsPoll = usePoll({ intervalMs: 5000 });
  const [query, setQuery] = React.useState("");
  const [dateRange, setDateRange] = React.useState<FindingDateRange>({});
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [flat, setFlat] = React.useState<FlatFindingsState>(EMPTY_FLAT_STATE);
  const [flatPage, setFlatPage] = React.useState(1);
  const [flatPageSize, setFlatPageSize] = React.useState(20);
  const [assetTree, setAssetTree] = React.useState<AssetTreeState>(EMPTY_ASSET_TREE);
  const [assetScope, setAssetScope] = React.useState<string | null>(null);
  const [groups, setGroups] = React.useState<FindingGroup[]>([]);
  const [groupTotal, setGroupTotal] = React.useState(0);
  const [expandedGroups, setExpandedGroups] = React.useState<Set<string>>(() => new Set());
  const [groupFindings, setGroupFindings] = React.useState<Record<string, GroupFindingsState>>({});
  const [total, setTotal] = React.useState(0);
  const [stats, setStats] = React.useState<FindingStats>(EMPTY_STATS);
  const [statsLoaded, setStatsLoaded] = React.useState(false);
  const [preferencesHydrated, setPreferencesHydrated] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [deepenFinding, setDeepenFinding] = React.useState<Finding | null>(null);
  const [retestFinding, setRetestFinding] = React.useState<Finding | null>(null);
  const [activeRetests, setActiveRetests] = React.useState<Record<string, ActiveFindingRetest>>({});
  const activeRetestFingerprint = Object.values(activeRetests)
    .map((item) => item.id)
    .join(",");
  const retestRefreshVersion = React.useRef(0);
  const [deepenDescription, setDeepenDescription] = React.useState("");
  const [deepening, setDeepening] = React.useState(false);
  const filterFingerprint = JSON.stringify([
    severity,
    status,
    vulnclass,
    task,
    sort,
    query,
    dateRange.from,
    dateRange.to,
  ]);
  const activeFilterFingerprint = React.useRef(filterFingerprint);
  activeFilterFingerprint.current = filterFingerprint;

  // 一个轻量请求覆盖所有行/视图，避免逐行拉取完整复测历史；等待上一轮完成再轮询。
  React.useEffect(() => {
    let disposed = false;
    let failed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refreshRetests() {
      const version = retestRefreshVersion.current;
      try {
        const rows = await api.activeFindingRetests();
        if (disposed || version !== retestRefreshVersion.current) return;
        setActiveRetests(Object.fromEntries(rows.map((item) => [item.finding_id, item])));
        failed = false;
      } catch (error) {
        if (!disposed && !failed) toast.error(`加载复测状态失败：${(error as Error).message}`);
        failed = true;
      } finally {
        if (!disposed) timer = setTimeout(() => void refreshRetests(), 3000);
      }
    }
    void refreshRetests();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, []);

  React.useEffect(() => {
    const raw = getLocalStorageValue(FINDING_LIST_PREFERENCE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as {
          view?: unknown;
          severity?: unknown;
          status?: unknown;
          vulnclass?: unknown;
          task?: unknown;
          sort?: unknown;
        };
        if (FINDING_VIEWS.includes(parsed.view as FindingView)) setView(parsed.view as FindingView);
        if (parsed.severity === "all" || SEVERITIES.includes(parsed.severity as Severity)) {
          setSeverity(parsed.severity as "all" | Severity);
        }
        if (parsed.status === "all" || FINDING_STATUSES.includes(parsed.status as FindingStatus)) {
          setStatus(parsed.status as "all" | FindingStatus);
        }
        if (typeof parsed.vulnclass === "string" && parsed.vulnclass) setVulnclass(parsed.vulnclass);
        if (typeof parsed.task === "string" && parsed.task) setTask(parsed.task);
        if (parsed.sort === "severity" || parsed.sort === "time") setSort(parsed.sort);
      } catch {
        // Ignore malformed or legacy preferences and retain the defaults.
      }
    }
    setPreferencesHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!preferencesHydrated) return;
    setLocalStorageValue(
      FINDING_LIST_PREFERENCE_KEY,
      JSON.stringify({ view, severity, status, vulnclass, task, sort }),
    );
  }, [preferencesHydrated, severity, sort, status, task, view, vulnclass]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // setFindings 同时改写两个视图缓存里的同一条发现,切换视图不会看到过期状态。
  const setFindings = React.useCallback((update: (current: Finding[]) => Finding[]) => {
    function applyUpdate<T extends { items: Finding[]; caseRows: FindingCaseListRow[] }>(current: T): T {
      const items = update(current.items);
      const byId = new Map(items.map((f) => [findingRowKey(f), f]));
      const caseRows = current.caseRows.flatMap((row) => {
        if (row.case) return [row];
        const finding = row.finding ? byId.get(findingRowKey(row.finding)) : undefined;
        return finding ? [{ ...row, finding }] : [];
      });
      return { ...current, items, caseRows };
    }
    setFlat(applyUpdate);
    setGroupFindings((current) => {
      const next: Record<string, GroupFindingsState> = {};
      for (const [key, state] of Object.entries(current)) {
        next[key] = applyUpdate(state);
      }
      return next;
    });
  }, []);

  // 勾选导出:按 finding_id(独立表 id)记选中项,跨页保留。
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  // 导出弹窗状态:范围(当前筛选/全部/选中) × 格式(md 单文件/md 分文件 zip/csv/json)。
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportScope, setExportScope] = React.useState<"filtered" | "all" | "selected">("filtered");
  const [exportFormat, setExportFormat] = React.useState<"md-single" | "md-zip" | "csv" | "json">("md-single");
  const [includeOriginals, setIncludeOriginals] = React.useState(false);
  const [reviewing, setReviewing] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  // 「全选全部筛选结果」进行中：跨页选择要打一次接口拉全量 id，期间禁用入口防重复点击。
  const [selectingAllMatching, setSelectingAllMatching] = React.useState(false);

  const toggleSelected = React.useCallback((id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const toggleSelectedPage = React.useCallback((ids: string[], checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const clearSelection = React.useCallback(() => setSelectedIds(new Set()), []);

  // 打开导出弹窗时,若有勾选项则默认范围切到「选中」,否则「当前筛选」。
  function openExport() {
    setExportScope(selectedIds.size > 0 ? "selected" : "filtered");
    setExportOpen(true);
  }

  async function doExport() {
    setExporting(true);
    try {
      await api.exportFindings({
        format: exportFormat,
        scope: exportScope,
        filters: {
          severity,
          status,
          vulnclass,
          task,
          query,
          sort,
          ...dateRange,
          assetScope: view === "asset" ? (assetScope ?? undefined) : undefined,
        },
        ids: [...selectedIds],
        includeOriginals,
      });
      setExportOpen(false);
      toast.success("已开始下载导出文件");
    } catch (e) {
      toast.error(`导出失败：${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  }

  const statsQuery = React.useCallback(
    () => ({
      severity,
      status,
      vulnclass,
      task,
      query,
      sort,
      ...dateRange,
      assetScope: view === "asset" ? (assetScope ?? undefined) : undefined,
    }),
    [severity, status, vulnclass, task, query, sort, dateRange, view, assetScope],
  );

  const flatRequest = React.useRef(0);
  const assetTreeRequest = React.useRef(0);
  const groupRequests = React.useRef<Record<string, number>>({});
  const groupsRequest = React.useRef(0);
  const flatStateRef = React.useRef(flat);
  const expandedGroupsRef = React.useRef(expandedGroups);
  const groupFindingsRef = React.useRef(groupFindings);
  const visibleGroupKeysRef = React.useRef<Set<string>>(new Set());
  flatStateRef.current = flat;
  expandedGroupsRef.current = expandedGroups;
  groupFindingsRef.current = groupFindings;
  visibleGroupKeysRef.current = new Set(groups.map(findingGroupKey));

  // 资产视图右侧列表 = 平铺列表 + 选中子树的筛选,所以两个视图共用一份列表状态。
  const activeAssetScope = view === "asset" ? assetScope : null;

  // selectAllMatching 拉取「当前筛选命中的全部 finding id」，一次性回填勾选集。
  // 表格勾选框只覆盖当前页；跨页全选若靠逐页点，大列表根本点不完，还会因为
  // 翻页丢弃未加载页的行。这里直接拿 id 清单，导出时走 scope=selected。
  const selectAllMatching = React.useCallback(async () => {
    setSelectingAllMatching(true);
    try {
      const { ids } = await api.findingIds({
        severity,
        status,
        vulnclass,
        task,
        query,
        sort,
        ...dateRange,
        assetScope: activeAssetScope ?? undefined,
      });
      setSelectedIds(new Set(ids.map(String)));
      if (ids.length === 0) toast.info("当前筛选没有可选择的发现");
      else toast.success(`已选中全部 ${ids.length} 条`);
    } catch (e) {
      toast.error(`全选失败：${(e as Error).message}`);
    } finally {
      setSelectingAllMatching(false);
    }
  }, [activeAssetScope, dateRange, query, severity, sort, status, task, vulnclass]);

  // loadFlat 拉取平铺视图的当前页;task 筛选交给后端,与分组视图共用同一批筛选条件。
  const loadFlat = React.useCallback(async () => {
    const requestFilter = filterFingerprint;
    if (activeFilterFingerprint.current !== requestFilter) return;
    const request = ++flatRequest.current;
    setFlat((current) => ({ ...current, loading: true }));
    try {
      // 「原始上报」必须是**真正的原始上报**：直接查 findings 表，
      // 而不是 finding_cases（合并组会把组内其它上报折叠掉，只剩 case 一行）。
      // 之前这里复用 findingCases，导致 409 条上报只显示 331 行；
      // 任务 17 有 186 条，发现模块只显示 131 条 —— 就是这个原因。
      const result = await api.findingsPage({
        page: flatPage,
        pageSize: flatPageSize,
        severity,
        status,
        vulnclass,
        task,
        query,
        sort,
        assetScope: activeAssetScope ?? undefined,
        ...dateRange,
      });
      if (request !== flatRequest.current || activeFilterFingerprint.current !== requestFilter) return;
      setFlat({
        caseRows: [],
        items: result.items,
        total: result.total,
        loaded: true,
        loading: false,
      });
    } catch {
      if (request !== flatRequest.current || activeFilterFingerprint.current !== requestFilter) return;
      // Polling keeps the last successful snapshot visible.
      setFlat((current) => ({ ...current, loading: false }));
    }
  }, [
    activeAssetScope,
    dateRange,
    filterFingerprint,
    flatPage,
    flatPageSize,
    severity,
    status,
    vulnclass,
    task,
    query,
    sort,
  ]);

  // loadAssetTree 取整棵资产树。树不随选中节点变化(否则选一下就塌成一条链),
  // 所以这里不带 assetScope。
  const loadAssetTree = React.useCallback(async () => {
    const requestFilter = filterFingerprint;
    if (activeFilterFingerprint.current !== requestFilter) return;
    const request = ++assetTreeRequest.current;
    setAssetTree((current) => ({ ...current, loading: true }));
    try {
      const result = await api.findingAssetTree({ severity, status, vulnclass, task, query, sort, ...dateRange });
      if (request !== assetTreeRequest.current || activeFilterFingerprint.current !== requestFilter) return;
      setAssetTree({
        nodes: result.nodes ?? [],
        findingTotal: result.finding_total ?? 0,
        truncated: Boolean(result.truncated),
        droppedKinds: result.dropped_kinds ?? [],
        loaded: true,
        loading: false,
      });
    } catch (e) {
      if (request !== assetTreeRequest.current || activeFilterFingerprint.current !== requestFilter) return;
      setAssetTree((current) => ({ ...current, loading: false }));
      toast.error(`资产树加载失败：${(e as Error).message}`);
    }
  }, [dateRange, filterFingerprint, severity, status, vulnclass, task, query, sort]);

  const refreshGroups = React.useCallback(async () => {
    const requestFilter = filterFingerprint;
    if (activeFilterFingerprint.current !== requestFilter) return;
    const request = ++groupsRequest.current;
    try {
      const result = await api.findingGroups({
        page,
        pageSize,
        severity,
        status,
        vulnclass,
        task,
        query,
        sort,
        ...dateRange,
      });
      if (request !== groupsRequest.current || activeFilterFingerprint.current !== requestFilter) return;
      setGroups(result.items);
      setGroupTotal(result.total);
      setTotal(result.finding_total);
    } catch {
      // Polling keeps the last successful snapshot visible.
    }
  }, [dateRange, filterFingerprint, page, pageSize, severity, status, vulnclass, task, query, sort]);

  const loadGroup = React.useCallback(
    async (key: string, groupPage: number, groupPageSize: number) => {
      const request = (groupRequests.current[key] ?? 0) + 1;
      const requestFilter = filterFingerprint;
      if (activeFilterFingerprint.current !== requestFilter) return;
      groupRequests.current[key] = request;
      setGroupFindings((current) => ({
        ...current,
        [key]: {
          caseRows: current[key]?.caseRows ?? [],
          items: current[key]?.items ?? [],
          total: current[key]?.total ?? 0,
          page: groupPage,
          pageSize: groupPageSize,
          loaded: current[key]?.loaded ?? false,
          loading: true,
        },
      }));
      try {
        const result = await api.findingCases(
          {
            page: groupPage,
            pageSize: groupPageSize,
            severity,
            status,
            vulnclass,
            task: key,
            query,
            sort,
            ...dateRange,
          },
          true,
        );
        if (groupRequests.current[key] !== request || activeFilterFingerprint.current !== requestFilter) return;
        setGroupFindings((current) => ({
          ...current,
          [key]: {
            caseRows: result.items,
            items: result.items.flatMap((row) => (row.finding ? [row.finding] : [])),
            total: result.total,
            page: result.page,
            pageSize: result.page_size,
            loaded: true,
            loading: false,
          },
        }));
      } catch {
        if (groupRequests.current[key] !== request || activeFilterFingerprint.current !== requestFilter) return;
        setGroupFindings((current) => ({
          ...current,
          [key]: {
            ...(current[key] ?? {
              caseRows: [],
              items: [],
              total: 0,
              page: groupPage,
              pageSize: groupPageSize,
              loaded: false,
            }),
            loading: false,
          },
        }));
      }
    },
    [dateRange, filterFingerprint, severity, status, vulnclass, query, sort],
  );

  React.useEffect(() => {
    for (const [key, state] of Object.entries(groupFindings)) {
      if (!state.loaded || state.loading) continue;
      const lastPage = Math.max(1, Math.ceil(state.total / state.pageSize));
      if (state.page > lastPage) void loadGroup(key, lastPage, state.pageSize);
    }
  }, [groupFindings, loadGroup]);

  const toggleGroup = React.useCallback(
    (key: string) => {
      const opening = !expandedGroups.has(key);
      const next = new Set(expandedGroups);
      if (opening) next.add(key);
      else next.delete(key);
      setExpandedGroups(next);
      const state = groupFindings[key];
      if (opening && !state?.loaded && !state?.loading) {
        void loadGroup(key, state?.page ?? 1, state?.pageSize ?? 10);
      }
    },
    [expandedGroups, groupFindings, loadGroup],
  );

  // 行内改动后刷新当前视图:平铺视图重拉当前页,分组视图刷组头 + 该发现所在的组。
  const refreshAfterMutation = React.useCallback(
    (finding: Finding, removed = false) => {
      if (view === "asset") {
        // 资产视图不轮询,所以改完要顺带把树的计数也重新算一次。
        void loadFlat();
        void loadAssetTree();
        return;
      }
      if (view === "flat") {
        // 删空最后一页时,页码由越界修正 effect 回退并连带重新加载。
        void loadFlat();
        return;
      }
      void refreshGroups();
      const key = finding.task_id ?? UNASSIGNED_TASK;
      const state = groupFindingsRef.current[key];
      if (state?.loaded) {
        const nextTotal = Math.max(0, state.total - (removed ? 1 : 0));
        const lastPage = Math.max(1, Math.ceil(nextTotal / state.pageSize));
        void loadGroup(key, Math.min(state.page, lastPage), state.pageSize);
      }
    },
    [loadAssetTree, loadFlat, loadGroup, refreshGroups, view],
  );

  // Reset every view's pagination and expansion when a shared finding filter changes.
  React.useEffect(() => {
    void filterFingerprint;
    setPage(1);
    setExpanded(null);
    setExpandedGroups(new Set());
    setGroupFindings({});
    setFlatPage(1);
    setFlat(EMPTY_FLAT_STATE);
    // 筛选变了树也会变,原先选中的节点可能已经不在树里,退回「全部资产」。
    setAssetScope(null);
    setAssetTree(EMPTY_ASSET_TREE);
  }, [filterFingerprint]);

  // 换资产节点等于换了一份结果集,回到第一页。
  React.useEffect(() => {
    void assetScope;
    setFlatPage(1);
  }, [assetScope]);

  // 资产树只在进入视图 / 筛选变化时查一次(以及本页改动发现后由
  // refreshAfterMutation 主动重拉),不做轮询。
  React.useEffect(() => {
    if (!preferencesHydrated || view !== "asset") return;
    void activeRetestFingerprint; // 复测结束可能改变状态筛选下的资产计数。
    void loadAssetTree();
  }, [activeRetestFingerprint, loadAssetTree, preferencesHydrated, view]);

  // 只轮询当前视图:平铺视图刷当前页,分组视图刷组头与每个已展开的组(其分页彼此独立)。
  // 资产视图只查一次(见下面的 return),它的左树是导航结构,没必要每 5 秒重算。
  // 等偏好水合后再发首个请求,否则会先按默认视图/筛选白拉一次。
  React.useEffect(() => {
    if (!preferencesHydrated) return;
    void activeRetestFingerprint; // 包括不定时轮询的资产视图，也在复测结束后刷新处置状态。
    const refresh = () => {
      if (view === "flat" || view === "asset") {
        if (!flatStateRef.current.loading) void loadFlat();
        return;
      }
      void refreshGroups();
      for (const key of expandedGroupsRef.current) {
        if (!visibleGroupKeysRef.current.has(key)) continue;
        const state = groupFindingsRef.current[key];
        if (state?.loaded && !state.loading) void loadGroup(key, state.page, state.pageSize);
      }
    };
    // 轮询交给 usePoll：页面隐藏时暂停、请求在飞时跳过、失败指数退避。
    // 之前是裸 setInterval —— 切到别的标签页也照跑（实测 20 秒 27 个请求）。
    runPoll(view === "asset" ? null : refresh);
    return () => runPoll(null);
  }, [activeRetestFingerprint, loadFlat, loadGroup, preferencesHydrated, refreshGroups, runPoll, view]);

  React.useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(groupTotal / pageSize));
    if (page > lastPage) setPage(lastPage);
  }, [groupTotal, page, pageSize]);

  React.useEffect(() => {
    if (!flat.loaded) return;
    const lastPage = Math.max(1, Math.ceil(flat.total / flatPageSize));
    if (flatPage > lastPage) setFlatPage(lastPage);
  }, [flat.loaded, flat.total, flatPage, flatPageSize]);

  // Whole-table aggregates (stat cards + vuln-class options) — independent of the
  // current page, so they stay exact.
  React.useEffect(() => {
    let alive = true;
    const load = () => {
      api
        .findingStats(statsQuery())
        .then((s) => {
          if (alive) {
            setStats(s);
            setStatsLoaded(true);
          }
        })
        .catch(() => {
          // Keep the previous aggregate snapshot until the next poll.
        });
    };
    load(); // 首轮仍立即拉（统计卡片不该等 5 秒才有数）
    runStatsPoll(load);
    return () => {
      alive = false;
      runStatsPoll(null);
    };
  }, [runStatsPoll, statsQuery]);

  React.useEffect(() => {
    if (!statsLoaded) return;
    if (vulnclass !== "all" && !stats.vulnclasses.includes(vulnclass)) setVulnclass("all");
    if (
      task !== "all" &&
      task !== UNASSIGNED_TASK &&
      !(stats.tasks ?? []).some((option) => String(option.id) === task)
    ) {
      setTask("all");
    }
  }, [stats, statsLoaded, task, vulnclass]);

  // updateStatus optimistically flips one finding's triage state, reverting on error.
  const updateStatus = React.useCallback(
    async (f: Finding, next: FindingStatus) => {
      if (!f.finding_id || next === f.status) return;
      const prev = f.status;
      setFindings((cur) => cur.map((x) => (isSameFinding(x, f) ? { ...x, status: next } : x)));
      try {
        await api.setFindingStatus(f.finding_id, next);
        toast.success(`已标记为「${statusMeta("finding", next).label}」`);
        // refresh stat cards (pending count) and drop the row if it no longer matches the status filter
        api
          .findingStats(statsQuery())
          .then(setStats)
          .catch(() => {
            // The row update remains valid even if the aggregate refresh fails.
          });
        if (status !== "all" && next !== status) {
          setFindings((cur) => cur.filter((x) => !isSameFinding(x, f)));
          setTotal((t) => Math.max(0, t - 1));
          setFlat((cur) => ({ ...cur, total: Math.max(0, cur.total - 1) }));
        }
        refreshAfterMutation(f);
      } catch (e) {
        setFindings((cur) => cur.map((x) => (isSameFinding(x, f) ? { ...x, status: prev } : x)));
        toast.error(`更新失败：${(e as Error).message}`);
      }
    },
    [refreshAfterMutation, setFindings, status],
  );

  // 行内展开的详细报告缓存按全局稳定行键存。report 是大段 Markdown,列表查询不带它,
  // 故展开时才按 finding_id 单独拉取一次;done 且文本为空 = 该漏洞暂无报告。
  const [reports, setReports] = React.useState<Record<string, FindingReport>>({});

  // 行内可编辑缓冲:当前展开行的名称/类别/严重等级,展开时用该行数据初始化,收起清空。
  // 单行展开,故一份缓冲即可。
  const [edit, setEdit] = React.useState<FindingEdit | null>(null);
  const [saving, setSaving] = React.useState(false);

  // toggle 展开/收起一行;新展开时初始化编辑缓冲,并(尚未取过时)按 finding_id 拉一次报告缓存。
  const toggleRow = React.useCallback(
    (f: Finding) => {
      const key = findingRowKey(f);
      const willOpen = expanded !== key;
      setExpanded(willOpen ? key : null);
      if (!willOpen) {
        setEdit(null);
        return;
      }
      setEdit({ name: f.name ?? "", vulnclass: f.vulnclass, severity: f.severity, remark: f.remark ?? "" });
      if (!f.finding_id || reports[key]) return;
      const fid = f.finding_id;
      setReports((r) => ({ ...r, [key]: { status: "loading", text: "" } }));
      api
        .getFinding(fid)
        .then((full) => setReports((r) => ({ ...r, [key]: { status: "done", text: full.report ?? "" } })))
        .catch(() => setReports((r) => ({ ...r, [key]: { status: "error", text: "" } })));
    },
    [expanded, reports],
  );

  // saveEdit 保存当前展开行的名称/类别/严重等级,回写本地列表并刷新统计(类别下拉/严重计数可能变)。
  const saveEdit = React.useCallback(
    async (f: Finding) => {
      if (!f.finding_id || !edit) return;
      setSaving(true);
      try {
        const updated = await api.updateFinding(f.finding_id, {
          name: edit.name.trim(),
          vulnclass: edit.vulnclass.trim(),
          severity: edit.severity,
          remark: edit.remark.trim(),
        });
        setFindings((cur) =>
          cur.map((x) =>
            isSameFinding(x, f)
              ? {
                  ...x,
                  name: updated.name,
                  vulnclass: updated.vulnclass,
                  severity: updated.severity,
                  remark: updated.remark,
                }
              : x,
          ),
        );
        toast.success("已保存");
        api
          .findingStats(statsQuery())
          .then(setStats)
          .catch(() => {
            // The edit remains valid even if the aggregate refresh fails.
          });
        refreshAfterMutation(f);
      } catch (e) {
        toast.error(`保存失败：${(e as Error).message}`);
      } finally {
        setSaving(false);
      }
    },
    [edit, refreshAfterMutation, setFindings],
  );

  // deleteFinding 删除一个漏洞(需二次确认):删成功后从列表移除、收起行、刷新统计。
  const deleteFinding = React.useCallback(
    async (f: Finding) => {
      if (!f.finding_id) return;
      try {
        await api.deleteFinding(f.finding_id);
        setFindings((cur) => cur.filter((x) => !isSameFinding(x, f)));
        setSelectedIds((current) => {
          const next = new Set(current);
          next.delete(f.finding_id as string);
          return next;
        });
        setTotal((t) => Math.max(0, t - 1));
        setFlat((cur) => ({ ...cur, total: Math.max(0, cur.total - 1) }));
        const rowKey = findingRowKey(f);
        setExpanded((cur) => (cur === rowKey ? null : cur));
        toast.success("已删除漏洞");
        api
          .findingStats(statsQuery())
          .then(setStats)
          .catch(() => {
            // The deletion remains valid even if the aggregate refresh fails.
          });
        refreshAfterMutation(f, true);
      } catch (e) {
        toast.error(`删除失败：${(e as Error).message}`);
      }
    },
    [refreshAfterMutation, setFindings],
  );

  const openDeepen = React.useCallback((f: Finding) => {
    setDeepenFinding(f);
    setDeepenDescription("");
  }, []);

  async function submitDeepen() {
    if (!deepenFinding?.finding_id || !deepenDescription.trim() || deepening) return;
    setDeepening(true);
    try {
      const result = await api.deepenFinding(deepenFinding.finding_id, deepenDescription.trim());
      toast.success(
        result.queued
          ? `深入意图 #${result.intent_id} 已进入任务队列`
          : `已创建高优先级 Worker 意图 #${result.intent_id}`,
      );
      refreshAfterMutation(deepenFinding);
      setDeepenFinding(null);
      setDeepenDescription("");
    } catch (error) {
      toast.error(`提交失败：${(error as Error).message}`);
    } finally {
      setDeepening(false);
    }
  }

  const statCards = [
    {
      label: "独立漏洞",
      hint: "同一漏洞多次上报合并后的数量（按去重口径）",
      value: stats.distinct?.total ?? stats.total,
      icon: BugIcon,
    },
    {
      label: "上报记录",
      hint: "原始上报条数；同一漏洞可能被多个任务/Agent 多次上报",
      value: stats.total,
      tone: "text-amber-500",
      icon: ClockIcon,
    },
    {
      label: "严重",
      hint: "独立漏洞按严重度分布",
      value: stats.distinct?.critical ?? stats.critical,
      tone: "text-rose-600",
      icon: ShieldAlertIcon,
    },
    {
      label: "高危",
      hint: "独立漏洞按严重度分布",
      value: stats.distinct?.high ?? stats.high,
      tone: "text-red-500",
      icon: TriangleAlertIcon,
    },
    {
      label: "中危",
      hint: "独立漏洞按严重度分布",
      value: stats.distinct?.medium ?? stats.medium,
      tone: "text-amber-500",
      icon: TriangleAlertIcon,
    },
    {
      label: "低危",
      hint: "独立漏洞按严重度分布",
      value: stats.distinct?.low ?? stats.low,
      tone: "text-slate-500",
      icon: InfoIcon,
    },
  ];

  // 导出弹窗里「当前筛选」的条数:两个视图的筛选一致,只是统计口径来源不同。
  // 平铺与资产视图共用 flat 列表状态,分组视图的口径来自组接口的 finding_total。
  const [caseTotal, setCaseTotal] = React.useState(0);
  const filteredTotal = view === "cases" ? caseTotal : view === "grouped" ? total : flat.total;
  // 空状态用的「是否有筛选条件」与「一键清除」：原来筛选后为空只留一句
  // 「没有匹配的发现。」，用户想恢复只能自己把每个筛选条件改回去。
  const hasAnyFilter =
    severity !== "all" ||
    status !== "all" ||
    vulnclass !== "all" ||
    task !== "all" ||
    query.trim() !== "" ||
    Boolean(dateRange.from) ||
    Boolean(dateRange.to) ||
    Boolean(assetScope);
  const clearAllFilters = React.useCallback(() => {
    setSeverity("all");
    setStatus("all");
    setVulnclass("all");
    setTask("all");
    setSearch("");
    setQuery("");
    setDateRange({});
    setAssetScope(null);
  }, []);
  const assetPath = React.useMemo(
    () => (view === "asset" ? assetPathOf(assetTree.nodes, assetScope) : []),
    [assetScope, assetTree.nodes, view],
  );

  const rowProps = {
    selectedIds,
    onToggleSelected: toggleSelected,
    onToggleSelectedPage: toggleSelectedPage,
    expandedKey: expanded,
    onToggleRow: toggleRow,
    reports,
    edit,
    onEditChange: setEdit,
    saving,
    onSave: saveEdit,
    onStatusChange: updateStatus,
    onRetest: setRetestFinding,
    activeRetests,
    onDeepen: openDeepen,
    onDelete: deleteFinding,
    onSelectAllMatching: selectAllMatching,
    selectingAllMatching,
    onClearSelection: clearSelection,
    totalHint: filteredTotal,
    hasFilters: hasAnyFilter,
    onClearFilters: clearAllFilters,
  };

  // 平铺视图与资产视图右侧是同一张表 + 同一份分页,只是筛选条件不同。
  const flatListCard = (
    <Card className="relative gap-0 py-0">
      {/* 切筛选条件时的后台刷新指示：内容保持可见（不闪成骨架屏），
          顶部一条进度线 + 轻微降透明度告诉用户「在更新」。 */}
      <RefreshingBar active={flat.loading && flat.loaded} />
      <CardContent className="px-0">
        {/* 只有"从没拿到过数据"才用骨架屏。
            这里不能写成 `!flat.loaded || flat.loading`：loadFlat 在**每一轮后台轮询**
            都会置 loading=true，那样表格每 5 秒被骨架屏替换一次，页面高度塌缩
            （实测 1436px → 864px），浏览器随即把滚动条钳回顶部 ——
            表现就是"下滑一点就被刷新弹回去"。
            后台刷新的提示交给上面的 RefreshingBar（细进度线，不改变布局）。 */}
        {!flat.loaded ? (
          /* 表格骨架而不是转圈：骨架的形状贴近真实表格，加载完不会"跳一下"；
             转圈则整块内容区是空的，甲方演示时是最掉价的一秒。 */
          <div className="px-4 py-3">
            <PageSkeleton shape="table" rows={8} />
          </div>
        ) : (
          <>
            <FindingsTable
              items={flat.items}
              caseRows={flat.caseRows}
              presentation={view === "asset" ? "asset" : "records"}
              selectAllLabel="选择当前页全部"
              {...rowProps}
            />
            <TablePagination
              page={flatPage}
              pageSize={flatPageSize}
              total={flat.total}
              onPageChange={setFlatPage}
              onPageSizeChange={(nextSize) => {
                setFlatPageSize(nextSize);
                setFlatPage(1);
              }}
              pageSizeOptions={[10, 20, 50, 100]}
            />
          </>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageHeader
        title="发现"
        description="跨任务漏洞汇总"
        actions={
          <Tabs value={view} onValueChange={(v) => setView(v as FindingView)}>
            <TabsList>
              <TabsTrigger value="cases">按漏洞</TabsTrigger>
              <TabsTrigger value="flat">原始上报</TabsTrigger>
              <TabsTrigger value="grouped">按任务分组</TabsTrigger>
              <TabsTrigger value="asset">按资产</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {statCards.map((stat) => {
            const StatIcon = stat.icon;
            return (
              <Card key={stat.label} className="gap-1 py-4" title={stat.hint}>
                <CardHeader className="px-4">
                  <CardDescription>{stat.label}</CardDescription>
                  <CardTitle className={cn("flex items-center gap-2 text-2xl tabular-nums", stat.tone)}>
                    <StatIcon className="size-5" aria-hidden="true" />
                    {stat.value}
                  </CardTitle>
                </CardHeader>
              </Card>
            );
          })}
        </div>

        {/* 业务可视化：类型分布 + 发现趋势。
            上面 6 格 KPI 只回答了「有多少」，这两块回答「都是什么类型」
            和「什么时候在产出」—— 后者是判断任务节奏的关键（比如最近 5 天
            没有新发现，说明探索停滞，而不是「已经挖完了」）。 */}
        <FindingsViz
          stats={stats}
          selected={vulnclass !== "all" ? vulnClassLabel(vulnclass) : undefined}
          // 下钻：点类型图例 → 列表按该类型过滤。标签反查词表得到后端使用的 vulnclass 值；
          // 「其他」是后八类的聚合，没有单一对应值，忽略。
          // 再点同一个类型 = 取消筛选（toggle），并在「全部」按钮里也提供显式回路。
          onSelectClass={(label) => {
            const key = Object.entries(VULN_CLASS_LABELS).find(([, v]) => v === label)?.[0];
            if (!key) return;
            if (key === vulnclass) {
              clearClassFilter();
              return;
            }
            preDrillView.current = view;
            setVulnclass(key);
            setView("flat");
          }}
          onClearClass={clearClassFilter}
        />

        {/* 工具栏分两段：左侧筛选器自己横向滚动，右侧操作区（导出/整理/全选）
            固定在视口内。
            之前整条工具栏是一个 flex-nowrap + overflow-x-auto 的容器，筛选器
            一多就把右侧按钮组推出可视区 —— 而滚动条被 scrollbar-none 藏了，
            用户根本看不到「导出」按钮在哪，以为这个功能不存在。 */}
        <div className="flex min-w-0 items-center gap-2">
          <div className="scrollbar-none flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto pb-1">
            <InputGroup className="w-72 shrink-0">
              <InputGroupInput
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="检索漏洞内容"
                aria-label="检索漏洞内容"
              />
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
            </InputGroup>

            <ToggleGroup
              type="single"
              value={severity}
              onValueChange={(value) => value && setSeverity(value as "all" | Severity)}
              variant="outline"
              size="sm"
              spacing={0}
            >
              {SEVERITY_FILTER_OPTIONS.map(([val, label]) => (
                <ToggleGroupItem key={val} value={val} aria-label={`按${label}等级筛选`}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            <Select value={status} onValueChange={(v) => setStatus(v as "all" | FindingStatus)}>
              <SelectTrigger size="sm" className="w-32 shrink-0">
                <SelectValue placeholder="状态" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                {FINDING_STATUSES.map((st) => (
                  <SelectItem key={st} value={st}>
                    {statusMeta("finding", st).label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={vulnclass} onValueChange={setVulnclass}>
              <SelectTrigger size="sm" className="w-40 shrink-0">
                <SelectValue placeholder="漏洞类型" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类型</SelectItem>
                {/* 显示中文标签而不是 sqli/info_leak 这类枚举值；
                    筛选仍按枚举值传后端。 */}
                {stats.vulnclasses.map((vc) => (
                  <SelectItem key={vc} value={vc}>
                    {vulnClassLabel(vc)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={task} onValueChange={setTask}>
              <SelectTrigger size="sm" className="w-48 shrink-0">
                <SelectValue placeholder="任务" />
              </SelectTrigger>
              <SelectContent position="popper" align="start" className="w-[20rem]">
                <SelectItem value="all">全部任务</SelectItem>
                <SelectItem value={UNASSIGNED_TASK}>未关联 / 任务已删除</SelectItem>
                {(stats.tasks ?? []).map((t) => {
                  const id = String(t.id);
                  const label = t.name || t.description || `任务 #${id}（已删除）`;
                  return (
                    <SelectItem key={id} value={id}>
                      <span className="flex w-full items-center gap-2">
                        <span className="max-w-[14rem] truncate" title={label}>
                          {label}
                        </span>
                        <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums">
                          <BugIcon className="size-3.5" aria-hidden="true" />
                          {t.count}
                        </span>
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>

            <FindingDateFilter value={dateRange} onChange={setDateRange} />

            <Select value={sort} onValueChange={(v) => setSort(v as "severity" | "time")}>
              <SelectTrigger size="sm" className="w-36 shrink-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="severity">按严重度</SelectItem>
                <SelectItem value="time">按时间</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-3">
            {selectedIds.size > 0 && (
              <span className="text-xs text-muted-foreground tabular-nums">已选 {selectedIds.size} 条</span>
            )}
            {/* 「按漏洞」视图是卡片列表、没有表头勾选框，全选入口只能放在工具栏；
                平铺/分组/资产视图的表头也有同一个菜单，两处调同一份回调。 */}
            <SelectAllToolbarButton
              onSelectAllMatching={selectAllMatching}
              onClearSelection={clearSelection}
              selectedCount={selectedIds.size}
              selectingAllMatching={selectingAllMatching}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={reviewing || selectedIds.size === 0}
              onClick={async () => {
                setReviewing(true);
                try {
                  await api.reviewFindingCases([...selectedIds]);
                  toast.success("已提交整理，按任务分别执行");
                } catch (e) {
                  toast.error((e as Error).message);
                } finally {
                  setReviewing(false);
                }
              }}
            >
              {reviewing ? <Spinner /> : null}整理所选（{selectedIds.size}）
            </Button>
            <Button size="sm" variant="outline" onClick={openExport}>
              <DownloadIcon /> 导出
            </Button>
          </div>
        </div>

        {view === "flat" && flatListCard}

        {view === "asset" && (
          <div className="grid min-h-0 items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[24rem_minmax(0,1fr)]">
            <Card className="relative gap-0 py-3 lg:sticky lg:top-4">
              <RefreshingBar active={assetTree.loading && assetTree.loaded} />
              <CardContent className="flex flex-col px-3">
                {assetTree.loading && !assetTree.loaded ? (
                  <div className="flex min-h-36 items-center justify-center">
                    <Spinner />
                  </div>
                ) : (
                  <AssetTree
                    nodes={assetTree.nodes}
                    selected={assetScope}
                    onSelect={setAssetScope}
                    loading={assetTree.loading}
                    truncated={assetTree.truncated}
                    droppedKinds={assetTree.droppedKinds}
                    findingTotal={assetTree.findingTotal}
                    onRefresh={() => void loadAssetTree()}
                  />
                )}
              </CardContent>
            </Card>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm text-muted-foreground">
                <button
                  type="button"
                  className={cn("hover:text-foreground", assetScope === null && "font-medium text-foreground")}
                  onClick={() => setAssetScope(null)}
                >
                  全部资产
                </button>
                {assetPath.map((node) => (
                  <React.Fragment key={node.key}>
                    <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
                    <button
                      type="button"
                      className={cn(
                        "max-w-[16rem] truncate hover:text-foreground",
                        node.key === assetScope && "font-medium text-foreground",
                      )}
                      title={node.label}
                      onClick={() => setAssetScope(node.key)}
                    >
                      {node.display}
                    </button>
                  </React.Fragment>
                ))}
                <span className="ml-auto shrink-0 text-xs tabular-nums">共 {flat.total} 条</span>
              </div>
              {flatListCard}
            </div>
          </div>
        )}

        {view === "cases" && (
          <FindingCaseList
            onTotal={setCaseTotal}
            query={{ severity, status, vulnclass, task, query, sort, ...dateRange }}
            selectedIds={selectedIds}
            onSelect={toggleSelected}
            hasFilters={hasAnyFilter}
            onClearFilters={clearAllFilters}
          />
        )}
        {view === "grouped" && (
          <div className="flex flex-col gap-3">
            {groups.map((group) => {
              const key = findingGroupKey(group);
              const groupOpen = expandedGroups.has(key);
              const state = groupFindings[key] ?? {
                caseRows: [],
                items: [],
                total: group.count,
                page: 1,
                pageSize: 10,
                loaded: false,
                loading: false,
              };
              return (
                <Card key={key} className="relative gap-0 py-0">
                  <RefreshingBar active={state.loading && state.loaded} />
                  <CardHeader className="px-4 py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-3">
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        aria-expanded={groupOpen}
                        onClick={() => toggleGroup(key)}
                      >
                        <ChevronRightIcon
                          className={cn(
                            "size-4 shrink-0 text-muted-foreground transition-transform",
                            groupOpen && "rotate-90",
                          )}
                        />
                        <div className="flex min-w-0 flex-col gap-1">
                          <CardTitle className="truncate text-sm">
                            {group.task_id === null
                              ? "未关联 / 任务已删除"
                              : group.task_name
                                ? `${group.task_name}（任务 #${group.task_id}）`
                                : `任务 #${group.task_id}`}
                          </CardTitle>
                          <CardDescription className="truncate" title={group.task_description}>
                            {group.task_description || "来源任务不可用"}
                          </CardDescription>
                        </div>
                      </button>
                      <div className="flex flex-wrap items-center gap-2">
                        {group.task_status && <StatusBadge domain="task" value={group.task_status} dot />}
                        {SEVERITIES.map((level) => {
                          const count = group[level];
                          if (count === 0) return null;
                          return (
                            <span key={level} className="inline-flex items-center gap-1">
                              <StatusBadge domain="severity" value={level} dot />
                              <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
                            </span>
                          );
                        })}
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {fmtTime(group.last_found_at)}
                        </span>
                        {group.task_id !== null && (
                          <Button size="icon-sm" variant="ghost" asChild>
                            <Link
                              href={`/function/tasks/detail?id=${group.task_id}`}
                              aria-label={`查看任务 #${group.task_id}`}
                            >
                              <ArrowUpRightIcon />
                            </Link>
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardHeader>
                  {groupOpen && (
                    <CardContent className="px-0">
                      {state.loading && !state.loaded ? (
                        <div className="flex min-h-36 items-center justify-center">
                          <Spinner />
                        </div>
                      ) : (
                        <>
                          <FindingsTable
                            items={state.items}
                            caseRows={state.caseRows}
                            presentation="task"
                            selectAllLabel="选择本组当前页全部"
                            {...rowProps}
                          />
                          <TablePagination
                            page={state.page}
                            pageSize={state.pageSize}
                            total={state.total}
                            onPageChange={(nextPage) => void loadGroup(key, nextPage, state.pageSize)}
                            onPageSizeChange={(nextSize) => void loadGroup(key, 1, nextSize)}
                          />
                        </>
                      )}
                    </CardContent>
                  )}
                </Card>
              );
            })}
            {groups.length === 0 && (
              <Card>
                <CardContent className="p-0">
                  <FilteredEmptyState
                    title="没有匹配的任务分组"
                    description="当前筛选条件下没有任务分组，可以清除筛选条件后重新浏览。"
                    total={groupTotal}
                    hasFilters={hasAnyFilter}
                    onClearFilters={clearAllFilters}
                  />
                </CardContent>
              </Card>
            )}
            <TablePagination
              page={page}
              pageSize={pageSize}
              total={groupTotal}
              onPageChange={setPage}
              onPageSizeChange={(nextPageSize) => {
                setPageSize(nextPageSize);
                setPage(1);
              }}
              pageSizeOptions={[5, 10, 20]}
            />
          </div>
        )}
      </div>

      {retestFinding?.finding_id ? (
        <FindingRetestDialog
          key={retestFinding.finding_id}
          findingId={retestFinding.finding_id}
          findingName={
            retestFinding.name || retestFinding.summary || vulnClassLabel(retestFinding.vulnclass ?? "")
          }
          onStarted={(retest) => {
            const findingId = retestFinding.finding_id;
            if (!findingId || retest.conversation_id == null || !["pending", "running"].includes(retest.status)) return;
            retestRefreshVersion.current++;
            const active: ActiveFindingRetest = {
              id: retest.id,
              finding_id: findingId,
              conversation_id: retest.conversation_id,
              status: retest.status === "pending" ? "pending" : "running",
            };
            setActiveRetests((current) => ({ ...current, [findingId]: active }));
          }}
          onClose={() => setRetestFinding(null)}
        />
      ) : null}

      <Dialog
        open={deepenFinding !== null}
        onOpenChange={(open) => {
          if (open || deepening) return;
          setDeepenFinding(null);
          setDeepenDescription("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>深入利用漏洞</DialogTitle>
            <DialogDescription className="break-words">
              将在原任务 #{deepenFinding?.task_id} 中创建优先级 10 的 Worker 意图，基于当前漏洞开展二次验证：
              {deepenFinding?.name || deepenFinding?.summary || vulnClassLabel(deepenFinding?.vulnclass ?? "")}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="finding-deepen-description">利用描述</FieldLabel>
              <Textarea
                id="finding-deepen-description"
                value={deepenDescription}
                onChange={(event) => setDeepenDescription(event.target.value)}
                maxLength={4000}
                placeholder="描述需要验证的利用路径、边界条件、目标或期望证据"
                disabled={deepening}
              />
              <FieldDescription className="flex justify-between gap-3">
                <span>新意图会继承该漏洞的资产锚点。</span>
                <span className="shrink-0 tabular-nums">{deepenDescription.length} / 4000</span>
              </FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeepenFinding(null);
                setDeepenDescription("");
              }}
              disabled={deepening}
            >
              取消
            </Button>
            <Button onClick={submitDeepen} disabled={deepening || !deepenDescription.trim()}>
              {deepening && <Spinner data-icon="inline-start" />}
              创建深入意图
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>导出发现</DialogTitle>
            <DialogDescription>选择导出范围与格式,生成后浏览器会自动下载。</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-5 py-1">
            <div className="flex flex-col gap-2">
              <span className="text-xs text-muted-foreground">导出范围</span>
              <RadioGroup value={exportScope} onValueChange={(v) => setExportScope(v as typeof exportScope)}>
                <label htmlFor="export-scope-filtered" className="flex items-center gap-2 text-sm">
                  <RadioGroupItem id="export-scope-filtered" value="filtered" /> 导出当前筛选结果（共 {filteredTotal}{" "}
                  条）
                </label>
                <label htmlFor="export-scope-all" className="flex items-center gap-2 text-sm">
                  <RadioGroupItem id="export-scope-all" value="all" /> 导出全部
                </label>
                <label
                  htmlFor="export-scope-selected"
                  className={cn("flex items-center gap-2 text-sm", selectedIds.size === 0 && "text-muted-foreground")}
                >
                  <RadioGroupItem id="export-scope-selected" value="selected" disabled={selectedIds.size === 0} />
                  导出勾选的 {selectedIds.size} 条
                </label>
              </RadioGroup>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-xs text-muted-foreground">导出格式</span>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="include-original-reports"
                  checked={includeOriginals}
                  onCheckedChange={(v) => setIncludeOriginals(v === true)}
                />
                <label htmlFor="include-original-reports" className="text-sm">
                  包含原始子报告（默认每个文件夹一份统一报告）
                </label>
              </div>
              <RadioGroup value={exportFormat} onValueChange={(v) => setExportFormat(v as typeof exportFormat)}>
                <label htmlFor="export-format-md-single" className="flex items-center gap-2 text-sm">
                  <RadioGroupItem id="export-format-md-single" value="md-single" /> Markdown 汇总报告（单个 .md 文件）
                </label>
                <label htmlFor="export-format-md-zip" className="flex items-center gap-2 text-sm">
                  <RadioGroupItem id="export-format-md-zip" value="md-zip" /> Markdown 分文件（一漏洞一 .md,打包 .zip）
                </label>
                <label htmlFor="export-format-csv" className="flex items-center gap-2 text-sm">
                  <RadioGroupItem id="export-format-csv" value="csv" /> CSV 表格（.csv）
                </label>
                <label htmlFor="export-format-json" className="flex items-center gap-2 text-sm">
                  <RadioGroupItem id="export-format-json" value="json" /> JSON（.json）
                </label>
              </RadioGroup>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setExportOpen(false)} disabled={exporting}>
              取消
            </Button>
            <Button onClick={doExport} disabled={exporting || (exportScope === "selected" && selectedIds.size === 0)}>
              <DownloadIcon /> {exporting ? "导出中…" : "导出"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
