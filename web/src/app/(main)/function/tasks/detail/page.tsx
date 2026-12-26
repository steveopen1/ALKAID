/**
 * page.tsx：任务详情页，展示任务信息、启停/归档操作与 LLM 配置，并按 tab 挂载各功能面板。
 * 主要函数/类型：
 *   - TaskDetailPage（默认导出）：Suspense 边界包裹的页面入口。
 *   - TaskDetailInner：加载任务与统计、渲染头部操作区和 tab 切换。
 *   - TaskLLMControl：弹层内编辑任务的 LLM 配置链。
 */
"use client";

import * as React from "react";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import {
  AlarmClockIcon,
  ArchiveIcon,
  ArrowLeftIcon,
  BrainIcon,
  CheckIcon,
  CircleAlertIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
} from "lucide-react";
import { toast } from "sonner";

import { IntelligencePanel } from "@/components/intelligence-panel";
import { StatusBadge } from "@/components/status-badge";
import { TaskLLMProfileChain } from "@/components/task-llm-profile-chain";
import { TrafficHistory } from "@/components/traffic-history";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { HttpError } from "@/lib/api/http";
import { defaultTabFor } from "@/lib/task-detail-tab";
import { MAX_TASK_WORKER_COUNT, parseWorkerCountInput } from "@/lib/types";
import type { ExecutionNode, LLMProfile, Task, TaskTimer } from "@/lib/types";
import { cn, fmtDuration } from "@/lib/utils";

import { AssetsTab } from "./_tabs/assets-tab";
import { BroadcastTab } from "./_tabs/broadcast-tab";
import { CoverageGraphTab } from "./_tabs/coverage-graph-tab";
import { FindingsTab } from "./_tabs/findings-tab";
import { InterceptTab } from "./_tabs/intercept-tab";
import { EfficiencyTab } from "./_tabs/efficiency-tab";
import { FilesTab } from "./_tabs/files-tab";
import { OverviewTab } from "./_tabs/overview-tab";
import { PolicyViewTab } from "./_tabs/policy-view-tab";
import { SessionsTab } from "./_tabs/sessions-tab";
import { TaskConfigTab } from "./_tabs/task-config-tab";
import { formatRemaining } from "./_tabs/task-timer-panel";
import { TopologyTab } from "./_tabs/topology-tab";
import { WorkbenchTab } from "./_tabs/workbench-tab";

// 任务详情标签按「看到的信息是什么」分三组，而不是平铺 13 个：
//   过程 —— 任务是"怎么跑的"（时间流/链路/对话）
//   产出 —— "跑出了什么、交付什么"（资产、漏洞、覆盖、审批、报告）
//   配置 —— "怎么调"（任务级配置）
// 平铺时一行放不下且顺序读不出逻辑；分组后横向溢出消失，也给了用户心理地图。
/**
 * pauseReasonLabel 把后端的暂停原因键名翻成人话。
 * 之前直接把 paused_by_user 这种键名甩给用户看，既不像中文也不解释发生了什么。
 */
function pauseReasonLabel(reason: string): string {
  switch (reason) {
    case "paused_by_proxy":
      return "全局代理异常，等待恢复";
    case "paused_by_user":
      return "你手动暂停了任务";
    case "paused_by_budget":
      return "执行预算耗尽";
    case "paused_by_llm":
      return "模型不可用，配置链已耗尽";
    default:
      return reason;
  }
}

interface TaskTab {
  value: string;
  label: string;
}

// 三段式：过程（怎么跑的）→ 产出（跑出了什么、交付什么）→ 配置（怎么调）。
// 「任务配置」原本混在「过程」里，属于动作而非过程信息，单独成组后
// 用户找设置时不用先读一遍运行时的 tab。
const TAB_GROUPS: { label: string; tabs: TaskTab[] }[] = [
  {
    label: "过程",
    tabs: [
      { value: "overview", label: "总览" },
      { value: "workbench", label: "工作台" },
      { value: "sessions", label: "会话" },
      { value: "broadcast", label: "播报板" },
      { value: "policyview", label: "策略视图" },
      { value: "efficiency", label: "效率" },
    ],
  },
  {
    label: "产出",
    tabs: [
      { value: "findings", label: "漏洞" },
      { value: "intelligence", label: "情报" },
      { value: "traffic", label: "流量" },
      { value: "assets", label: "资产" },
      { value: "files", label: "文件" },
      { value: "coverage", label: "覆盖图" },
      { value: "intercept", label: "拦截审批" },
    ],
  },
  {
    label: "配置",
    tabs: [{ value: "config", label: "任务配置" }],
  },
];

const TABS: TaskTab[] = TAB_GROUPS.flatMap((g) => g.tabs);

const TAB_VALUES = new Set<string>(TABS.map((t) => t.value));

function taskProfileIDs(task: Task): string[] {
  if (task.llm_profile_ids && task.llm_profile_ids.length > 0) {
    return task.llm_profile_ids.map(String);
  }
  return task.llm_profile_id ? [String(task.llm_profile_id)] : [];
}

function TaskLLMControl({ task, profiles, onUpdated }: { task: Task; profiles: LLMProfile[]; onUpdated: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [profileIDs, setProfileIDs] = React.useState<string[]>(() => taskProfileIDs(task));
  const [activeProfileID, setActiveProfileID] = React.useState(
    task.active_llm_profile_id ? String(task.active_llm_profile_id) : (taskProfileIDs(task)[0] ?? ""),
  );
  const [saving, setSaving] = React.useState(false);
  const popoverContentRef = React.useRef<HTMLDivElement>(null);

  const chain = taskProfileIDs(task);
  const exhausted = task.llm_failover_state === "chain_exhausted";
  // 任何状态都可以改链,终态也不例外:任务结束后主 Agent 对话仍走这条链,
  // 链上模型出问题时必须能换掉,否则已完成任务就没法继续交互。
  const terminal = ["done", "failed", "timeout"].includes(task.status);
  // A null active profile on an exhausted, non-empty chain is a persisted end
  // cursor. Keep the status display honest; choosing the first profile is only
  // the editor's reset draft and does not mean it is currently active.
  let activeID = chain[0] ?? "";
  if (exhausted) activeID = "";
  if (task.active_llm_profile_id) activeID = String(task.active_llm_profile_id);
  const activeProfile = profiles.find((profile) => profile.id === activeID);
  const currentLabel = exhausted
    ? "配置链已耗尽"
    : (activeProfile?.name ?? (activeID ? `配置 #${activeID}` : "跟随默认配置"));
  const activeIndex = chain.indexOf(activeID);
  const backupCount = activeIndex >= 0 ? Math.max(0, chain.length - activeIndex - 1) : 0;
  const currentTitle = [currentLabel, activeProfile?.model, backupCount > 0 ? `${backupCount} 个备用` : ""]
    .filter(Boolean)
    .join(" · ");
  let editorDescription = "调整顺序或当前配置后，将从下一次 LLM 调用开始生效。";
  if (terminal) editorDescription = "任务已结束，改动只影响后续的主 Agent 对话。";
  let saveLabel = "保存";
  if (exhausted) saveLabel = "保存并重置";
  if (saving) saveLabel = "保存中";

  const syncDraft = React.useCallback(() => {
    const next = taskProfileIDs(task);
    setProfileIDs(next);
    setActiveProfileID(task.active_llm_profile_id ? String(task.active_llm_profile_id) : (next[0] ?? ""));
  }, [task]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) syncDraft();
  };

  const handleProfileIDsChange = (next: string[]) => {
    setProfileIDs(next);
    setActiveProfileID((current) => (next.includes(current) ? current : (next[0] ?? "")));
  };

  const save = async () => {
    setSaving(true);
    try {
      const result = await api.updateTaskLLMProfiles(
        task.id,
        profileIDs.map(Number),
        activeProfileID ? Number(activeProfileID) : undefined,
      );
      if (result.switch_event) {
        toast.info(result.switch_event.summary, { id: `task-${task.id}-llm-${result.switch_event.seq}` });
      } else {
        toast.success(
          result.reopened_intents > 0
            ? `LLM 配置已更新，并恢复 ${result.reopened_intents} 条额度阻塞意图`
            : "LLM 配置已更新",
        );
      }
      setOpen(false);
      onUpdated();
    } catch (error) {
      toast.error(`更新失败：${(error as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant={exhausted ? "destructive" : "outline"}
          aria-label="查看或切换任务 LLM 配置"
          title={currentTitle}
        >
          <BrainIcon data-icon="inline-start" />
          <span className="hidden max-w-36 truncate lg:inline">{currentLabel}</span>
          {backupCount > 0 && <span className="hidden text-muted-foreground xl:inline">+{backupCount}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent ref={popoverContentRef} align="start" className="w-[min(28rem,calc(100vw-2rem))] gap-4 p-4">
        <PopoverHeader>
          <PopoverTitle>任务 LLM 配置链</PopoverTitle>
          <PopoverDescription>{editorDescription}</PopoverDescription>
        </PopoverHeader>

        {exhausted && (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>配置链额度已耗尽</AlertTitle>
            <AlertDescription>
              {task.llm_failover_reason ?? "所有已选配置均被判定为额度不足。保存配置链可重置故障状态。"}
            </AlertDescription>
          </Alert>
        )}

        <TaskLLMProfileChain
          profiles={profiles}
          value={profileIDs}
          onValueChange={handleProfileIDsChange}
          activeProfileId={activeProfileID}
          onActiveProfileChange={setActiveProfileID}
          inputId="task-llm-profiles"
          disabled={saving}
          portalContainer={popoverContentRef}
        />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
            关闭
          </Button>
          <Button type="button" size="sm" onClick={save} disabled={saving}>
            {saving && <Spinner data-icon="inline-start" />}
            {saveLabel}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function TaskWorkerControl({ task, onUpdated }: { task: Task; onUpdated: (task: Task) => void }) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(String(task.worker_count ?? 0));
  const [nodeID, setNodeID] = React.useState(String(task.executor_node_id ?? 0));
  const [nodes, setNodes] = React.useState<ExecutionNode[]>([]);
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    void api.executionNodes().then((list) => { if (alive) setNodes(list); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const selectedNode = task.executor_node_id ? nodes.find((node) => node.id === task.executor_node_id) : null;
  const nodeLabel = task.executor_node_id ? selectedNode?.name || `节点 #${task.executor_node_id}` : "本地执行";
  const actual = task.worker_actual_count;
  const target = task.worker_target_count;
  const draining = actual !== undefined && target !== undefined && actual > target;

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const count = parseWorkerCountInput(draft);
    if (count === null) {
      toast.error(`Worker 运行数量必须是 0-${MAX_TASK_WORKER_COUNT} 的整数`);
      return;
    }
    setSaving(true);
    try {
      const updated = await api.updateTask(task.id, { worker_count: count, executor_node_id: Number(nodeID) || 0 });
      onUpdated(updated);
      setOpen(false);
      toast.success("执行设置已更新");
    } catch (error) {
      toast.error(`更新失败：${(error as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span className="tabular-nums" title="存活 worker 循环 / 目标槽位">
        Worker {actual ?? "—"}/{target ?? "—"}
      </span>
      <span className="hidden max-w-32 truncate sm:inline" title={`工具执行节点：${nodeLabel}`}>
        · {nodeLabel}
      </span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setDraft(String(task.worker_count ?? 0));
            setNodeID(String(task.executor_node_id ?? 0));
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" className="h-7 text-xs">
            执行设置
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(25rem,calc(100vw-2rem))] gap-4 p-4">
          <PopoverHeader>
            <PopoverTitle>执行设置</PopoverTitle>
            <PopoverDescription>Worker 并发与工具执行节点。远程节点只执行工具，规划、模型调用和漏洞记录仍在中心。</PopoverDescription>
          </PopoverHeader>
          <form onSubmit={save} className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="task-worker-count">Worker 数量（0=跟随全局，1–{MAX_TASK_WORKER_COUNT}）</Label>
              <Input
                id="task-worker-count"
                type="number"
                min={0}
                max={MAX_TASK_WORKER_COUNT}
                step={1}
                value={draft}
                disabled={saving}
                onChange={(event) => setDraft(event.target.value)}
              />
            </div>
            {draining && <p className="text-xs text-amber-600">有 Worker 正在等待当前意图收尾后退出。</p>}
            <div className="space-y-2">
              <Label htmlFor="task-executor-node">执行工具节点</Label>
              <Select value={nodeID} onValueChange={setNodeID}>
                <SelectTrigger id="task-executor-node" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">本地（中心执行）</SelectItem>
                  {nodes.filter((node) => !node.revoked).map((node) => (
                    <SelectItem key={node.id} value={String(node.id)}>
                      {node.name || `节点 #${node.id}`} · {node.online ? "在线" : "离线"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">
                下一轮工具调用生效。Bash、读文件、写文件、编辑文件、列目录等工具在该节点执行；已运行的工具调用不会迁移。
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)} disabled={saving}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving && <Spinner data-icon="inline-start" />}
                {saving ? "保存中…" : "保存"}
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function TaskDetailInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";
  const [task, setTask] = React.useState<Task | null>(null);
  const [paused, setPaused] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  // gone：当前 id 的任务确实不存在（404），不是瞬时网络失败。
  // 与「轮询失败保留上次渲染结果」区分开：任务被删后必须立刻清掉本地任务态、
  // 停止轮询，否则页面还停在旧数据上、tab 可点，一点 tab 就带着已删 id 重新请求，
  // 陷入 404 循环（实测删掉任务 54 后，页面上点任意 tab 都报"任务 54 已被删除"）。
  const [gone, setGone] = React.useState(false);
  // 任务级定时开关的当前设定。倒计时在摘要行展示，仅设了定时时出现。
  const [taskTimer, setTaskTimer] = React.useState<TaskTimer | null>(null);
  const [continuing, setContinuing] = React.useState(false);
  const requestedTab = searchParams.get("tab") ?? "";
  const normalizedRequestedTab =
    requestedTab === "http-history" ? "traffic" : requestedTab === "graph" ? "workbench" : requestedTab;
  // URL 明确指定（且合法）时以 URL 为准；否则先给会话，等任务数据回来再按状态改默认页。
  const [tab, setTab] = React.useState(TAB_VALUES.has(normalizedRequestedTab) ? normalizedRequestedTab : "sessions");
  // 用户是否已经自己点过 tab。点过之后无论数据怎么刷都不再自动跳转 ——
  // 自动跳转只在"用户还没表达意向"时才有意义，否则就是抢用户的鼠标。
  const tabPinnedRef = React.useRef(false);
  React.useEffect(() => {
    if (TAB_VALUES.has(normalizedRequestedTab)) setTab(normalizedRequestedTab);
  }, [normalizedRequestedTab]);
  React.useEffect(() => {
    // 换任务时重置"用户已选择"的标记，新任务重新按自己的状态决定默认页。
    tabPinnedRef.current = false;
  }, []);
  const [interceptPendingCount, setInterceptPendingCount] = React.useState(0);
  const [profiles, setProfiles] = React.useState<LLMProfile[]>([]);
  const [archiving, setArchiving] = React.useState(false);
  // 态势摘要需要「当前意图」与「覆盖度」两个额外信号。
  // 只取摘要字段（不拉全量节点），失败时静默降级 —— 摘要不该拖住页面。
  const [coveragePct, setCoveragePct] = React.useState<number | null>(null);
  const [nowSec, setNowSec] = React.useState(() => Math.floor(Date.now() / 1000));
  // 「已跑」的基准值取自服务端 run_seconds，本地只叠加「自上次拉取以来经过的秒数」。
  // 之前是 nowSec - run_segment_started_unix：把浏览器时钟和服务端时钟混着减，
  // 客户端时钟差几分钟，时长就整体偏几分钟（实测客户端快/慢 5 分钟，显示就差 5 分钟）。
  const runBaseFetchedAtSec = React.useRef(0);
  // 切标签时把内容区滚回顶部。
  // 之前只有 router.replace({scroll:false})，Next 不改滚动位置，
  // 于是从「会话」滚到 1200px 再切「流量」会落在半空、看不到表头。
  // 注意：只响应用户切 tab；同一 tab 内的轮询刷新不能碰滚动位置（否则又变成"被弹回去"）。
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    // 真正的滚动容器是外层 SidebarInset 的 <main>，不是这个内容 div。
    // 用 closest 找「可滚动」的祖先，取不到就退回 window，避免写死某层结构。
    let el: HTMLElement | null = contentRef.current?.parentElement ?? null;
    while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
      el = el.parentElement;
    }
    if (el && el.scrollHeight > el.clientHeight + 4) {
      el.scrollTo({ top: 0 });
    } else {
      window.scrollTo({ top: 0 });
    }
  }, []);

  React.useEffect(() => {
    api
      .llmProfiles()
      .then(setProfiles)
      .catch(() => setProfiles([]));
  }, []);

  React.useEffect(() => {
    if (!id || gone) return;
    let alive = true;
    let inFlight = false;
    const load = () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      api
        .interceptPendingSummary(id)
        .then((summary) => {
          if (alive) setInterceptPendingCount(summary.count);
        })
        .catch(() => {
          // 轮询尽力而为，下一轮自动重试。
        })
        .finally(() => {
          inFlight = false;
        });
    };
    load();
    const t = setInterval(load, 5000);
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [id, gone]);

  // 当前意图 + 覆盖度：8 秒一轮。页面隐藏时跳过，避免后台空转。
  React.useEffect(() => {
    if (!id || gone) return;
    let alive = true;
    const loadDigest = async () => {
      if (document.hidden) return;
      try {
        const coverage = await api.taskCoverage(id).catch(() => null);
        if (!alive) return;
        if (coverage?.enabled && typeof coverage.pct === "number") {
          // 后端 pct 是 0–1 的小数（overview-tab 里也是 *100 用的）。
          const rounded = Math.round(coverage.pct * 100);
          setCoveragePct((prev) => (prev === rounded ? prev : rounded));
        } else {
          setCoveragePct((prev) => (prev === null ? prev : null));
        }
        // 定时器与摘要同一节奏刷新：倒计时需要跟着走，但没必要单独开一条轮询。
        try {
          const t = await api.getTaskTimer(id);
          setTaskTimer(t.scheduled_at && t.action ? t : null);
        } catch {
          // 定时器读取失败不影响摘要。
        }
      } catch {
        // 摘要失败保留上一次结果。
      }
    };
    void loadDigest();
    const timer = setInterval(() => void loadDigest(), 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id, gone]);

  // 运行中任务的时长要"走字"，每秒刷新一次（只在真的在跑时才起定时器）。
  React.useEffect(() => {
    const running = task?.status === "running" && !task.paused && !task.queued;
    if (!running) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [task?.status, task?.paused, task?.queued]);

  const taskLoadInFlight = React.useRef<string | null>(null);
  const load = React.useCallback(() => {
    if (taskLoadInFlight.current === id) return;
    taskLoadInFlight.current = id;
    Promise.all([api.task(id), api.stats(id).catch(() => null)])
      .then(([task, s]) => {
        if (taskLoadInFlight.current !== id) return;
        const base = { ...task };
        const at = s?.active_task;
        if (at) {
          base.in_flight = at.in_flight;
          base.goals_total = at.goals_total;
          base.goals_met = at.goals_met;
          base.engine_mode = s?.engine_mode ?? at.engine_mode;
          base.paused = at.paused;
        }
        setTask(base);
        runBaseFetchedAtSec.current = Math.floor(Date.now() / 1000);
        setPaused(at?.paused ?? base.paused ?? false);
      })
      .catch((err) => {
        // 任务不存在（404）是确定性结果，不是瞬时抖动：清掉本地任务态并停止轮询，
        // 让页面回到「已删除/不存在」空态（早退渲染里有返回列表的按钮）。
        if (err instanceof HttpError && err.status === 404) {
          if (taskLoadInFlight.current !== id) return;
          setTask(null);
          setGone(true);
          setLoaded(true);
          return;
        }
        // Keep the last rendered task state during a transient poll failure.
      })
      .finally(() => {
        if (taskLoadInFlight.current === id) {
          taskLoadInFlight.current = null;
          setLoaded(true);
        }
      });
  }, [id]);
  React.useEffect(() => {
    // URL 切换后先移除旧任务，防止标题和操作按钮短时指向错误任务。
    setTask(null);
    setPaused(false);
    setLoaded(false);
    setGone(false);
  }, [id]);
  React.useEffect(() => {
    // gone 后不再轮询：任务已确定不存在，继续每 5s 打 404 只是噪声。
    if (gone) return;
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load, gone]);

  // 任务数据到位后，若用户没指定过要看哪一页，就按任务状态替他选一个更合适的默认页。
  // 只跑一次（写在 tabPinnedRef 之外用一个独立 ref 控制），不能在每 5s 轮询后反复纠正：
  // 那样用户手动切到「会话」看日志，下一轮数据回来就被拽走，非常难用。
  const autoTabAppliedRef = React.useRef<string>("");
  React.useEffect(() => {
    if (!task) return;
    if (tabPinnedRef.current) return; // 用户已自己选过
    if (TAB_VALUES.has(normalizedRequestedTab)) return; // URL 已明确指定
    if (autoTabAppliedRef.current === task.id) return; // 本任务已经应用过
    autoTabAppliedRef.current = task.id;

    let alive = true;
    // 只为判断"查没查出东西"，取 1 条足矣，不要为此拉全量列表。
    api
      .findingsPage({ page: 1, pageSize: 1, task: task.id })
      .then((page) => {
        if (!alive || tabPinnedRef.current) return;
        const preferred = defaultTabFor(task, page.total);
        if (preferred !== "sessions") setTab(preferred);
      })
      .catch(() => {
        // 查不到发现数就按状态推断，不因此卡住页面。
        if (!alive || tabPinnedRef.current) return;
        const preferred = defaultTabFor(task, 0);
        if (preferred !== "sessions") setTab(preferred);
      });
    return () => {
      alive = false;
    };
  }, [task, normalizedRequestedTab]);

  async function togglePause() {
    if (task && ["done", "failed", "timeout"].includes(task.status)) return;
    const next = !paused;
    try {
      await api.controlTask(id, next ? "pause" : "resume");
      setPaused(next);
      toast.success(next ? "已暂停探索" : "已恢复探索");
    } catch (e) {
      toast.error(`操作失败：${(e as Error).message}`);
    }
  }

  // 继续扫描：把已完成/失败/超时的任务重新 admit 回运行态。
  //
  // 与「恢复」的区别是后端动作不同（continue vs resume）：resume 要求任务处于
  // 已暂停态，continue 才接受终态任务。这里走同一条 admitTask 通道，
  // 因此并发上限与 FIFO 排队照常生效（超限会变成 queued）。
  async function continueScan() {
    if (!task || continuing) return;
    setContinuing(true);
    try {
      const r = await api.controlTask(id, "continue");
      toast.success(r.queued ? "已加入运行队列" : "已继续扫描");
      // 状态由轮询刷新，不本地硬改 status：admit 可能因并发上限变成 queued。
      setPaused(false);
    } catch (e) {
      toast.error(`操作失败：${(e as Error).message}`);
    } finally {
      setContinuing(false);
    }
  }

  async function archiveTask() {
    if (!task || archiving) return;
    setArchiving(true);
    try {
      await api.archiveTask(task.id);
      toast.success("任务已加入归档队列");
      router.push("/function/tasks");
    } catch (error) {
      toast.error(`归档失败：${(error as Error).message}`);
      setArchiving(false);
    }
  }

  if (!task) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="text-muted-foreground">{loaded ? `任务 ${id} 已被删除、归档或不存在` : "加载中…"}</p>
        {loaded && (
          <Button asChild variant="outline">
            <Link href="/function/tasks">
              <ArrowLeftIcon /> 返回任务列表
            </Link>
          </Button>
        )}
      </div>
    );
  }

  const completed = task.status === "done";
  const terminal = ["done", "failed", "timeout"].includes(task.status);
  // 手动暂停是用户自己的操作，原因不言自明：不重复展示；右侧「已暂停」徽标与「恢复」按钮已经说明状态。
  // 代理异常/预算耗尽这类需要用户介入的，才保留独立一行（带重连进度、错误、测试按钮）。
  const simplePause = task.paused && task.pause_reason === "paused_by_user";
  const archiveLifecycleEligible = terminal || paused || task.status === "paused";
  const canArchive = archiveLifecycleEligible && !task.archive_blocked_by_task_id;
  let archiveDisabledReason = task.queued ? "排队中的任务必须先暂停" : "运行中的任务必须先暂停";
  if (archiveLifecycleEligible && task.archive_blocked_by_task_id) {
    archiveDisabledReason = `任务被未归档任务 #${task.archive_blocked_by_task_id} 直接继承，请先归档依赖任务`;
  }
  const engineMode = paused ? "paused" : (task.engine_mode ?? "idle");
  // 意图是否真的在跑（决定给不给呼吸/走马灯动效）
  const intentRunning = String(engineMode) === "exploring" || task.status === "running";
  // 与任务列表 taskDuration 同口径：服务端算好的 run_seconds 做基准，
  // 运行中再叠加本地单调增量（两个时间点都取自同一只本机时钟，跨机器时钟差不影响差值）。
  const runSeconds = (() => {
    const base = Math.max(0, Math.floor(task.run_seconds ?? task.active_run_seconds ?? 0));
    const live = task.status === "running" && !task.paused && !task.queued;
    const fetchedAt = runBaseFetchedAtSec.current;
    if (!live || fetchedAt <= 0) return base;
    return base + Math.max(0, nowSec - fetchedAt);
  })();
  let controlVariant: "default" | "secondary" | "outline" = "outline";
  let controlIcon = <PauseIcon data-icon="inline-start" />;
  let controlLabel = "暂停";
  if (terminal) {
    controlVariant = "secondary";
    controlIcon = <CheckIcon data-icon="inline-start" />;
    controlLabel = completed ? "已完成" : "已结束";
  } else if (paused) {
    controlVariant = "default";
    controlIcon = <PlayIcon data-icon="inline-start" />;
    controlLabel = "恢复";
  }
  // 内网拓扑编辑并入「资产覆盖图」tab（tab 内切换覆盖/拓扑视图），
  // 且只对「内网渗透」类目任务开放：后端 topology 接口对其他类目直接返回 404。
  const topologyEnabled = task?.category_nkey === "内网渗透";
  const archiveTrigger = (
    <Button
      size="icon-sm"
      variant="ghost"
      disabled={!canArchive || archiving}
      aria-label={canArchive ? "归档任务" : archiveDisabledReason}
    >
      {archiving ? <Spinner /> : <ArchiveIcon />}
    </Button>
  );

  function selectTab(value: string) {
    // 用户亲手选了哪一页，就锁住，后续数据刷新不再自动跳转。
    tabPinnedRef.current = true;
    setTab(value);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", value);
    params.delete("session");
    router.replace(`/function/tasks/detail?${params.toString()}`, { scroll: false });
  }

  return (
    <Tabs value={tab} onValueChange={selectTab} className="flex min-h-0 flex-1 flex-col gap-0">
      {/* Top fixed area */}
      <header className="sticky top-0 z-10 flex flex-col gap-2 border-b bg-background/95 px-4 py-2.5 backdrop-blur lg:px-6">
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="icon" className="size-7">
            <Link href="/function/tasks" aria-label="返回任务列表" title="返回任务列表">
              <ArrowLeftIcon />
            </Link>
          </Button>
          {/* 标题 + 目标摘要同一行；手动暂停不再额外显示原因，
              任务头的「已暂停」与「恢复」按钮已经说明了状态。
              只有需要诊断的暂停（代理异常、重连、错误详情）才保留独立一行。 */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {/* min-w-[5rem]：保证标题至少留 5rem，不会被旁边的摘要挤成「内.」。
                摘要才是该让位的那个 —— 标题是这一行唯一的识别信息。 */}
            <h1 className="min-w-[5rem] truncate font-semibold text-sm" title={task.name || task.description}>
              {task.name || task.description}
            </h1>
            {/* 态势摘要并进标题行：已跑 / 目标 / 覆盖 / 定时。
                原来这些信息占一整条带边框的横条，右侧还要塞当前意图；
                标题右侧本来就是空的，并进来后少一行、也去掉重复的状态徽标。 */}
            <span className="hidden min-w-0 items-center gap-2 text-[11px] text-muted-foreground xl:flex">
              {task.goal && (
                <span className="flex min-w-0 shrink items-center gap-1">
                  <span className="shrink-0">目标</span>
                  <span className="max-w-[26ch] truncate text-foreground" title={task.goal}>
                    {task.goal}
                  </span>
                </span>
              )}
              {/* 备注与目标同性质（人写的一句上下文），并进这一行而不是在下面单占一行：
                  原来它整行只放一句备注，标题行右侧却空着，一屏白白多消耗一行高度。 */}
              {task.remark && (
                <>
                  <span className="shrink-0 text-border">|</span>
                  <span className="flex min-w-0 shrink items-center gap-1">
                    <span className="shrink-0">备注</span>
                    <span className="max-w-[24ch] truncate text-foreground" title={task.remark}>
                      {task.remark}
                    </span>
                  </span>
                </>
              )}
              {runSeconds > 0 && (
                <span className="shrink-0">
                  已跑 <span className="font-medium text-foreground tabular-nums">{fmtDuration(runSeconds)}</span>
                </span>
              )}
              {(task.goals_total ?? 0) > 0 && (
                <>
                  <span className="shrink-0 text-border">|</span>
                  <span className="shrink-0">
                    进度{" "}
                    <span className="text-foreground tabular-nums">
                      {task.goals_met ?? 0}/{task.goals_total}
                    </span>
                  </span>
                </>
              )}
              {coveragePct !== null && (
                <>
                  <span className="shrink-0 text-border">|</span>
                  <span className="shrink-0">
                    覆盖 <span className="text-foreground tabular-nums">{coveragePct}%</span>
                  </span>
                </>
              )}
              {taskTimer?.scheduled_at && taskTimer.action && (
                <>
                  <span className="shrink-0 text-border">|</span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1",
                      taskTimer.action === "pause"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-emerald-600 dark:text-emerald-400",
                    )}
                    title="任务配置 → 定时开关 里可修改或取消"
                  >
                    <AlarmClockIcon className="size-3" />
                    {formatRemaining(taskTimer.remaining_seconds)}后{taskTimer.action === "pause" ? "关闭" : "开启"}
                  </span>
                </>
              )}
            </span>
          </div>
          <code className="hidden rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground text-xs sm:inline">
            {task.id}
          </code>
          <Separator orientation="vertical" className="mx-1 hidden h-4 sm:block" />
          <TaskLLMControl task={task} profiles={profiles} onUpdated={load} />
          <TaskWorkerControl
            key={task.id}
            task={task}
            onUpdated={(updated) => {
              setTask(updated);
            }}
          />
          <StatusBadge
            domain={terminal ? "task" : "engine"}
            value={terminal ? (task.status === "timeout" && task.stop_reason === "no_result" ? "no_result" : task.status) : engineMode}
            dot
          />
          {canArchive ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>{archiveTrigger}</AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>归档任务 #{task.id}？</AlertDialogTitle>
                  <AlertDialogDescription>
                    任务图谱、关联记录、独占资产与流量、工作文件和 LLM
                    历史将压缩到冷存储。归档完成后可在任务列表的“已归档”页还原。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void archiveTask()}>确认归档</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex">{archiveTrigger}</span>
              </TooltipTrigger>
              <TooltipContent>{archiveDisabledReason}</TooltipContent>
            </Tooltip>
          )}
          {terminal ? (
            // 终态任务不再给一个禁用的「已完成」死按钮 —— 那让用户以为任务彻底不能动了。
            // 改成可点的「继续扫描」：后端 continue 动作会把任务重新 admit 回运行态
            // （走与新建/重跑同一条 admitTask 通道，并发上限与排队照常生效）。
            <>
              <span className="hidden items-center gap-1 text-muted-foreground text-xs sm:inline-flex">
                <CheckIcon className="size-3.5" />
                {completed ? "已完成" : "已结束"}
              </span>
              <Button size="sm" variant="outline" onClick={continueScan} disabled={continuing}>
                {continuing ? (
                  <Loader2Icon data-icon="inline-start" className="animate-spin" />
                ) : (
                  <RotateCwIcon data-icon="inline-start" />
                )}
                继续扫描
              </Button>
            </>
          ) : (
            <Button size="sm" variant={controlVariant} onClick={togglePause}>
              {controlIcon}
              {controlLabel}
            </Button>
          )}
        </div>
        {/* 宽屏时目标已并进标题行；窄屏保留这一行，避免信息消失。 */}
        {task.goal && <p className="truncate text-muted-foreground text-xs xl:hidden">{task.goal}</p>}
        {task.paused && task.pause_reason && !simplePause && (
          <div className="flex flex-wrap items-center gap-2 text-amber-600 text-xs">
            <span>暂停原因：{pauseReasonLabel(task.pause_reason)}</span>
            {task.reconnect && (
              <span>
                重连 {task.reconnect.attempt}/{task.reconnect.max}{" "}
                {task.reconnect.exhausted
                  ? "已耗尽"
                  : task.reconnect.next_at
                    ? `下次 ${new Date(task.reconnect.next_at * 1000).toLocaleTimeString()}`
                    : "探测中"}
              </span>
            )}
            {task.reconnect?.last_error && (
              <span className="max-w-full truncate" title={task.reconnect.last_error}>
                原因：{task.reconnect.last_error}
              </span>
            )}
            {task.pause_reason === "paused_by_proxy" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  api
                    .testTaskProxy(task.id)
                    .then((r) =>
                      r.ok
                        ? (toast.success("代理已恢复，任务将自动继续"), load())
                        : toast.error(r.error || "代理探测失败"),
                    )
                    .catch((e) => toast.error((e as Error).message))
                }
              >
                测试代理
              </Button>
            )}
          </div>
        )}
        {/* 宽屏（xl+）时备注已经并进标题行右侧的态势摘要，这里只在窄屏兜底。 */}
        {task.remark ? (
          <p className="truncate text-muted-foreground text-xs xl:hidden" title={task.remark}>
            备注：{task.remark}
          </p>
        ) : null}
        {/* Tabs：分三组，组名在 ≥lg 时显示；窄屏隐藏组名只留分隔线，避免再次横向溢出 */}
        <div className="no-scrollbar min-w-0 overflow-x-auto">
          <div className="flex min-w-max items-center gap-2.5">
            {TAB_GROUPS.map((group, index) => (
              <React.Fragment key={group.label}>
                {index > 0 && <Separator orientation="vertical" className="mx-0.5 h-5 self-center" />}
                <div className="flex items-center gap-1.5">
                  <span className="hidden font-medium text-muted-foreground/80 text-xs lg:inline">{group.label}</span>
                  <TabsList variant="default">
                    {group.tabs.map((t) => (
                      <TabsTrigger key={t.value} value={t.value}>
                        {t.label}
                        {t.value === "intercept" && interceptPendingCount > 0 && (
                          <span className="ml-1.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 font-semibold text-[10px] text-white leading-none">
                            {interceptPendingCount > 99 ? "99+" : interceptPendingCount}
                          </span>
                        )}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </div>
              </React.Fragment>
            ))}
          </div>
        </div>
      </header>

      {/* Tab content —— 必须是 flex 列容器：TabsContent 自带 flex-1，
          父级若是 block，flex-1 不生效，内容高度会溢出视口（composer 被裁到屏幕外）。 */}
      <div
        ref={contentRef}
        className={cn(
          "flex min-h-0 flex-1 flex-col p-4 lg:p-6",
          // 会话/工作台是「填满可用高度 + 内部各自滚动」的沉浸式页面：外层再滚动
          // 会让左右两栏一起上下移动，composer 也会被推到视口外。
          tab === "sessions" || tab === "workbench" ? "overflow-hidden" : "overflow-y-auto",
        )}
      >
        <TabsContent value="workbench" className="mt-0 flex min-h-0 flex-1 flex-col">
          <WorkbenchTab taskId={id} onOpenTab={selectTab} />
        </TabsContent>
        <TabsContent value="sessions" className="mt-0 flex min-h-0 flex-1 flex-col">
          <SessionsTab key={id} taskId={id} requestedSession={searchParams.get("session") ?? ""} />
        </TabsContent>
        <TabsContent value="traffic" className="mt-0">
          <TrafficHistory taskId={id} />
        </TabsContent>
        <TabsContent value="config" className="mt-0 flex min-h-0 flex-col">
          <TaskConfigTab key={id} taskId={id} running={intentRunning} terminal={terminal} />
        </TabsContent>
        <TabsContent value="overview" className="mt-0">
          <OverviewTab taskId={id} onOpenTab={selectTab} />
        </TabsContent>
        <TabsContent value="policyview" className="mt-0">
          <PolicyViewTab taskId={id} />
        </TabsContent>
        <TabsContent value="efficiency" className="mt-0">
          <EfficiencyTab taskId={id} />
        </TabsContent>
        <TabsContent value="broadcast" className="mt-0">
          <BroadcastTab taskId={id} />
        </TabsContent>
        <TabsContent value="intelligence" className="mt-0">
          <IntelligencePanel scope="tasks" scopeId={id} />
        </TabsContent>
        <TabsContent value="findings" className="mt-0">
          <FindingsTab taskId={id} />
        </TabsContent>
        <TabsContent value="assets" className="mt-0">
          <AssetsTab taskId={id} />
        </TabsContent>
        {/* 覆盖图是画布组件，内部用 h-full 撑满 —— 父级必须给出确定高度，
            否则 h-full 会塌成 0，只剩左下角那块叠加图例，中间大片空白（实测）。
            min-h 给一个可用的下限，vh 让大屏能更高。 */}
        <TabsContent value="coverage" className="mt-0 flex h-[calc(100vh-19rem)] min-h-[36rem] flex-col">
          {topologyEnabled ? (
            <TopologyTab taskId={id} coverageEnabled={task?.coverage_enabled !== false} />
          ) : (
            <CoverageGraphTab taskId={id} coverageEnabled={task?.coverage_enabled !== false} />
          )}
        </TabsContent>
        <TabsContent value="files" className="mt-0">
          <FilesTab task={task} active={tab === "files"} />
        </TabsContent>
        <TabsContent value="intercept" className="mt-0">
          <InterceptTab taskId={id} />
        </TabsContent>
      </div>
    </Tabs>
  );
}

// useSearchParams must sit under a Suspense boundary for static export.
export default function TaskDetailPage() {
  return (
    <React.Suspense fallback={null}>
      <TaskDetailInner />
    </React.Suspense>
  );
}
