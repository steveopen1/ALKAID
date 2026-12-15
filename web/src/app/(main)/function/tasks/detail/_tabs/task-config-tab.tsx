/**
 * task-config-tab.tsx：任务配置页 —— 目标 / 操作约束 / 测试范围 / 任务级资产拦截。
 *
 * 这些是**编辑面**：改动会注入 planner/worker 的下一轮规划、或改变探索边界。
 * 它们原先塞在「总览」里，把只读态势挤得看不见，故独立成一个 tab：
 *   总览 = 看（态势、覆盖、token）
 *   配置 = 改（目标、约束、范围、拦截规则）
 */
"use client";

import * as React from "react";

import {
  AlarmClockIcon,
  CheckIcon,
  CompassIcon,
  ListChecksIcon,
  PencilIcon,
  PlusIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TargetIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";

import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";

import { api } from "@/lib/api";
import type { AssetInterceptKind, AssetInterceptRule, TaskConstraint, TaskGoal, TaskScopeRow } from "@/lib/types";
import { cn } from "@/lib/utils";
import { vulnClassLabel } from "@/lib/vulnclass";

import { ExplorationPolicySection } from "./task-exploration-policy-panel";
import { StallReviewSection } from "./task-stall-review-panel";
import { StandingIntelSection } from "./task-standing-intel-panel";
import { TaskTimerSection } from "./task-timer-panel";

// 测试范围一条的显示值：域名 / 网段 / 公司。
function scopeValue(row: TaskScopeRow): string {
  if (row.kind === "company") return row.company_name || row.value || "—";
  if (row.kind === "cidr") return row.net || row.value || "—";
  return row.domain || row.value || "—";
}

const SCOPE_KIND_LABELS: Record<TaskScopeRow["kind"], string> = {
  company: "企业",
  root_domain: "根域名",
  subdomain: "子域名",
  ip: "IP",
  cidr: "网段",
  icp: "ICP",
  keyword: "关键词",
};

const SCOPE_SOURCE_LABELS: Record<TaskScopeRow["source"], string> = {
  auto: "自动",
  agent: "Agent",
  manual: "手动",
};

type ConfigSectionKey = "goals" | "constraints" | "assets" | "scope" | "policy" | "timer";

const CONFIG_SECTIONS: {
  key: ConfigSectionKey;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: "goals", label: "目标管理", hint: "最终可核验的交付目标", icon: ListChecksIcon },
  { key: "constraints", label: "操作约束", hint: "框定 planner/worker 的探索边界", icon: ShieldAlertIcon },
  { key: "assets", label: "资产拦截 / 允许", hint: "本任务生效的资产黑名单或白名单", icon: ShieldCheckIcon },
  { key: "scope", label: "测试范围", hint: "覆盖度分母与授权边界", icon: TargetIcon },
  { key: "policy", label: "探索策略", hint: "深挖一条链 vs 先把资产铺满", icon: CompassIcon },
  { key: "timer", label: "定时开关", hint: "到点自动开启或关闭本任务", icon: AlarmClockIcon },
];

const TASK_RULE_KIND_OPTIONS: { value: AssetInterceptKind; label: string; placeholder: string }[] = [
  { value: "exact_domain", label: "域名(全等)", placeholder: "example.gov.cn" },
  { value: "exact_ip", label: "IP(全等)", placeholder: "203.0.113.10" },
  { value: "exact_url", label: "URL(全等)", placeholder: "https://example.com/login" },
  { value: "fuzzy_domain", label: "域名(模糊)", placeholder: ".gov.cn" },
  { value: "fuzzy_ip", label: "IP(模糊)", placeholder: "203.0.113." },
  { value: "fuzzy_url", label: "URL(模糊)", placeholder: "/admin" },
  { value: "cidr", label: "CIDR 网段", placeholder: "192.168.0.0/16" },
];

const TASK_RULE_KIND_LABEL: Record<AssetInterceptKind, string> = Object.fromEntries(
  TASK_RULE_KIND_OPTIONS.map((o) => [o.value, o.label]),
) as Record<AssetInterceptKind, string>;

export function TaskConfigTab({
  taskId,
  running = false,
  terminal = false,
}: {
  taskId: string;
  /** 任务当前是否真的在跑（决定定时器显示「定时关」还是「定时开」）。 */
  running?: boolean;
  /** 终态任务不能设定时（已完成/已归档的任务「定时暂停」没有语义）。 */
  terminal?: boolean;
}) {
  // 左侧分组导航当前选中项。默认「目标管理」—— 它是任务配置里最常改的一项。
  const [section, setSection] = React.useState<ConfigSectionKey>("goals");
  // 测试范围列表 + 新增表单状态。
  const [scope, setScope] = React.useState<TaskScopeRow[]>([]);
  const [scopeKind, setScopeKind] = React.useState<TaskScopeRow["kind"]>("root_domain");
  const [scopeValueInput, setScopeValueInput] = React.useState("");
  const [scopeBusy, setScopeBusy] = React.useState(false);
  const [scopeErr, setScopeErr] = React.useState("");
  // 授权范围校验开关（任务级，默认开）。关掉只跳过范围拦截，范围条目仍保留。
  const [scopeEnforcement, setScopeEnforcement] = React.useState<boolean | null>(null);
  const [scopeEnforcementBusy, setScopeEnforcementBusy] = React.useState(false);
  // 目标管理：目标列表 + 新增表单 + 行内编辑状态。
  const [goals, setGoals] = React.useState<TaskGoal[]>([]);
  const [goalText, setGoalText] = React.useState("");
  const [goalVuln, setGoalVuln] = React.useState("");
  const [goalBusy, setGoalBusy] = React.useState(false);
  const [goalErr, setGoalErr] = React.useState("");
  const [editingGoalId, setEditingGoalId] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState("");
  const [editVuln, setEditVuln] = React.useState("");
  // 约束管理：约束列表 + 新增表单 + 行内编辑状态。
  const [constraints, setConstraints] = React.useState<TaskConstraint[]>([]);
  const [conText, setConText] = React.useState("");
  const [conKind, setConKind] = React.useState<TaskConstraint["kind"]>("deny");
  const [conBusy, setConBusy] = React.useState(false);
  const [conErr, setConErr] = React.useState("");
  const [editingConId, setEditingConId] = React.useState<string | null>(null);
  const [editConText, setEditConText] = React.useState("");
  const [editConKind, setEditConKind] = React.useState<TaskConstraint["kind"]>("deny");

  const loadScope = React.useCallback(async () => {
    try {
      const resp = await api.taskScope(taskId);
      setScope(resp.scope);
    } catch {
      // 忽略：无 asset store 时接口 503，范围卡片自然为空
    }
  }, [taskId]);

  const loadScopeEnforcement = React.useCallback(async () => {
    try {
      const t = await api.task(taskId);
      setScopeEnforcement(t.scope_enforcement !== false);
    } catch {
      // 读取失败按默认开显示（与实际行为一致：读不到时后端也按开处理）
    }
  }, [taskId]);

  const toggleScopeEnforcement = async (v: boolean) => {
    if (scopeEnforcementBusy) return;
    setScopeEnforcementBusy(true);
    try {
      await api.updateTask(taskId, { scope_enforcement: v });
      setScopeEnforcement(v);
      if (v) toast.success("已开启授权范围校验：越界目标会被拦截");
      else toast.info("已关闭授权范围校验：本任务不再拦截越界目标（范围条目仍保留）");
    } catch (e) {
      toast.error(`更新范围校验失败：${(e as Error).message}`);
    } finally {
      setScopeEnforcementBusy(false);
    }
  };

  const loadGoals = React.useCallback(async () => {
    try {
      const resp = await api.taskGoals(taskId);
      setGoals(resp.goals);
    } catch {
      // 忽略：瞬时错误，下次轮询重试
    }
  }, [taskId]);

  const addGoal = async () => {
    const text = goalText.trim();
    if (!text) return;
    setGoalBusy(true);
    setGoalErr("");
    try {
      await api.addGoal(taskId, text, goalVuln.trim() || undefined);
      setGoalText("");
      setGoalVuln("");
      await loadGoals();
    } catch (e) {
      setGoalErr(e instanceof Error ? e.message : "添加失败");
    } finally {
      setGoalBusy(false);
    }
  };

  const startEditGoal = (g: TaskGoal) => {
    setEditingGoalId(g.id);
    setEditText(g.text);
    setEditVuln(g.vulnclass ?? "");
  };

  const cancelEditGoal = () => {
    setEditingGoalId(null);
    setEditText("");
    setEditVuln("");
  };

  const saveEditGoal = async (g: TaskGoal) => {
    const text = editText.trim();
    if (!text) return;
    setGoalBusy(true);
    setGoalErr("");
    try {
      await api.updateGoal(taskId, g.id, text, editVuln.trim() || undefined);
      cancelEditGoal();
      await loadGoals();
    } catch (e) {
      setGoalErr(e instanceof Error ? e.message : "保存失败");
    } finally {
      setGoalBusy(false);
    }
  };

  const removeGoal = async (g: TaskGoal) => {
    setGoals((prev) => prev.filter((x) => x.id !== g.id));
    try {
      await api.deleteGoal(taskId, g.id);
    } catch {
      await loadGoals(); // 删除失败：重新拉取还原
    }
  };

  const loadConstraints = React.useCallback(async () => {
    try {
      const resp = await api.taskConstraints(taskId);
      setConstraints(resp.constraints);
    } catch {
      // 忽略：瞬时错误，下次轮询重试
    }
  }, [taskId]);

  const addConstraint = async () => {
    const text = conText.trim();
    if (!text) return;
    setConBusy(true);
    setConErr("");
    try {
      await api.addConstraint(taskId, text, conKind);
      setConText("");
      await loadConstraints();
    } catch (e) {
      setConErr(e instanceof Error ? e.message : "添加失败");
    } finally {
      setConBusy(false);
    }
  };

  const startEditConstraint = (c: TaskConstraint) => {
    setEditingConId(c.id);
    setEditConText(c.text);
    setEditConKind(c.kind);
  };

  const cancelEditConstraint = () => {
    setEditingConId(null);
    setEditConText("");
    setEditConKind("deny");
  };

  const saveEditConstraint = async (c: TaskConstraint) => {
    const text = editConText.trim();
    if (!text) return;
    setConBusy(true);
    setConErr("");
    try {
      await api.updateConstraint(taskId, c.id, text, editConKind);
      cancelEditConstraint();
      await loadConstraints();
    } catch (e) {
      setConErr(e instanceof Error ? e.message : "保存失败");
    } finally {
      setConBusy(false);
    }
  };

  const removeConstraint = async (c: TaskConstraint) => {
    setConstraints((prev) => prev.filter((x) => x.id !== c.id));
    try {
      await api.deleteConstraint(taskId, c.id);
    } catch {
      await loadConstraints(); // 删除失败：重新拉取还原
    }
  };

  const addScope = async () => {
    const value = scopeValueInput.trim();
    if (!value) return;
    setScopeBusy(true);
    setScopeErr("");
    try {
      await api.addTaskScope(taskId, scopeKind, value);
      setScopeValueInput("");
      await loadScope();
    } catch (e) {
      setScopeErr(e instanceof Error ? e.message : "添加失败");
    } finally {
      setScopeBusy(false);
    }
  };

  const removeScope = async (row: TaskScopeRow) => {
    setScope((prev) => prev.filter((s) => s.id !== row.id));
    try {
      await api.deleteTaskScope(taskId, row.id);
    } catch {
      await loadScope(); // 删除失败：重新拉取还原
    }
  };

  React.useEffect(() => {
    void loadScope();
    void loadGoals();
    void loadConstraints();
    void loadScopeEnforcement();
  }, [loadScope, loadGoals, loadConstraints, loadScopeEnforcement]);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 lg:grid-cols-[13.5rem_minmax(0,1fr)]">
      {/* 左：配置分组导航。四项都是编辑面，固定左栏比纵向长滚动更好定位，
          也避免"目标/约束/拦截/范围"四块长表单堆成一条没有先后的长页。 */}
      <nav
        className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto lg:sticky lg:top-2 lg:h-fit lg:flex-col lg:overflow-visible"
        aria-label="任务配置分组"
      >
        {CONFIG_SECTIONS.map(({ key, label, hint, icon: Icon }) => {
          const count =
            key === "goals"
              ? goals.length
              : key === "constraints"
                ? constraints.length
                : key === "scope"
                  ? scope.length
                  : key === "assets"
                    ? null
                    : null;
          const active = section === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              aria-current={active ? "true" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors lg:items-start",
                active
                  ? "bg-accent font-medium text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
              )}
            >
              <Icon className="size-4 shrink-0 lg:mt-0.5" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm">
                  <span className="truncate">{label}</span>
                  {typeof count === "number" && count > 0 && (
                    <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground tabular-nums">
                      {count}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 hidden truncate text-muted-foreground/70 text-xs lg:block">{hint}</span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* 右：当前分组内容 */}
      <div className="flex min-w-0 flex-col gap-4">
        {section === "goals" && (
          <>
            {/* 目标管理：查看/新增/修改/删除本任务的探索目标。新增与修改会通知规划者并复活任务，
          删除仅通知规划者（不复活）。目标 = 最终可交付/可核验的结果，不是攻击步骤或侦察动作。 */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ListChecksIcon className="size-4 text-link" /> 目标管理
                  <span className="font-normal text-muted-foreground text-xs">
                    （最终可核验的目标，共 {goals.length} 条；新增/修改会通知规划者并复活任务）
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {/* 新增表单 */}
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="h-7 min-w-56 flex-1 text-sm"
                    placeholder="新增目标，如『拿到管理员账号的越权访问』"
                    value={goalText}
                    onChange={(e) => setGoalText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addGoal();
                    }}
                    disabled={goalBusy}
                  />
                  <Input
                    className="h-7 w-32 text-sm"
                    placeholder="漏洞类(可选)"
                    value={goalVuln}
                    onChange={(e) => setGoalVuln(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addGoal();
                    }}
                    disabled={goalBusy}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={goalBusy || !goalText.trim()}
                    onClick={() => void addGoal()}
                  >
                    <PlusIcon className="size-3.5" /> 添加
                  </Button>
                  {goalErr && <span className="text-red-500 text-xs">{goalErr}</span>}
                </div>
                {/* 目标列表 */}
                {goals.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    {goals.map((g) =>
                      editingGoalId === g.id ? (
                        <div key={g.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5">
                          <Input
                            className="h-7 min-w-56 flex-1 text-sm"
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveEditGoal(g);
                              if (e.key === "Escape") cancelEditGoal();
                            }}
                            disabled={goalBusy}
                            autoFocus
                          />
                          <Input
                            className="h-7 w-32 text-sm"
                            placeholder="漏洞类(可选)"
                            value={editVuln}
                            onChange={(e) => setEditVuln(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveEditGoal(g);
                              if (e.key === "Escape") cancelEditGoal();
                            }}
                            disabled={goalBusy}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={goalBusy || !editText.trim()}
                            onClick={() => void saveEditGoal(g)}
                          >
                            <CheckIcon className="size-3.5 text-emerald-500" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={goalBusy}
                            onClick={cancelEditGoal}
                          >
                            <XIcon className="size-3.5" />
                          </Button>
                        </div>
                      ) : (
                        <div key={g.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                          <StatusBadge domain="goal" value={g.state} />
                          <span className="min-w-0 flex-1 break-words">{g.text}</span>
                          {g.vulnclass && (
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
                              {vulnClassLabel(g.vulnclass)}
                            </span>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={goalBusy}
                            onClick={() => startEditGoal(g)}
                          >
                            <PencilIcon className="size-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={goalBusy}
                            onClick={() => void removeGoal(g)}
                          >
                            <Trash2Icon className="size-3.5 text-red-500" />
                          </Button>
                        </div>
                      ),
                    )}
                  </div>
                ) : (
                  <Empty className="border-dashed">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <TargetIcon />
                      </EmptyMedia>
                      <EmptyTitle>暂无目标</EmptyTitle>
                      <EmptyDescription>添加后规划者会据此派发探索意图并判定达成。</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
              </CardContent>
            </Card>
          </>
        )}
        {section === "constraints" && (
          <>
            {/* 操作约束管理：allow=允许 / deny=禁止。约束会在下一轮规划时注入 planner/worker 的系统
          提示以框定探索边界（注入范围可在 系统设置 里按 planner/worker 开关）。改动不即时打断，
          下一轮规划自然读到。 */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldAlertIcon className="size-4 text-amber-500" /> 操作约束
                  <span className="font-normal text-muted-foreground text-xs">
                    （框定 planner/worker 的探索边界，共 {constraints.length} 条；改动下一轮规划生效）
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {/* 新增表单 */}
                <div className="flex flex-wrap items-center gap-2">
                  <NativeSelect
                    size="sm"
                    value={conKind}
                    onChange={(e) => setConKind(e.target.value as TaskConstraint["kind"])}
                  >
                    <NativeSelectOption value="deny">禁止</NativeSelectOption>
                    <NativeSelectOption value="allow">允许</NativeSelectOption>
                  </NativeSelect>
                  <Input
                    className="h-7 min-w-56 flex-1 text-sm"
                    placeholder="一条操作约束，如『仅测当前端口，不扫其他端口』"
                    value={conText}
                    onChange={(e) => setConText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addConstraint();
                    }}
                    disabled={conBusy}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={conBusy || !conText.trim()}
                    onClick={() => void addConstraint()}
                  >
                    <PlusIcon className="size-3.5" /> 添加
                  </Button>
                  {conErr && <span className="text-red-500 text-xs">{conErr}</span>}
                </div>
                {/* 约束列表 */}
                {constraints.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    {constraints.map((c) =>
                      editingConId === c.id ? (
                        <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5">
                          <NativeSelect
                            size="sm"
                            value={editConKind}
                            onChange={(e) => setEditConKind(e.target.value as TaskConstraint["kind"])}
                          >
                            <NativeSelectOption value="deny">禁止</NativeSelectOption>
                            <NativeSelectOption value="allow">允许</NativeSelectOption>
                          </NativeSelect>
                          <Input
                            className="h-7 min-w-56 flex-1 text-sm"
                            value={editConText}
                            onChange={(e) => setEditConText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveEditConstraint(c);
                              if (e.key === "Escape") cancelEditConstraint();
                            }}
                            disabled={conBusy}
                            autoFocus
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={conBusy || !editConText.trim()}
                            onClick={() => void saveEditConstraint(c)}
                          >
                            <CheckIcon className="size-3.5 text-emerald-500" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={conBusy}
                            onClick={cancelEditConstraint}
                          >
                            <XIcon className="size-3.5" />
                          </Button>
                        </div>
                      ) : (
                        <div key={c.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
                              c.kind === "allow"
                                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                : "bg-red-500/15 text-red-600 dark:text-red-400"
                            }`}
                          >
                            {c.kind === "allow" ? "允许" : "禁止"}
                          </span>
                          <span className="min-w-0 flex-1 break-words">{c.text}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={conBusy}
                            onClick={() => startEditConstraint(c)}
                          >
                            <PencilIcon className="size-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            disabled={conBusy}
                            onClick={() => void removeConstraint(c)}
                          >
                            <Trash2Icon className="size-3.5 text-red-500" />
                          </Button>
                        </div>
                      ),
                    )}
                  </div>
                ) : (
                  <Empty className="border-dashed">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ShieldAlertIcon />
                      </EmptyMedia>
                      <EmptyTitle>暂无操作约束</EmptyTitle>
                      <EmptyDescription>
                        建任务时会自动从描述 / 目标抽取；也可在此手动增删改，用来框定「允许 / 禁止做哪些操作」。
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
              </CardContent>
            </Card>
          </>
        )}
        {section === "assets" && <TaskInterceptRulesCard taskId={taskId} />}
        {section === "policy" && (
          <div className="space-y-3">
            <ExplorationPolicySection taskId={taskId} />
            <StandingIntelSection taskId={taskId} />
            <StallReviewSection taskId={taskId} />
          </div>
        )}
        {section === "timer" && <TaskTimerSection taskId={taskId} running={running} terminal={terminal} />}
        {section === "scope" && (
          <>
            {/* 测试范围也属于"配置"：它决定覆盖度分母与授权边界，是编辑面。 */}
            {/* 测试范围：覆盖度分母 + 授权边界，可手动增删。 */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheckIcon className="size-4 text-emerald-500" /> 测试范围
                  <span className="font-normal text-muted-foreground text-xs">
                    （覆盖度分母 + 授权边界，共 {scope.length} 条）
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {/* 授权范围校验开关：关闭只跳过范围拦截，范围条目仍保留（仍用作覆盖度分母） */}
                <div className="flex items-start justify-between gap-3 rounded-md border px-3 py-2">
                  <div className="min-w-0">
                    <Label htmlFor="scope-enforcement" className="text-sm font-medium">
                      授权范围校验
                    </Label>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      开启时越界目标会被平台拦截（命令级 / 代理层 / 受管工具 / 重放四处）。
                      关闭后本任务不再拦截——范围条目仍保留，仅用于覆盖度分母。
                    </p>
                  </div>
                  <Switch
                    id="scope-enforcement"
                    checked={scopeEnforcement !== false}
                    disabled={scopeEnforcementBusy || scopeEnforcement === null}
                    onCheckedChange={(v) => void toggleScopeEnforcement(!!v)}
                  />
                </div>
                {/* 新增表单 */}
                <div className="flex flex-wrap items-center gap-2">
                  <NativeSelect
                    size="sm"
                    value={scopeKind}
                    onChange={(e) => setScopeKind(e.target.value as TaskScopeRow["kind"])}
                  >
                    <NativeSelectOption value="root_domain">根域名</NativeSelectOption>
                    <NativeSelectOption value="subdomain">子域名</NativeSelectOption>
                    <NativeSelectOption value="ip">IP</NativeSelectOption>
                    <NativeSelectOption value="cidr">网段</NativeSelectOption>
                    <NativeSelectOption value="icp">ICP</NativeSelectOption>
                    <NativeSelectOption value="keyword">关键词</NativeSelectOption>
                    <NativeSelectOption value="company">公司</NativeSelectOption>
                  </NativeSelect>
                  <Input
                    className="h-7 w-56 text-sm"
                    placeholder={
                      scopeKind === "company"
                        ? "公司名或 id"
                        : scopeKind === "ip" || scopeKind === "cidr"
                          ? "如 10.0.0.1 或 10.0.0.0/24"
                          : scopeKind === "icp"
                            ? "如 京ICP备12345678号-1"
                            : scopeKind === "keyword"
                              ? "如 企业名称关键词"
                              : "如 example.com"
                    }
                    value={scopeValueInput}
                    onChange={(e) => setScopeValueInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addScope();
                    }}
                    disabled={scopeBusy}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={scopeBusy || !scopeValueInput.trim()}
                    onClick={() => void addScope()}
                  >
                    <PlusIcon className="size-3.5" /> 添加
                  </Button>
                  {scopeErr && <span className="text-red-500 text-xs">{scopeErr}</span>}
                </div>
                {/* 范围列表 */}
                {scope.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    {scope.map((row) => (
                      <div key={row.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
                          {SCOPE_KIND_LABELS[row.kind]}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{scopeValue(row)}</span>
                        <span className="shrink-0 text-muted-foreground text-xs">
                          {SCOPE_SOURCE_LABELS[row.source]}
                        </span>
                        {row.task_id.toString() === taskId ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-1.5"
                            onClick={() => void removeScope(row)}
                          >
                            <Trash2Icon className="size-3.5 text-red-500" />
                          </Button>
                        ) : (
                          <span className="shrink-0 text-muted-foreground text-xs">继承</span>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty className="border-dashed">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ShieldCheckIcon />
                      </EmptyMedia>
                      <EmptyTitle>暂无测试范围</EmptyTitle>
                      <EmptyDescription>添加后可作为资产覆盖度的分母。</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}

function TaskInterceptRulesCard({ taskId }: { taskId: string }) {
  const [rules, setRules] = React.useState<AssetInterceptRule[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [newAction, setNewAction] = React.useState<"block" | "allow">("block");
  const [newKind, setNewKind] = React.useState<AssetInterceptKind>("fuzzy_domain");
  const [newPattern, setNewPattern] = React.useState("");
  const [newNote, setNewNote] = React.useState("");
  const [editId, setEditId] = React.useState<number | null>(null);
  const [editAction, setEditAction] = React.useState<"block" | "allow">("block");
  const [editKind, setEditKind] = React.useState<AssetInterceptKind>("fuzzy_domain");
  const [editPattern, setEditPattern] = React.useState("");
  const [editNote, setEditNote] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      setRules(await api.taskInterceptRules(taskId));
    } catch {
      // 忽略瞬时错误
    }
  }, [taskId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    if (!newPattern.trim()) return;
    setBusy(true);
    setErr("");
    try {
      await api.createTaskInterceptRule(taskId, {
        action: newAction,
        kind: newKind,
        pattern: newPattern.trim(),
        note: newNote.trim(),
        enabled: true,
      });
      setNewPattern("");
      setNewNote("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function startEdit(r: AssetInterceptRule) {
    setEditId(r.id);
    setEditAction(r.action ?? "block");
    setEditKind(r.kind);
    setEditPattern(r.pattern);
    setEditNote(r.note);
    setErr("");
  }

  async function saveEdit(r: AssetInterceptRule) {
    if (!editPattern.trim()) return;
    setBusy(true);
    setErr("");
    try {
      await api.updateTaskInterceptRule(taskId, r.id, {
        action: editAction,
        kind: editKind,
        pattern: editPattern.trim(),
        note: editNote.trim(),
        enabled: r.enabled,
      });
      setEditId(null);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: AssetInterceptRule) {
    setRules((prev) => prev.filter((x) => x.id !== r.id));
    try {
      await api.deleteTaskInterceptRule(taskId, r.id);
    } catch {
      await load();
    }
  }

  async function toggle(r: AssetInterceptRule) {
    setRules((prev) => prev.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)));
    try {
      await api.toggleTaskInterceptRule(taskId, r.id, !r.enabled);
    } catch {
      await load();
    }
  }

  const placeholder = TASK_RULE_KIND_OPTIONS.find((o) => o.value === newKind)?.placeholder ?? "";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheckIcon className="size-4 text-sky-500" /> 任务级资产拦截 / 允许
          <span className="font-normal text-muted-foreground text-xs">
            （仅本任务生效，不进全局；先拦截后允许，共 {rules.length} 条）
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {/* 新增表单 */}
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect size="sm" value={newAction} onChange={(e) => setNewAction(e.target.value as "block" | "allow")}>
            <NativeSelectOption value="block">拦截</NativeSelectOption>
            <NativeSelectOption value="allow">允许</NativeSelectOption>
          </NativeSelect>
          <NativeSelect size="sm" value={newKind} onChange={(e) => setNewKind(e.target.value as AssetInterceptKind)}>
            {TASK_RULE_KIND_OPTIONS.map((o) => (
              <NativeSelectOption key={o.value} value={o.value}>
                {o.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Input
            className="h-7 min-w-56 flex-1 text-sm"
            placeholder={placeholder}
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void add();
            }}
            disabled={busy}
          />
          <Input
            className="h-7 w-36 text-sm"
            placeholder="备注(可选)"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            disabled={busy}
          />
          <Button size="sm" variant="outline" disabled={busy || !newPattern.trim()} onClick={() => void add()}>
            <PlusIcon className="size-3.5" /> 添加
          </Button>
          {err && <span className="text-red-500 text-xs">{err}</span>}
        </div>
        {/* 规则列表 */}
        {rules.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {rules.map((r) =>
              editId === r.id ? (
                <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5">
                  <NativeSelect
                    size="sm"
                    value={editAction}
                    onChange={(e) => setEditAction(e.target.value as "block" | "allow")}
                  >
                    <NativeSelectOption value="block">拦截</NativeSelectOption>
                    <NativeSelectOption value="allow">允许</NativeSelectOption>
                  </NativeSelect>
                  <NativeSelect
                    size="sm"
                    value={editKind}
                    onChange={(e) => setEditKind(e.target.value as AssetInterceptKind)}
                  >
                    {TASK_RULE_KIND_OPTIONS.map((o) => (
                      <NativeSelectOption key={o.value} value={o.value}>
                        {o.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <Input
                    className="h-7 min-w-56 flex-1 text-sm"
                    value={editPattern}
                    onChange={(e) => setEditPattern(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveEdit(r);
                      if (e.key === "Escape") setEditId(null);
                    }}
                    disabled={busy}
                    autoFocus
                  />
                  <Input
                    className="h-7 w-36 text-sm"
                    placeholder="备注(可选)"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    disabled={busy}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy || !editPattern.trim()}
                    onClick={() => void saveEdit(r)}
                  >
                    <CheckIcon className="size-3.5 text-emerald-500" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy}
                    onClick={() => setEditId(null)}
                  >
                    <XIcon className="size-3.5" />
                  </Button>
                </div>
              ) : (
                <div key={r.id} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
                      r.action === "allow"
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-red-500/15 text-red-600 dark:text-red-400"
                    }`}
                  >
                    {r.action === "allow" ? "允许" : "拦截"}
                  </span>
                  <span className="shrink-0 text-muted-foreground text-xs">{TASK_RULE_KIND_LABEL[r.kind]}</span>
                  <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5 text-xs">{r.pattern}</code>
                  {r.note && (
                    <span className="max-w-[120px] shrink-0 truncate text-muted-foreground text-xs">{r.note}</span>
                  )}
                  <Switch checked={r.enabled} onCheckedChange={() => void toggle(r)} />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy}
                    onClick={() => startEdit(r)}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5"
                    disabled={busy}
                    onClick={() => void remove(r)}
                  >
                    <Trash2Icon className="size-3.5 text-red-500" />
                  </Button>
                </div>
              ),
            )}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            暂无任务级规则。「拦截」命中即禁止测试；「允许」为白名单——配置后本任务只允许命中允许规则的资产（未配置则不启用白名单）。
          </p>
        )}
      </CardContent>
    </Card>
  );
}
