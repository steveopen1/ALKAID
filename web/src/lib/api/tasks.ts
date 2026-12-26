// tasks 域：health/auth、任务 CRUD/审核/分类/三类模板、统计与拓扑、目标与约束、
// 任务级资产拦截规则、scope、workspace 文件、资产与企业、exploration（发现/流量证据/
// 活动/会话）以及 audit/traffic 观测端点。
/**
 * 主要函数/类型：
 *   - tasksApi / TasksApi：tasks 域 API 聚合对象及其类型
 *   - auth/health：登录与健康检查
 *   - tasks/stats 方法组：任务 CRUD、审核、分类、三类模板、统计与拓扑
 *   - 目标/约束/任务级资产拦截规则方法组：总览管理端点
 *   - scope/workspace/assets/companies/exploration/traffic/audit 方法组：资产范围、工作区文件、资产企业、探索会话与观测端点
 */

import {
  arr,
  authFetch,
  del,
  findingFilterParams,
  get,
  getToken,
  http,
  patch,
  post,
  put,
  tq,
  uploadForm,
} from "@/lib/api/http";
import { MOCK } from "@/lib/mock/enabled";
import type {
  ActiveFindingRetest,
  TaskFileListing,
  ChainStep,
  Activity,
  ArchiveBatchItem,
  Asset,
  AssetHostRow,
  AssetIconItem,
  AssetInterceptRule,
  AssetInterceptRuleInput,
  Audit,
  AuditLogPage,
  BatchCategoryItem,
  BatchControlItem,
  Company,
  CompanyScopeMutation,
  CompanyScopeRule,
  ConvTokenSummary,
  CoverageAssetRefs,
  CoverageGraphData,
  CredentialTrafficDetail,
  DeleteTaskOptions,
  DeleteTaskResult,
  ExecutionNode,
  ExecutionNodeEnrollment,
  Edge,
  Enrichment,
  EvidenceBodyPreview,
  ExplorationNodePage,
  ExplorationNodeQuery,
  ExplorationPolicy,
  ExplorationPolicyConfig,
  ExplorationTimeline,
  ExploreKind,
  Finding,
  FindingAssetTree,
  FindingCaseDetail,
  FindingCasePage,
  FindingCaseReviewRun,
  FindingCaseSuggestion,
  FindingDeepenResponse,
  FindingDetailResp,
  FindingEvidenceItem,
  FindingForensics,
  FindingGroupsPage,
  FindingQuery,
  BatchRetestResult,
  FindingRetest,
  FindingRetestOverview,
  FindingStats,
  FindingStatus,
  FindingsPage,
  FindingTraffic,
  FindingTrafficDetail,
  IntelligencePage,
  IntentAsset,
  PlannerTemplate,
  PolicyThresholds,
  PolicyView,
  RepeaterSendRequest,
  RepeaterSendResponse,
  ReviewMessage,
  FindingReportJob,
  FindingReportJobCounts,
  PendingIntentReview,
  ReviewProposedIntent,
  ScheduleInput,
  SessionTokenUsage,
  Severity,
  StallPolicyConfig,
  Stats,
  Task,
  TaskArchive,
  TaskArchivePage,
  TaskAssetMutation,
  TaskAssetScopeMutation,
  TaskCategory,
  TaskConstraint,
  TaskGoal,
  TaskIntelligence,
  TaskLLMResolutions,
  TaskNode,
  TaskSchedule,
  TaskScopeRow,
  TaskTemplate,
  TaskTimer,
  TokenTotal,
  TokenUsage,
  TopologyEdgeInput,
  TopologyEdgePatch,
  TopologyGraph,
  TopologyGroupInput,
  TopologyNodeInput,
  TopologyNodePatch,
  TrafficDetail,
  TrafficEvidenceRef,
  TrafficEvidenceRole,
  TrafficExchange,
  TrafficHost,
  TrafficResp,
  UsageStats,
  WorkerTemplate,
  WorkspaceFile,
  WorkspaceListing,
} from "@/lib/types";

function schedulePayload(input: ScheduleInput) {
  return {
    name: input.name,
    enabled: input.enabled ?? true,
    timezone_mode: input.timezone_mode ?? "beijing",
    schedule_type: input.schedule_type,
    run_date: input.run_date ?? "",
    end_date: input.end_date ?? "",
    weekdays: input.weekdays ?? [],
    start_time: input.start_time,
    end_time: input.end_time ?? "",
    start_immediately: input.start_immediately ?? false,
    task_ids: input.task_ids,
  };
}

// normAll 把前端的「全部」哨兵值（"all"）转成空串 —— 后端用空串表示不过滤。
function normAll(v: string | undefined): string {
  return !v || v === "all" ? "" : v;
}

export const tasksApi = {
  // ---- 漏洞↔原始流量包关联（ 语义：只存 exchange_id 引用，报文正文实时取）----
  // 注意与上面的「快照式」绑定（getFindingTraffic / bindFindingTraffic / editFindingTraffic /
  // removeFindingTraffic，路径同为 /traffic）区分：那套把报文复制成不可变快照存库，这套只引用。
  // 后端用 /traffic-exchanges 独立命名空间承载，避免同模式重复注册。
  findingTrafficList: (nodeId: string) =>
    get<{ exchanges: TrafficExchange[] }>(`/exploration/findings/${nodeId}/traffic-exchanges`).then(
      (r) => r.exchanges ?? [],
    ),
  findingTrafficLink: (nodeId: string, exchangeIds: string[]) =>
    post<{ ok: boolean; linked: number }>(`/exploration/findings/${nodeId}/traffic-exchanges`, {
      exchange_ids: exchangeIds,
    }),
  findingTrafficUnlink: (nodeId: string, exchangeId: string) =>
    del<{ ok: boolean }>(`/exploration/findings/${nodeId}/traffic-exchanges/${encodeURIComponent(exchangeId)}`),

  // 后端应用版本号（release 时由 ldflags 注入，默认 "dev"）。
  health: () => get<{ ok: boolean; service: string; version: string }>("/health"),

  // ---- auth ----
  authStatus: () => get<{ initialized: boolean }>("/auth/status"),
  login: (username: string, password: string) => post<{ token: string }>("/auth/login", { username, password }),
  initPassword: (password: string) => post<{ token: string }>("/auth/init", { password }),
  changePassword: (oldPassword: string, newPassword: string) =>
    post<{ ok: boolean }>("/auth/change-password", { old_password: oldPassword, new_password: newPassword }),

  // ---- tasks ----
  tasks: () =>
    get<{
      tasks: Task[];
      active: string;
      total?: number;
      all_total?: number;
      page?: number;
      page_size?: number;
      has_more?: boolean;
      status_counts?: Record<string, number>;
    }>("/tasks").then((r) => ({
      tasks: arr(r.tasks),
      active: r.active ?? "",
      total: r.total ?? arr(r.tasks).length,
      all_total: r.all_total ?? r.total ?? arr(r.tasks).length,
      page: r.page ?? 1,
      page_size: r.page_size ?? arr(r.tasks).length,
      has_more: r.has_more ?? false,
      status_counts: r.status_counts,
    })),
  tasksPage: (opts?: {
    page?: number;
    limit?: number;
    q?: string;
    status?: string;
    category?: string;
    sort?: string;
    direction?: string;
  }) => {
    const p = new URLSearchParams();
    if (opts?.page != null) p.set("page", String(opts.page));
    if (opts?.limit != null) p.set("limit", String(opts.limit));
    if (opts?.q?.trim()) p.set("q", opts.q.trim());
    if (opts?.status && opts.status !== "all") p.set("status", opts.status);
    if (opts?.category && opts.category !== "all") p.set("category", opts.category);
    if (opts?.sort) p.set("sort", opts.sort);
    if (opts?.direction) p.set("direction", opts.direction);
    const qs = p.toString();
    return get<{
      tasks: Task[];
      active: string;
      total?: number;
      all_total?: number;
      page?: number;
      page_size?: number;
      has_more?: boolean;
      status_counts?: Record<string, number>;
    }>(`/tasks${qs ? `?${qs}` : ""}`).then((r) => {
      const list = arr(r.tasks);
      return {
        tasks: list,
        active: r.active ?? "",
        total: r.total ?? list.length,
        all_total: r.all_total ?? r.total ?? list.length,
        page: r.page ?? opts?.page ?? 1,
        page_size: r.page_size ?? opts?.limit ?? list.length,
        has_more: r.has_more ?? false,
        status_counts: r.status_counts,
      };
    });
  },
  task: (id: string) => get<Task>(`/tasks/${encodeURIComponent(id)}`),
  createTask: (input: {
    name?: string;
    remark?: string;
    categoryId?: number;
    description: string;
    goal: string;
    llmProfileIds?: number[];
    sourceTaskIds?: string[];
    companyIds?: number[];
    timeoutSeconds?: number;
    noResultSeconds?: number;
    noResultMinFindings?: number;
    noResultMinSeverity?: string;
    seedFirstIntent?: boolean;
    standingIntel?: boolean; // 信息收集常驻：额外下发 1 条常驻意图，占 worker 槽位、跑完自动重排
    standingAgent?: string; // 常驻意图执行器 executor_key（空=内置 recon agent）
    planHeartbeatSeconds?: number;
    shareGlobalAssets?: boolean;
    coverageEnabled?: boolean;
    scopeEnforcement?: boolean; // 授权范围校验开关(默认开)；false=本任务跳过范围拦截
    interceptRules?: AssetInterceptRuleInput[];
    schedule?: ScheduleInput;
    // 【增强·P-INTENT·U1】起 —— createTask 四新字段透传（00 册 S7）
    preAgent?: string; // 种子意图预选执行器 executor_key（配合 seedFirstIntent）
    plannerPrompt?: string; // planner 提示词全文快照（≤32KB；同传 plannerTemplateId 时本字段优先 K22）
    plannerTemplateId?: number; // 仅模板 id：后端取正文快照（03 册 S13）
    workerPrompt?: string; // Worker 提示词全文快照；优先于 workerTemplateId
    workerTemplateId?: number; // Worker 模板 id：创建时保存正文快照
    workerCount?: number; // 任务级 worker 池：0=跟随全局，1~16 专属
    executorNodeId?: number; // 任务级远程执行节点；0/省略=中心本地
    reviewEnabled?: boolean; // 【增强·P-REVIEW·D2c】任务级意图审核总开关（m04034；默认关）
    assetMode?: string; // 【增强·P-REVIEW·D12】资产图模式（m04039；空=分类带出）
    // 【增强·P-INTENT·U1】止
  }) =>
    post<Task>("/tasks", {
      name: input.name ?? "",
      remark: input.remark ?? "",
      category_id: input.categoryId ?? null,
      description: input.description,
      goal: input.goal,
      llm_profile_ids: input.llmProfileIds ?? [],
      source_task_ids: input.sourceTaskIds ?? [],
      company_ids: input.companyIds ?? [],
      timeout_seconds: input.timeoutSeconds ?? 0,
      no_result_seconds: input.noResultSeconds ?? 0,
      no_result_min_findings: input.noResultMinFindings ?? 0,
      no_result_min_severity: input.noResultMinSeverity ?? "",
      seed_first_intent: input.seedFirstIntent ?? true, // 默认开启：创建即下发种子意图，省掉首轮规划往返
      standing_intel: input.standingIntel ?? false, // 信息收集常驻（占 worker 槽位）
      // biome-ignore lint/nursery/useNullishCoalescing: 空字符串需归一为 undefined（省略=内置 recon）。
      standing_agent: input.standingAgent || undefined, // 常驻意图执行器
      plan_heartbeat_seconds: input.planHeartbeatSeconds ?? 0, // 0 = 后端取默认 60s；可设 15–3600s
      share_global_assets: input.shareGlobalAssets ?? false, // 任务是否共享全局资产（默认关）
      coverage_enabled: input.coverageEnabled ?? true, // 默认开;false=关闭资产覆盖度功能
      scope_enforcement: input.scopeEnforcement ?? true, // 默认开;false=本任务跳过授权范围校验
      intercept_rules: input.interceptRules ?? [], // 任务级资产拦截规则
      schedule: input.schedule ? schedulePayload(input.schedule) : undefined, // 建任务同时挂计划（计划任务功能）
      // 【增强·P-INTENT·U1】透传四新字段（00 册 S7）
      // biome-ignore lint/nursery/useNullishCoalescing: 空字符串需归一为 undefined（省略字段），?? 会保留空串。
      pre_agent: input.preAgent || undefined,
      // biome-ignore lint/nursery/useNullishCoalescing: 空字符串需归一为 undefined（省略字段），?? 会保留空串。
      planner_prompt: input.plannerPrompt || undefined,
      // biome-ignore lint/nursery/useNullishCoalescing: 空字符串需归一为 undefined（省略字段），?? 会保留空串。
      planner_template_id: input.plannerTemplateId || undefined,
      // biome-ignore lint/nursery/useNullishCoalescing: 空字符串需归一为 undefined（省略字段），?? 会保留空串。
      worker_prompt: input.workerPrompt || undefined,
      // biome-ignore lint/nursery/useNullishCoalescing: 空字符串需归一为 undefined（省略字段），?? 会保留空串。
      worker_template_id: input.workerTemplateId || undefined,
      worker_count: input.workerCount ?? 0,
      executor_node_id: input.executorNodeId ?? 0,
      review_enabled: input.reviewEnabled ?? false, // 【增强·P-REVIEW·D2c】
      // biome-ignore lint/nursery/useNullishCoalescing: 空字符串需归一为 undefined（省略字段），?? 会保留空串。
      asset_mode: input.assetMode || undefined, // 【增强·P-REVIEW·D12】
    }),
  // 【增强·P-INTENT·U1】起 —— 审核五端点（00 册 U1；01 册 S6）
  reviewProposed: (taskId: string) =>
    get<{ intents: ReviewProposedIntent[] }>(`/tasks/${taskId}/review/proposed`).then((r) => arr(r.intents)),
  reviewApprove: (taskId: string, intentId: number, expectedVersion?: number, note?: string, risk?: string) =>
    // 审核流 PR3/§8：executor 不再由批准面板选择（预选在送审/修订时确定，批准时后端转正）；
    // expected_version 以列表返回的 content_version 为准做 CAS，undefined=不校验（兼容旧行为）。
    // note：审批备注（潜在风险 + 如何规避），会随意图 payload 下发给执行 agent。
    post<{ ok: boolean }>(`/tasks/${taskId}/review/${intentId}/approve`, {
      expected_version: expectedVersion ?? null,
      note: note ?? "",
      risk: risk ?? "",
    }),
  reviewReject: (taskId: string, intentId: number, reason: string, expectedVersion?: number) =>
    post<{ ok: boolean }>(`/tasks/${taskId}/review/${intentId}/reject`, {
      reason,
      expected_version: expectedVersion ?? null,
    }),
  reviewChat: (taskId: string, message: string) =>
    post<{ accepted: boolean }>(`/tasks/${taskId}/review/chat`, { message }),
  reviewMessages: (taskId: string) =>
    get<{ messages: ReviewMessage[] }>(`/tasks/${taskId}/review/messages`).then((r) => arr(r.messages)),
  // 报告作业：发现入库时建作业，调度器按租约领取；这里只读状态 + 人工重试/取消。
  findingReportJob: (findingId: string | number) =>
    get<{ job: FindingReportJob | null }>(`/findings/${findingId}/report-job`).then((r) => r.job ?? null),
  findingReportJobs: (taskId?: string, limit = 50) =>
    get<{ jobs: FindingReportJob[]; counts: FindingReportJobCounts }>(
      `/finding-report-jobs?limit=${limit}${taskId ? `&task_id=${taskId}` : ""}`,
    ),
  retryFindingReportJob: (id: number) => post<{ ok: boolean }>(`/finding-report-jobs/${id}/retry`, {}),
  cancelFindingReportJob: (id: number) => post<{ ok: boolean }>(`/finding-report-jobs/${id}/cancel`, {}),
  backfillFindingReportJobs: (taskId: string | undefined, dryRun: boolean, limit = 20) =>
    post<{ candidates: number; created: number[]; skipped: number; dry_run: boolean }>(
      "/finding-report-jobs/backfill",
      { task_id: taskId ? Number(taskId) : 0, dry_run: dryRun, limit },
    ),

  // 全局待审批意图（跨任务）：审批人在「意图审批」页直接用，不用先选任务。
  pendingIntentReviews: (limit = 200) =>
    get<{ items: PendingIntentReview[]; total: number }>(`/intent-reviews/pending?limit=${limit}`),
  // 【增强·P-INTENT·U1】止
  taskCategories: () => get<{ categories: TaskCategory[] }>("/task-categories").then((r) => arr(r.categories)),
  updateTask: (
    id: string,
    // 后端 TaskPatch 支持的可变字段：改名 / 备注 / 置顶 / 全局资产共享 / 审核开关。
    input: {
      name?: string;
      remark?: string;
      pinned?: boolean;
      share_global_assets?: boolean;
      review_auto?: boolean;
      review_enabled?: boolean;
      model_fallback_approval?: boolean;
      standing_intel?: boolean; // 信息收集常驻（占 worker 槽位；关掉会撤销排队中的常驻意图）
      standing_agent?: string; // 常驻意图执行器 executor_key（''=内置 recon）
      scope_enforcement?: boolean; // 授权范围校验开关（默认开；false=本任务跳过范围拦截）
      worker_count?: number; // 任务级 Worker 并发（0=跟随全局，1..50）；运行中修改实时生效
      executor_node_id?: number; // 任务级远程执行节点；0=中心本地
    },
  ) => patch<Task>(`/tasks/${id}`, input),
  renameTask: (id: string, name: string) => patch<Task>(`/tasks/${id}`, { name }),
  pinTask: (id: string, pinned: boolean) => patch<Task>(`/tasks/${id}`, { pinned }),
  // 任务级一次性定时开/关（类似空调的定时）：
  // 传 action='' 清除；否则按 after_seconds 相对当前时间设定。
  getTaskTimer: (id: string) => get<TaskTimer>(`/tasks/${id}/timer`),
  setTaskTimer: (id: string, input: { action: "pause" | "resume" | ""; after_seconds?: number }) =>
    put<TaskTimer>(`/tasks/${id}/timer`, input),
  // 目标/约束/策略 × 意图 的三视图聚合（只含真实关联 + 可计算状态）。
  policyView: (id: string) => get<PolicyView>(`/tasks/${id}/policy-view`),
  // 探索策略：「深度优先 vs 广度覆盖」的仲裁档位 + 可调阈值。
  getExplorationPolicy: (id: string) => get<ExplorationPolicyConfig>(`/tasks/${id}/exploration-policy`),
  setExplorationPolicy: (id: string, input: { policy: ExplorationPolicy; override: PolicyThresholds }) =>
    put<ExplorationPolicyConfig>(`/tasks/${id}/exploration-policy`, input),
  // 停滞反思：长时间无产出时插入一次元认知自查。0/空 = 用默认值。
  getStallPolicy: (id: string) => get<StallPolicyConfig>(`/tasks/${id}/stall-policy`),
  setStallPolicy: (id: string, input: { mode: string; min_minutes: number; min_rounds: number }) =>
    put<StallPolicyConfig>(`/tasks/${id}/stall-policy`, input),
  createTaskCategory: (name: string) => post<TaskCategory>("/task-categories", { name }),
  executionNodes: () => get<{ nodes: ExecutionNode[] }>("/execution-nodes").then((r) => arr(r.nodes)),
  createExecutionNodeEnrollment: (input: { name?: string; labels?: string[] }) =>
    post<ExecutionNodeEnrollment>("/execution-nodes/enrollments", { name: input.name ?? "", labels: input.labels ?? [] }),
  revokeExecutionNode: (id: number) => del<{ ok: boolean }>(`/execution-nodes/${id}`),
  renameTaskCategory: (
    id: number,
    input:
      | string
      | {
          name?: string;
          default_review_enabled?: boolean;
          default_planner_template_id?: number;
          default_worker_template_id?: number;
          asset_mode?: string;
          default_description?: string;
          seed_first_intent?: boolean;
          seed_executor?: string;
        },
  ) =>
    // 【增强·P-REVIEW·D12】兼容字符串（仅改名）与对象（改名+预设包，m04039）
    patch<TaskCategory>(`/task-categories/${id}`, typeof input === "string" ? { name: input } : input),
  deleteTaskCategory: (id: number) => del<{ deleted: number }>(`/task-categories/${id}`),
  updateTaskCategory: (taskId: string, categoryId?: number) =>
    patch<Task>(`/tasks/${taskId}/category`, { category_id: categoryId ?? null }),
  // categoryId 省略/undefined = 移出分类（后端收到 null）
  updateTasksCategory: (taskIds: string[], categoryId?: number) =>
    post<{ items: BatchCategoryItem[]; category: TaskCategory | null }>("/tasks/category/batch", {
      task_ids: taskIds,
      category_id: categoryId ?? null,
    }),
  taskTemplates: () => get<{ templates: TaskTemplate[] }>("/task-templates").then((r) => arr(r.templates)),
  createTaskTemplate: (
    input: Pick<TaskTemplate, "name" | "description" | "goal" | "category_id" | "intercept_rules">,
  ) => post<TaskTemplate>("/task-templates", input),
  updateTaskTemplate: (
    id: number,
    input: Partial<Pick<TaskTemplate, "name" | "description" | "goal" | "category_id" | "intercept_rules">>,
  ) => patch<TaskTemplate>(`/task-templates/${id}`, input),
  deleteTaskTemplate: (id: number) => del<{ deleted: number }>(`/task-templates/${id}`),
  // 【增强·P-TPL·U1】起 —— planner 模板库六封装（03 册 S11 五端点 + S11-v 试渲染干跑）
  plannerTemplates: () => get<{ templates: PlannerTemplate[] }>("/planner-templates").then((r) => arr(r.templates)),
  createPlannerTemplate: (input: { name: string; body: string }) => post<PlannerTemplate>("/planner-templates", input),
  updatePlannerTemplate: (id: number, input: { name?: string; body?: string }) =>
    patch<PlannerTemplate>(`/planner-templates/${id}`, input),
  deletePlannerTemplate: (id: number) => del<{ deleted: number }>(`/planner-templates/${id}`),
  setDefaultPlannerTemplate: (id: number) => post<PlannerTemplate>(`/planner-templates/${id}/default`, {}),
  validatePlannerTemplate: (body: string) => post<{ ok: boolean }>("/planner-templates/validate", { body }),
  workerTemplates: () => get<{ templates: WorkerTemplate[] }>("/worker-templates").then((r) => arr(r.templates)),
  createWorkerTemplate: (input: { name: string; body: string }) => post<WorkerTemplate>("/worker-templates", input),
  updateWorkerTemplate: (id: number, input: { name?: string; body?: string }) =>
    patch<WorkerTemplate>(`/worker-templates/${id}`, input),
  deleteWorkerTemplate: (id: number) => del<{ deleted: number }>(`/worker-templates/${id}`),
  setDefaultWorkerTemplate: (id: number) => post<WorkerTemplate>(`/worker-templates/${id}/default`, {}),
  validateWorkerTemplate: (body: string) => post<{ ok: boolean }>("/worker-templates/validate", { body }),
  // 【增强·P-TPL·U1】止
  updateTaskLLMProfiles: (id: string, llmProfileIds: number[], activeLLMProfileId?: number) =>
    put<{
      id: string;
      llm_profile_ids: number[];
      active_llm_profile_id?: number;
      llm_failover_state: string;
      reopened_intents: number;
      switch_event?: Activity;
    }>(`/tasks/${id}/llm`, {
      llm_profile_ids: llmProfileIds,
      active_llm_profile_id: activeLLMProfileId ?? null,
    }),
  deleteTask: (id: string, options: DeleteTaskOptions) => del<DeleteTaskResult>(`/tasks/${id}`, options),
  // continue = 「继续扫描」：把已完成/失败/超时的任务重新 admit 回运行态。
  // 与 resume 的区别：resume 只接受已暂停的任务（撤销暂停），continue 面向终态任务。
  controlTask: (id: string, action: "pause" | "resume" | "continue") =>
    post<{ id: string; paused: boolean; queued: boolean; status: string }>(`/tasks/${id}/control`, { action }),
  controlTasksBatch: (taskIds: string[], action: "pause" | "resume") =>
    post<{ items: BatchControlItem[] }>("/tasks/control/batch", { task_ids: taskIds, action }),
  taskArchives: (input?: { page?: number; size?: number; q?: string; state?: string }) => {
    const query = new URLSearchParams();
    query.set("page", String(input?.page ?? 1));
    query.set("size", String(input?.size ?? 20));
    if (input?.q) query.set("q", input.q);
    if (input?.state) query.set("state", input.state);
    return get<TaskArchivePage>(`/task-archives?${query.toString()}`).then((response) => ({
      ...response,
      items: arr(response.items),
    }));
  },
  taskArchive: (id: number) => get<TaskArchive>(`/task-archives/${id}`),
  archiveTask: (id: string) => post<TaskArchive>(`/tasks/${id}/archive`),
  archiveTasks: (taskIds: string[]) =>
    post<{ items: ArchiveBatchItem[] }>("/tasks/archive/batch", { task_ids: taskIds }),
  restoreTaskArchive: (id: number) => post<TaskArchive>(`/task-archives/${id}/restore`),
  restoreTaskArchives: (archiveIds: number[]) =>
    post<{ items: ArchiveBatchItem[] }>("/task-archives/restore/batch", { archive_ids: archiveIds }),
  deleteTaskArchive: (id: number) => del<TaskArchive>(`/task-archives/${id}`),
  deleteTaskArchives: (archiveIds: number[]) =>
    post<{ items: ArchiveBatchItem[] }>("/task-archives/delete/batch", { archive_ids: archiveIds }),
  controlIntent: (
    taskId: string,
    intentId: string,
    action: "pause" | "resume" | "cancel",
    reason?: string,
    // cancel 专用:soft(默认,假删除,意图置 deleted + 记删除原因)| hard(真删除,级联移除独占子孙)。
    mode?: "soft" | "hard",
  ) =>
    post<{
      id: number;
      state: "paused" | "open" | "deleted" | "";
      deleted?: { intents: number; facts: number; findings: number; activities: number };
    }>(`/tasks/${taskId}/intents/${intentId}/control`, { action, reason: reason ?? "", mode: mode ?? "soft" }),
  sendWorkerMessage: (taskId: string, intentId: string, message: string, requestId: string) =>
    post<{
      id: number;
      state: "running";
      accepted: true;
      request_id: string;
    }>(`/tasks/${taskId}/intents/${intentId}/messages`, { message, request_id: requestId }),
  taskLLMResolution: (id: string) => get<TaskLLMResolutions>(`/tasks/${id}/llm/resolution`),
  // 重跑一条没跑成功的意图(blocked/exhausted/stopped)：置回 open，worker 会重新认领、从头再跑。
  rerunIntent: (taskId: string, intentId: string) =>
    post<{ id: string; reopened: number }>(`/tasks/${taskId}/intents/${intentId}/rerun`),
  // 批量重跑本任务全部 blocked 意图（一次网络/LLM 断连导致多条 blocked 时一键全部重试）。
  rerunBlocked: (taskId: string) => post<{ id: string; reopened: number }>(`/tasks/${taskId}/intents/rerun-blocked`),
  setActive: (id: string) => post<{ active: string }>("/active", { id }),
  // ---- stats ----
  stats: (task?: string) => get<Stats>(`/stats${tq(task)}`),
  // 资产测试覆盖度(粗估，供参考)：范围内资产被 fact 碰过的占比 + 按类型的 总数/已测。
  taskCoverage: (id: string) =>
    get<{
      enabled: boolean; // 资产覆盖度功能是否开启；false 时其余字段为零值
      scope_rows: number;
      denominator: number;
      tested: number;
      pct: number | null;
      by_type: { type: string; total: number; tested: number }[];
    }>(`/tasks/${id}/coverage`),
  // 资产覆盖图：范围内全部资产 + 连接用的根域名/公司节点，含 tested/in_scope。
  taskCoverageGraph: (id: string) => get<CoverageGraphData>(`/tasks/${id}/coverage-graph`),
  taskTopology: (id: string) => get<TopologyGraph>(`/tasks/${id}/topology`),
  // 新增节点：{node, first_edge}。first_edge 为 null/留空时后端自动连"发现方式待确认"虚线到入口。
  addTopologyNode: (id: string, node: TopologyNodeInput, firstEdge: TopologyEdgeInput | null) =>
    post<TopologyGraph>(`/tasks/${id}/topology/nodes`, { node, first_edge: firstEdge }),
  patchTopologyNode: (id: string, ip: string, body: TopologyNodePatch) =>
    patch<TopologyGraph>(`/tasks/${id}/topology/nodes/${encodeURIComponent(ip)}`, body),
  deleteTopologyNode: (id: string, ip: string) =>
    del<TopologyGraph>(`/tasks/${id}/topology/nodes/${encodeURIComponent(ip)}`),
  addTopologyEdge: (id: string, edge: TopologyEdgeInput) => post<TopologyGraph>(`/tasks/${id}/topology/edges`, edge),
  patchTopologyEdge: (id: string, edgeId: number, body: TopologyEdgePatch) =>
    patch<TopologyGraph>(`/tasks/${id}/topology/edges/${edgeId}`, body),
  deleteTopologyEdge: (id: string, edgeId: number) => del<TopologyGraph>(`/tasks/${id}/topology/edges/${edgeId}`),
  addTopologyGroup: (id: string, group: TopologyGroupInput) =>
    post<TopologyGraph>(`/tasks/${id}/topology/groups`, group),
  patchTopologyGroup: (id: string, groupId: number, group: TopologyGroupInput) =>
    patch<TopologyGraph>(`/tasks/${id}/topology/groups/${groupId}`, group),
  deleteTopologyGroup: (id: string, groupId: number) => del<TopologyGraph>(`/tasks/${id}/topology/groups/${groupId}`),
  addTopologyNote: (id: string, nodeIP: string, body: string) =>
    post<TopologyGraph>(`/tasks/${id}/topology/notes`, { node_ip: nodeIP, body }),
  // 一次性种子：从任务资产（内网 IP）生成初始拓扑图，只补不覆盖。
  seedTopology: (id: string) => post<TopologyGraph>(`/tasks/${id}/topology/seed`),
  // 全局 llm_usage 聚合（仪表盘新版 token 视图）：按 profile 总量 + 按天分桶。
  usageStats: (days = 365) => get<UsageStats>(`/tokens/usage?days=${days}`),
  // ---- 目标管理（总览）----
  // 本任务全部目标（text/vulnclass/state）。
  taskGoals: (id: string) =>
    get<{ goals: TaskGoal[] | null }>(`/tasks/${id}/goals`).then((response) => ({ goals: arr(response.goals) })),
  // 人工新增目标：写入图谱并通知 planner、复活任务。
  addGoal: (id: string, text: string, vulnclass?: string) =>
    post<TaskGoal>(`/tasks/${id}/goals`, { text, vulnclass: vulnclass ?? "" }),
  // 人工修改目标文本（及 vulnclass）：通知 planner「由 old 变为 new」、复活任务。
  updateGoal: (id: string, goalId: string, text: string, vulnclass?: string) =>
    patch<TaskGoal>(`/tasks/${id}/goals/${goalId}`, { text, vulnclass: vulnclass ?? "" }),
  // 人工删除目标（硬删除）：通知 planner，删除不复活任务。
  deleteGoal: (id: string, goalId: string) => del<{ ok: boolean }>(`/tasks/${id}/goals/${goalId}`),

  // ---- 操作约束管理（总览）----
  // 本任务全部操作约束（allow/deny）。
  taskConstraints: (id: string) =>
    get<{ constraints: TaskConstraint[] | null }>(`/tasks/${id}/constraints`).then((response) => ({
      constraints: arr(response.constraints),
    })),
  // 新增约束（不通知 planner，下一轮规划自然读到）。
  addConstraint: (id: string, text: string, kind: TaskConstraint["kind"]) =>
    post<TaskConstraint>(`/tasks/${id}/constraints`, { text, kind }),
  // 修改约束（文本 + allow/deny）。
  updateConstraint: (id: string, constraintId: string, text: string, kind: TaskConstraint["kind"]) =>
    patch<TaskConstraint>(`/tasks/${id}/constraints/${constraintId}`, { text, kind }),
  // 删除约束。
  deleteConstraint: (id: string, constraintId: string) =>
    del<{ ok: boolean }>(`/tasks/${id}/constraints/${constraintId}`),

  // ---- 任务级资产拦截/允许规则（总览）----
  taskInterceptRules: (id: string) =>
    get<{ rules: AssetInterceptRule[] | null }>(`/tasks/${id}/intercept-rules`).then((r) => arr(r.rules)),
  createTaskInterceptRule: (id: string, rule: AssetInterceptRuleInput) =>
    post<AssetInterceptRule>(`/tasks/${id}/intercept-rules`, rule),
  updateTaskInterceptRule: (id: string, ruleId: number, rule: AssetInterceptRuleInput) =>
    put<AssetInterceptRule>(`/tasks/${id}/intercept-rules/${ruleId}`, rule),
  deleteTaskInterceptRule: (id: string, ruleId: number) =>
    del<{ deleted: boolean }>(`/tasks/${id}/intercept-rules/${ruleId}`),
  toggleTaskInterceptRule: (id: string, ruleId: number, enabled: boolean) =>
    post<{ ok: boolean; enabled: boolean }>(`/tasks/${id}/intercept-rules/${ruleId}/toggle`, { enabled }),

  // 本任务测试范围列表（含继承自来源任务的范围）。
  taskScope: (id: string) => get<{ scope: TaskScopeRow[] }>(`/tasks/${id}/scope`),
  // 手动新增一条测试范围（kind=company/root_domain/subdomain/ip/cidr）。
  addTaskScope: (id: string, kind: string, value: string, reason?: string) =>
    post<TaskScopeRow>(`/tasks/${id}/scope`, { kind, value, reason }),
  // 删除本任务的一条测试范围。
  deleteTaskScope: (id: string, scopeId: number) => del<{ ok: boolean }>(`/tasks/${id}/scope/${scopeId}`),
  // 某资产在本任务里关联的意图 / 事实 / 发现（覆盖图节点抽屉用）。
  taskAssetRefs: (id: string, assetId: number) => get<CoverageAssetRefs>(`/tasks/${id}/asset-refs?asset_id=${assetId}`),

  taskFiles: (id: string, path = "") => get<TaskFileListing>(`/tasks/${id}/files?path=${encodeURIComponent(path)}`),
  taskFilesAll: (id: string) => get<TaskFileListing>(`/tasks/${id}/files/all`),
  taskFileRead: (id: string, path: string) =>
    get<WorkspaceFile>(`/tasks/${id}/files/read?path=${encodeURIComponent(path)}`),
  taskFilePreview: (id: string, path: string) =>
    `/api/tasks/${id}/files/preview?path=${encodeURIComponent(path)}`,
  taskFileDownload: async (id: string, path: string, archive = false) => {
    const action = archive ? "archive" : "download";
    const r = await authFetch(`/api/tasks/${id}/files/${action}?path=${encodeURIComponent(path)}`);
    const blob = await r.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = archive ? `${path.split("/").pop() || `task-${id}`}.zip` : path.split("/").pop() || "download";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  },

  // ---- workspace file manager (workDir) ----
  workspaceList: (path = "") => get<WorkspaceListing>(`/workspace/list?path=${encodeURIComponent(path)}`),
  workspaceRead: (path: string) => get<WorkspaceFile>(`/workspace/read?path=${encodeURIComponent(path)}`),
  workspaceWrite: (path: string, content: string) =>
    post<{ ok: boolean; path: string }>(`/workspace/write`, { path, content }),
  workspaceMkdir: (path: string) => post<{ ok: boolean; path: string }>(`/workspace/mkdir`, { path }),
  workspaceDelete: (path: string) => del<{ ok: boolean }>(`/workspace/delete?path=${encodeURIComponent(path)}`),
  workspaceUpload: async (dir: string, files: File[]) => {
    if (MOCK) return { uploaded: files.length };
    const fd = new FormData();
    for (const f of files) fd.append("file", f);
    return uploadForm<{ uploaded: number }>(`/api/workspace/upload?path=${encodeURIComponent(dir)}`, fd);
  },
  workspaceDownload: async (path: string) => {
    let blob: Blob;
    if (MOCK) {
      blob = new Blob([`（demo）${path} 的下载内容示例。`], { type: "text/plain" });
    } else {
      // 走 authFetch：401 时清 token 跳登录页，错误消息取后端的可读文案。
      const r = await authFetch(`/api/workspace/download?path=${encodeURIComponent(path)}`);
      blob = await r.blob();
    }
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = path.split("/").pop() || "download";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  },

  // ---- assets ----
  // Server-side paginated: pass limit/offset, get back the page + full match total.
  assets: (type = "", limit = 50, offset = 0, sort = "", order = "") => {
    const p = new URLSearchParams({ type, limit: String(limit), offset: String(offset) });
    if (sort) p.set("sort", sort);
    if (order) p.set("order", order);
    return get<{ count: number; total: number; assets: Asset[] }>(`/assets?${p.toString()}`).then((r) => ({
      assets: r?.assets ?? [],
      total: r?.total ?? r?.count ?? 0,
    }));
  },
  // 自由文本搜索资产（跨类型）。⌘K 用；比 DSL 简单，后端 ILIKE 匹配域名/IP/URL/应用名。
  searchAssetText: (q: string, type = "", limit = 8, offset = 0, sort = "", order = "") => {
    const p = new URLSearchParams({ q, type, limit: String(limit), offset: String(offset) });
    if (sort) p.set("sort", sort);
    if (order) p.set("order", order);
    return get<{ count: number; total: number; assets: Asset[] }>(`/assets?${p.toString()}`).then((r) => ({
      assets: r?.assets ?? [],
      total: r?.total ?? r?.count ?? 0,
    }));
  },
  hostAssets: (dsl = "", companyID = "", limit = 50, offset = 0) => {
    const p = new URLSearchParams({ type: "host", limit: String(limit), offset: String(offset) });
    if (dsl) p.set("dsl", dsl);
    if (companyID) p.set("company_id", companyID);
    return get<{ count: number; total: number; hosts: AssetHostRow[] }>(`/assets?${p.toString()}`).then((r) => ({
      hosts: r?.hosts ?? [],
      total: r?.total ?? r?.count ?? 0,
    }));
  },
  searchAssets: (dsl: string, type = "", limit = 50, offset = 0, sort = "", order = "") => {
    const p = new URLSearchParams({ dsl, type, limit: String(limit), offset: String(offset) });
    if (sort) p.set("sort", sort);
    if (order) p.set("order", order);
    return get<{ count: number; total: number; assets: Asset[] }>(`/assets?${p.toString()}`).then((r) => ({
      assets: r?.assets ?? [],
      total: r?.total ?? r?.count ?? 0,
    }));
  },
  // assetNeighbors 返回单个资产的图谱上下级：域名 → IP → 服务 → 端点。
  // 用于资产详情的「关系」视图，替代前端按字符串拼父子关系。
  assetNeighbors: (id: number | string, depth = 2) =>
    get<{
      id: number;
      descendants: { id: number; type: string; label: string; rel: string; depth: number; parent_id: number }[];
      descendant_count: number;
      parents: { id: number; type: string; label: string; rel: string }[];
    }>(`/assets/${encodeURIComponent(String(id))}/neighbors?depth=${depth}`),
  assetCounts: (taskId = "") =>
    get<Record<string, number>>(`/assets/counts${taskId ? `?task_id=${encodeURIComponent(taskId)}` : ""}`),
  // 站点图标：后台主动抓取 + 按 host 读取缓存图片。
  assetIcons: () =>
    get<{ items: AssetIconItem[]; scanning: boolean }>("/asset-icons").then((r) => ({
      items: arr(r.items),
      scanning: !!r.scanning,
    })),
  scanAssetIcons: () => post<{ started: boolean; reason?: string }>("/asset-icons/scan", {}),
  assetIconUrl: (host: string, fetchedAt = "") =>
    `/api/asset-icons/${encodeURIComponent(host)}${fetchedAt ? `?v=${encodeURIComponent(fetchedAt)}` : ""}`,
  // assetIds 返回当前筛选命中的全部资产 id（不分页），供「全选全部筛选结果」使用。
  // 资产列表是服务端分页，表头勾选框只能覆盖当前页；跨页批量删除需要全量 id。
  assetIds: (opts: { type?: string; dsl?: string; companyId?: string; taskId?: string } = {}) => {
    const p = new URLSearchParams();
    if (opts.type) p.set("type", opts.type);
    if (opts.dsl) p.set("dsl", opts.dsl);
    if (opts.companyId) p.set("company_id", opts.companyId);
    if (opts.taskId) p.set("task_id", opts.taskId);
    const qs = p.toString();
    return get<{ ids: number[]; labels: Record<string, string>; total: number }>(`/assets/ids${qs ? `?${qs}` : ""}`);
  },
  deleteAssets: (ids: number[]) =>
    http<{ deleted: number }>("/assets", { method: "DELETE", body: JSON.stringify({ ids }) }),
  // task-scoped view of the same endpoint — server-side paginated like `assets`
  taskAssets: (taskId: string, type = "", limit = 50, offset = 0) =>
    get<{ count: number; total: number; assets: Asset[] }>(
      `/assets?task_id=${encodeURIComponent(taskId)}&type=${encodeURIComponent(type)}&limit=${limit}&offset=${offset}`,
    ).then((r) => ({ assets: r?.assets ?? [], total: r?.total ?? r?.count ?? 0 })),
  // DSL search scoped to a task — the backend forces the task_id filter, so it
  // always stays within that task's assets (same DSL grammar as `searchAssets`).
  searchTaskAssets: (taskId: string, dsl: string, type = "", limit = 50, offset = 0) =>
    get<{ count: number; total: number; assets: Asset[] }>(
      `/assets?task_id=${encodeURIComponent(taskId)}&dsl=${encodeURIComponent(dsl)}&type=${encodeURIComponent(type)}&limit=${limit}&offset=${offset}`,
    ).then((r) => ({ assets: r?.assets ?? [], total: r?.total ?? r?.count ?? 0 })),
  registerTaskAssetScopes: (taskId: string, scope: CompanyScopeRule[]) =>
    post<TaskAssetScopeMutation>(`/tasks/${taskId}/assets`, { scope }),
  detachTaskAsset: (taskId: string, assetId: number) => del<{ detached: number }>(`/tasks/${taskId}/assets/${assetId}`),
  taskIntentAssets: (taskId: string) =>
    get<{ assets: IntentAsset[] }>(`/tasks/${taskId}/intent-assets`).then((r) => arr(r.assets)),

  // ---- companies (企业 + 资产范围；归属唯一来源) ----
  companies: () => get<Company[]>("/companies").then(arr),
  companiesPage: (opts?: { page?: number; limit?: number; q?: string }) => {
    const p = new URLSearchParams();
    p.set("page", String(opts?.page ?? 1));
    p.set("limit", String(opts?.limit ?? 50));
    if (opts?.q?.trim()) p.set("q", opts.q.trim());
    return get<{
      items?: Company[];
      companies?: Company[];
      total?: number;
      page?: number;
      page_size?: number;
      has_more?: boolean;
    }>(`/companies?${p.toString()}`).then((r) => {
      const list = arr(r.items ?? r.companies);
      return {
        items: list,
        companies: list,
        total: r.total ?? list.length,
        page: r.page ?? opts?.page ?? 1,
        page_size: r.page_size ?? opts?.limit ?? list.length,
        has_more: r.has_more ?? false,
      };
    });
  },
  createCompany: (name: string, scope: CompanyScopeRule[]) =>
    post<{ id: number; created: boolean; scope_added?: number; scope_invalid?: number; scope_errors?: string[] }>(
      "/companies",
      {
        name,
        scope,
      },
    ),
  addCompanyScope: (id: number, scope: CompanyScopeRule[], reason = "") =>
    post<CompanyScopeMutation>(`/companies/${id}/scope`, {
      scope,
      reason,
    }),
  updateCompanyScope: (id: number, scope: CompanyScopeRule[], reason = "") =>
    post<CompanyScopeMutation>(`/companies/${id}/scope`, {
      scope,
      reason,
      reset: true,
    }),
  deleteCompany: (id: number, deleteAssets = false) =>
    http<{ deleted: number; assets_deleted: number }>(`/companies/${id}`, {
      method: "DELETE",
      body: JSON.stringify({ delete_assets: deleteAssets }),
    }),

  // ---- exploration (per task) ----
  frontier: (task?: string) => get<TaskNode[]>(`/exploration/frontier${tq(task)}`).then(arr),
  findings: (task?: string) => get<Finding[]>(`/exploration/findings${tq(task)}`).then(arr),
  findingsPage: (q: FindingQuery) => {
    const p = findingFilterParams(q);
    p.set("page", String(q.page));
    p.set("limit", String(q.pageSize));
    return get<FindingsPage>(`/exploration/findings?${p.toString()}`);
  },
  findingGroups: (q: FindingQuery) => {
    const p = findingFilterParams(q);
    p.set("page", String(q.page));
    p.set("limit", String(q.pageSize));
    return get<FindingGroupsPage>(`/exploration/findings/groups?${p.toString()}`);
  },
  // findingAssetTree 取「按资产」视图的左侧树:只含有发现的资产及其祖先,
  // 节点带子树聚合计数。不分页——树是导航结构,一次取完。
  findingAssetTree: (q: Omit<FindingQuery, "page" | "pageSize">) =>
    get<FindingAssetTree>(`/exploration/findings/asset-tree?${findingFilterParams(q).toString()}`),
  findingStats: (q: Omit<FindingQuery, "page" | "pageSize"> = {}) =>
    get<FindingStats>(`/exploration/findings/stats?${findingFilterParams(q).toString()}`),
  // exportFindings 触发发现页导出并下载文件。scope=selected 时传 ids(finding_id 列表);
  // scope=filtered 时传当前筛选(沿用 FindingQuery 的筛选字段);scope=all 忽略筛选。
  exportFindings: async (opts: {
    format: "md-single" | "md-zip" | "csv" | "json";
    scope: "filtered" | "all" | "selected";
    filters?: Omit<FindingQuery, "page" | "pageSize">;
    ids?: string[];
    includeOriginals?: boolean;
    consolidated?: boolean;
  }) => {
    const p = new URLSearchParams({ format: opts.format, scope: opts.scope });
    // mode=consolidated 走案例聚合导出；include_originals 同时带上原始发现。
    p.set("mode", opts.consolidated === false ? "raw" : "consolidated");
    p.set("include_originals", String(opts.includeOriginals ?? false));
    if (opts.scope === "selected") {
      p.set("ids", (opts.ids ?? []).join(","));
    } else if (opts.scope === "filtered" && opts.filters) {
      for (const [k, v] of findingFilterParams(opts.filters)) p.set(k, v);
    }
    const token = getToken();
    const r = await authFetch(`/api/exploration/findings/export?${p.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await r.blob();
    // 文件名优先取后端 Content-Disposition,取不到则用默认名。
    const disp = r.headers.get("Content-Disposition") ?? "";
    const m = disp.match(/filename="?([^"]+)"?/);
    const filename = m?.[1] ?? `findings-export`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  getFinding: (id: string, contextTaskId?: string) =>
    get<Finding>(
      `/exploration/findings/${id}${contextTaskId ? `?context_task=${encodeURIComponent(contextTaskId)}` : ""}`,
    ),
  findingTraffic: (id: string, contextTask?: string) =>
    get<FindingTraffic>(
      `/exploration/findings/${id}/traffic${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
    ),
  bindFindingTraffic: (id: string, traffic_refs: TrafficEvidenceRef[], contextTask?: string) =>
    post<FindingTraffic>(
      `/exploration/findings/${id}/traffic${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
      { traffic_refs },
    ),
  editFindingTraffic: (
    id: string,
    bindingId: string,
    version: number,
    fields: { role: TrafficEvidenceRole; note: string },
    contextTask?: string,
  ) =>
    patch<FindingTraffic>(
      `/exploration/findings/${id}/traffic/${bindingId}${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
      { version, ...fields },
    ),
  removeFindingTraffic: (id: string, bindingId: string, version: number, contextTask?: string) =>
    del<FindingTraffic>(
      `/exploration/findings/${id}/traffic/${bindingId}${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
      { version },
    ),
  orderFindingTraffic: (id: string, binding_ids: string[], version: number, contextTask?: string) =>
    http<FindingTraffic>(
      `/exploration/findings/${id}/traffic/order${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
      { method: "PUT", body: JSON.stringify({ binding_ids, version }) },
    ),
  findingTrafficDetail: (id: string, bindingId: string, contextTask?: string) =>
    get<FindingTrafficDetail>(
      `/exploration/findings/${id}/traffic/${bindingId}${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
    ),
  findingTrafficBody: (
    id: string,
    bindingId: string,
    side: "request" | "response",
    offset: number,
    contextTask?: string,
  ) =>
    get<EvidenceBodyPreview>(
      `/exploration/findings/${id}/traffic/${bindingId}/body?side=${side}&offset=${offset}${contextTask ? `&context_task=${encodeURIComponent(contextTask)}` : ""}`,
    ),
  downloadFindingTrafficBody: async (
    id: string,
    bindingId: string,
    side: "request" | "response",
    contextTask?: string,
  ) => {
    const response = await authFetch(
      `/api/exploration/findings/${id}/traffic/${bindingId}/body?side=${side}&download=1${contextTask ? `&context_task=${encodeURIComponent(contextTask)}` : ""}`,
    );
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `evidence-${bindingId}-${side}.bin`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  // 漏洞链路:该漏洞节点回溯到任务初始节点的子图(节点 + 关系)。
  findingLineage: (id: string) => get<{ nodes: TaskNode[]; edges: Edge[] }>(`/exploration/findings/${id}/lineage`),
  setFindingStatus: (id: string, status: FindingStatus) => patch<Finding>(`/exploration/findings/${id}`, { status }),
  setFindingSeverity: (id: string, severity: Severity) => patch<Finding>(`/exploration/findings/${id}`, { severity }),
  // 保存漏洞的可编辑字段(列表行内编辑与详情页编辑/备注共用),只传出现的字段。
  updateFinding: (
    id: string,
    fields: {
      name?: string;
      vulnclass?: string;
      severity?: Severity;
      status?: FindingStatus;
      summary?: string;
      evidence?: string;
      report?: string;
      remark?: string;
    },
  ) => patch<Finding>(`/exploration/findings/${id}`, fields),
  // 删除漏洞:移除 findings 记录 + 来源探索节点(从发现列表/任务发现 Tab/探索图一并消失)。
  deleteFinding: (id: string) => del<{ deleted: boolean; id: number }>(`/exploration/findings/${id}`),
  findingRetests: (id: string) =>
    get<{ retests: FindingRetest[] }>(`/exploration/findings/${encodeURIComponent(id)}/retests`).then((r) =>
      arr(r.retests),
    ),
  activeFindingRetests: () =>
    get<{ retests: ActiveFindingRetest[] }>("/exploration/findings/retests/active").then((r) => arr(r.retests)),
  // 攻击现场还原：读取最近一次（含报告）/ 发起一次（有进行中则复用）。
  findingForensics: (id: string) =>
    get<{ forensics: FindingForensics | null }>(`/exploration/findings/${encodeURIComponent(id)}/forensics`).then(
      (r) => r.forensics ?? null,
    ),
  // 细化攻击链路：节点 + 每个节点上的命令/输出（与 /lineage 的纯拓扑互补）。
  findingChainDetail: (id: string) =>
    get<{ steps: ChainStep[] }>(`/exploration/findings/${encodeURIComponent(id)}/chain`).then((r) => arr(r.steps)),
  // 还原会话的执行活动（增量）：前端实时处理流用。
  findingForensicsActivities: (id: string, since = 0, limit = 300) =>
    get<{ items: Activity[]; cursor: number; status: string }>(
      `/exploration/findings/${encodeURIComponent(id)}/forensics/activities?since=${since}&limit=${limit}`,
    ).then((r) => ({ items: arr(r.items), cursor: r.cursor ?? 0, status: r.status ?? "" })),
  startFindingForensics: (id: string, notes = "") =>
    post<{ forensics: FindingForensics; created: boolean }>(
      `/exploration/findings/${encodeURIComponent(id)}/forensics`,
      { notes },
    ),
  startFindingRetest: (id: string, notes: string) =>
    post<{ retest: FindingRetest; created: boolean }>(`/exploration/findings/${encodeURIComponent(id)}/retests`, {
      notes,
    }),
  // 复测态势：与列表共用 findingFilterParams，切任务/公司时口径一致。
  findingRetestOverview: (q: Omit<FindingQuery, "page" | "pageSize">) =>
    get<FindingRetestOverview>(`/exploration/findings/retests/overview?${findingFilterParams(q).toString()}`),
  // 批量发起复测：后端逐条复用单条发起的前置校验，返回 created/skipped/failed。
  startFindingRetestsBatch: (ids: number[], notes: string) =>
    post<BatchRetestResult>("/exploration/findings/retests/batch", { ids, notes }),

  deepenFinding: (id: string, description: string) =>
    post<FindingDeepenResponse>(`/exploration/findings/${id}/deepen`, { description }),
  intents: (task?: string) => get<TaskNode[]>(`/exploration/intents${tq(task)}`).then(arr),
  tokenStats: (task?: string) =>
    get<{ workers: TokenUsage[]; sessions: SessionTokenUsage[]; total: TokenTotal }>(
      `/exploration/tokens${tq(task)}`,
    ).then((r) => ({
      workers: arr(r.workers),
      sessions: arr(r.sessions),
      total: r.total,
    })),
  conversationTokens: () =>
    get<ConvTokenSummary[]>("/tokens/conversations")
      .then(arr)
      .catch(() => [] as ConvTokenSummary[]),
  explorationGraph: (task?: string) => get<{ nodes: TaskNode[]; edges: Edge[] }>(`/exploration/graph${tq(task)}`),
  // 播报板泳道:一次性拿整段跨度的轻量事件点(不含 payload 正文)+ 密度桶。
  // 与 explorationNodes 分开:那边是分页文本流,这边是画图投影,取舍相反。
  explorationTimeline: (task: string, opts: { kinds?: ExploreKind[] } = {}) => {
    const q = new URLSearchParams();
    if (task) q.set("task", task);
    if (opts.kinds?.length) q.set("kind", opts.kinds.join(","));
    return get<ExplorationTimeline>(`/exploration/timeline?${q.toString()}`).then((r) => ({
      points: arr(r.points),
      buckets: arr(r.buckets),
      counts: r.counts ?? {},
      bucket_seconds: r.bucket_seconds ?? 0,
    }));
  },
  // 播报板:服务端按创建顺序分页的探索节点(默认最新在前)。
  explorationNodes: (task: string, query: ExplorationNodeQuery = {}) => {
    const q = new URLSearchParams();
    if (task) q.set("task", task);
    q.set("page", String(query.page ?? 1));
    q.set("size", String(query.size ?? 20));
    if (query.kinds?.length) q.set("kind", query.kinds.join(","));
    if (query.states?.length) q.set("state", query.states.join(","));
    if (query.q?.trim()) q.set("q", query.q.trim());
    if (query.order === "asc") q.set("order", "asc");
    return get<ExplorationNodePage>(`/exploration/nodes?${q.toString()}`).then((r) => ({
      items: arr(r.items),
      total: r.total ?? 0,
      page: r.page ?? 1,
      size: r.size ?? query.size ?? 20,
      edges: arr(r.edges),
      refs: r.refs ?? {},
      assets: r.assets ?? {},
    }));
  },
  activity: (task?: string, opts?: { intent?: string; since?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (task) q.set("task", task);
    if (opts?.intent) q.set("intent", opts.intent);
    if (opts?.since) q.set("since", String(opts.since));
    if (opts?.limit) q.set("limit", String(opts.limit));
    return get<{ items: Activity[]; cursor: number }>(`/exploration/activity?${q.toString()}`).then((r) => ({
      items: arr(r.items),
      cursor: r.cursor ?? 0,
    }));
  },
  activityDetail: (id: number, task?: string) => get<{ detail: string }>(`/exploration/activity/${id}${tq(task)}`),
  // Reverse-paginated session history. session = "main" | "plan" | "intent:<id>".
  // before=0 → latest page; before=<id> → the older page ending before that id.
  // snapshotCursor is the TASK-level max id at query time — open the task SSE at
  // since=snapshotCursor so history (id≤cursor) and the live tail (id>cursor) meet
  // gap-free. hasMore = still-older steps exist (drives scroll-up loading).
  activityHistory: (task: string, session: string, before = 0, limit = 200) => {
    const q = new URLSearchParams({ session, limit: String(limit) });
    if (task) q.set("task", task);
    if (before > 0) q.set("before", String(before));
    return get<{ items: Activity[]; snapshot_cursor: number; earliest_cursor: number; has_more: boolean }>(
      `/exploration/activity/history?${q.toString()}`,
    ).then((r) => ({
      items: arr(r.items),
      snapshotCursor: r.snapshot_cursor ?? 0,
      earliestCursor: r.earliest_cursor ?? 0,
      hasMore: !!r.has_more,
    }));
  },
  // Paged worker (intent) session list — reaches past the legacy fixed 300 cap.
  // before=0 → newest page; before=<id> → older page. has_more = older intents exist.
  intentsPage: (task: string, before = 0, limit = 300) => {
    const q = new URLSearchParams({ limit: String(limit) });
    if (task) q.set("task", task);
    q.set("before", String(before > 0 ? before : 0));
    q.set("page", "1"); // marker so the backend returns the paged {items,has_more} shape
    return get<{ items: TaskNode[]; has_more: boolean }>(`/exploration/intents?${q.toString()}`).then((r) => ({
      items: arr(r.items),
      hasMore: !!r.has_more,
    }));
  },

  // Main-agent conversation segments of a task. Each segment is a resettable session
  // (clean transcript/context) over the same task; `current` is the writable one.
  mainSessions: (task: string) =>
    get<{ sessions: { seq: number; created_at: string }[]; current: number }>(
      `/exploration/main-sessions${tq(task)}`,
    ).then((r) => ({ sessions: arr(r.sessions), current: r.current ?? 0 })),
  // Start a fresh main-agent session segment (does not touch the task's graph/assets/goal).
  newMainSession: (task: string) =>
    post<{ seq: number; created_at: string; current: number }>(`/exploration/main-session/new${tq(task)}`),

  // ---- traffic / audit / report / chat ----
  audit: (task?: string) => get<Audit>(`/audit${tq(task)}`),
  auditLogs: (
    opts: { category?: string; action?: string; result?: string; q?: string; page?: number; limit?: number } = {},
  ) =>
    get<AuditLogPage>(
      // 「all」是前端表示「不筛选」的哨兵值，后端把它当真实值查会永远为空
      // （audit_logs.category 里没有值为 'all' 的行）。这里统一退回空串。
      // 实测踩到：审计页一直显示「暂无数据 0 条」，而库里其实有 177 条。
      `/audit/logs?category=${encodeURIComponent(normAll(opts.category))}` +
        `&action=${encodeURIComponent(normAll(opts.action))}` +
        `&result=${encodeURIComponent(normAll(opts.result))}` +
        `&q=${encodeURIComponent(opts.q ?? "")}` +
        `&limit=${opts.limit ?? 50}` +
        `&offset=${((opts.page ?? 1) - 1) * (opts.limit ?? 50)}`,
    ),
  traffic: (
    page = 0,
    size = 100,
    host = "",
    method = "",
    q = "",
    opts: {
      taskId?: string;
      body?: string;
      path?: string;
      status?: string;
      respMin?: string;
      respMax?: string;
      sort?: string;
      order?: string;
    } = {},
  ) =>
    get<TrafficResp>(
      `/traffic?page=${page}&size=${size}` +
        (opts.taskId ? `&task_id=${encodeURIComponent(opts.taskId)}` : "") +
        (host ? `&host=${encodeURIComponent(host)}` : "") +
        (method && method !== "all" ? `&method=${encodeURIComponent(method)}` : "") +
        (q ? `&q=${encodeURIComponent(q)}` : "") +
        (opts.body ? `&body=${encodeURIComponent(opts.body)}` : "") +
        (opts.path ? `&path=${encodeURIComponent(opts.path)}` : "") +
        (opts.status && opts.status !== "all" ? `&status=${encodeURIComponent(opts.status)}` : "") +
        (opts.respMin ? `&resp_min=${encodeURIComponent(opts.respMin)}` : "") +
        (opts.respMax ? `&resp_max=${encodeURIComponent(opts.respMax)}` : "") +
        (opts.sort ? `&sort=${encodeURIComponent(opts.sort)}` : "") +
        (opts.order ? `&order=${encodeURIComponent(opts.order)}` : ""),
    ),
  // trafficIds 返回当前筛选命中的全部流量 id（不分页），供「全选全部筛选结果」
  // 使用。流量列表是服务端分页，表头勾选框只能覆盖当前页。
  trafficIds: (
    opts: {
      host?: string;
      method?: string;
      q?: string;
      body?: string;
      path?: string;
      status?: string;
      respMin?: string;
      respMax?: string;
      taskId?: string;
    } = {},
  ) => {
    const p = new URLSearchParams();
    if (opts.host) p.set("host", opts.host);
    if (opts.method && opts.method !== "all") p.set("method", opts.method);
    if (opts.q) p.set("q", opts.q);
    if (opts.body) p.set("body", opts.body);
    if (opts.path) p.set("path", opts.path);
    if (opts.status && opts.status !== "all") p.set("status", opts.status);
    if (opts.respMin) p.set("resp_min", opts.respMin);
    if (opts.respMax) p.set("resp_max", opts.respMax);
    if (opts.taskId) p.set("task_id", opts.taskId);
    const qs = p.toString();
    return get<{ ids: TrafficExchange[]; total: number }>(`/traffic/ids${qs ? `?${qs}` : ""}`);
  },
  trafficExchange: (id: string) => get<TrafficDetail>(`/traffic/exchange?id=${encodeURIComponent(id)}`),
  trafficHosts: () => get<{ hosts: TrafficHost[] }>(`/traffic/hosts`),
  trafficDeleteHost: (host: string) => del<{ deleted: number }>(`/traffic?host=${encodeURIComponent(host)}`),
  trafficDeleteHosts: (hosts: string[]) => del<{ deleted: number }>(`/traffic/hosts`, { hosts }),
  // Purges every exchange and compacts the index; `reclaimed` is the bytes of
  // index handed back to the filesystem. Evidence bound to findings is kept.
  trafficDeleteAll: () => del<{ deleted: number; reclaimed: number }>(`/traffic/all`),

  // ---- 扩展能力 ----
  schedules: () => get<{ schedules: TaskSchedule[] }>("/schedules").then((r) => arr(r.schedules)),
  schedulesPage: (opts?: { page?: number; limit?: number; q?: string }) => {
    const p = new URLSearchParams();
    if (opts?.page != null) p.set("page", String(opts.page));
    if (opts?.limit != null) p.set("limit", String(opts.limit));
    if (opts?.q?.trim()) p.set("q", opts.q.trim());
    const qs = p.toString();
    return get<{
      schedules: TaskSchedule[];
      total?: number;
      page?: number;
      page_size?: number;
      has_more?: boolean;
      server_time?: string;
      server_timezone?: string;
      server_utc_offset_minutes?: number;
    }>(`/schedules${qs ? `?${qs}` : ""}`).then((r) => {
      const list = arr(r.schedules);
      return {
        schedules: list,
        total: r.total ?? list.length,
        page: r.page ?? opts?.page ?? 1,
        page_size: r.page_size ?? opts?.limit ?? list.length,
        has_more: r.has_more ?? false,
        server_time: r.server_time,
        server_timezone: r.server_timezone,
        server_utc_offset_minutes: r.server_utc_offset_minutes,
      };
    });
  },
  renameSchedule: (id: number, name: string) => patch<TaskSchedule>(`/schedules/${id}/metadata`, { name }),
  createSchedule: (input: ScheduleInput) => post<TaskSchedule>("/schedules", schedulePayload(input)),
  updateSchedule: (id: number, input: ScheduleInput) => patch<TaskSchedule>(`/schedules/${id}`, schedulePayload(input)),
  deleteSchedule: (id: number) => del<{ ok: boolean }>(`/schedules/${id}`),
  pauseSchedule: (id: number) => post<{ ok: boolean }>(`/schedules/${id}/pause`, {}),
  updateScheduleRemark: (id: number, remark: string) => patch<TaskSchedule>(`/schedules/${id}/remark`, { remark }),
  schedule: (id: number) => get<TaskSchedule>(`/schedules/${id}`),
  resumeSchedule: (id: number) => post<{ ok: boolean }>(`/schedules/${id}/resume`, {}),
  runScheduleNow: (id: number) =>
    post<{ ok: boolean; started: number; errors?: string[] }>(`/schedules/${id}/run-now`, {}),
  // findingIds 返回当前筛选命中的全部 finding id（不分页），供「全选全部页」使用：
  // 前端只拿到 id 列表塞进勾选集，导出时走 scope=selected，避免为选全量再翻页。
  findingIds: (q: Omit<FindingQuery, "page" | "pageSize">) =>
    get<{ ids: number[]; total: number }>(`/exploration/findings/ids?${findingFilterParams(q)}`),
  findingCases: (q: FindingQuery, originalRows = false) => {
    const p = findingFilterParams(q);
    p.set("page", String(q.page));
    p.set("limit", String(q.pageSize));
    if (originalRows) p.set("original_rows", "1");
    return get<FindingCasePage>(`/exploration/finding-cases?${p}`);
  },
  getFindingCase: (id: string, contextTask?: string) =>
    get<FindingCaseDetail>(
      `/exploration/finding-cases/${id}${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
    ),
  findingCaseMembers: (id: string, page = 1, contextTask?: string, pageSize = 20) =>
    get<FindingsPage>(
      `/exploration/finding-cases/${id}/members?page=${page}&limit=${pageSize}${contextTask ? `&context_task=${encodeURIComponent(contextTask)}` : ""}`,
    ),
  findingCaseSuggestions: (task?: string) =>
    get<FindingCaseSuggestion[]>(
      `/exploration/finding-case-suggestions${task ? `?task_id=${encodeURIComponent(task)}` : ""}`,
    ),
  findingCaseReviewRuns: () => get<FindingCaseReviewRun[]>("/exploration/finding-case-review"),
  removeFindingCaseMember: (id: string, fid: string, reason: string) =>
    http<{ ok: boolean }>(`/exploration/finding-cases/${id}/members/${fid}`, {
      method: "DELETE",
      body: JSON.stringify({ reason }),
    }),
  resolveFindingCaseSuggestion: (id: string, accept: boolean, excludeIds?: string[]) =>
    post<{ case_id: string }>(`/exploration/finding-case-suggestions/${id}`, {
      accept,
      ...(excludeIds && excludeIds.length > 0 ? { exclude_ids: excludeIds } : {}),
    }),
  regenerateFindingCase: (id: string, contextTask?: string) =>
    post<{ runs: { conversation_id: number; task_id: string }[] }>(
      `/exploration/finding-case-review${contextTask ? `?context_task=${encodeURIComponent(contextTask)}` : ""}`,
      { case_id: id },
    ),
  reviewFindingCases: (ids: string[]) =>
    post<{ runs: { conversation_id: number; task_id: string }[] }>("/exploration/finding-case-review", {
      finding_ids: ids,
    }),
  attachTaskAssets: (taskId: string, assetIds: number[], sourceSummary: string) =>
    post<TaskAssetMutation>(`/tasks/${taskId}/assets`, {
      asset_ids: assetIds,
      source_summary: sourceSummary,
    }),
  intelligence: (scope: "tasks" | "assets", id: string, query: URLSearchParams) =>
    get<IntelligencePage>(`/${scope}/${id}/intelligence?${query.toString()}`),
  intelligenceDetail: (scope: "tasks" | "assets", id: string, intelligenceId: number) =>
    get<TaskIntelligence>(`/${scope}/${id}/intelligence/${intelligenceId}`),
  updateIntelligence: (taskId: number, intelligenceId: number, status: string) =>
    patch<{ updated: boolean }>(`/tasks/${taskId}/intelligence/${intelligenceId}`, { status }),
  repeaterSend: (req: RepeaterSendRequest) => post<RepeaterSendResponse>("/repeater/send", req),
  topologyMappingStatus: (id: string) =>
    get<{ running: boolean; conversation_id?: number }>(`/tasks/${id}/topology-mapping/status`),
  generateFindingReport: (id: string) =>
    post<{ queued: boolean; agent_key: "reporter"; finding_id: number; finding_node_id: number }>(
      `/exploration/findings/${encodeURIComponent(id)}/generate-report`,
      {},
    ),

  // ---- 扩展能力 ----
  credentialTraffic: (scope: "tasks" | "assets", scopeId: string, intelligenceId: number, trafficId: string) =>
    get<CredentialTrafficDetail>(
      `/${scope}/${scopeId}/intelligence/${intelligenceId}/traffic/${encodeURIComponent(trafficId)}`,
    ),
  startTopologyMapping: (id: string) =>
    post<{ status: string; agent_key: string; conversation_id: number }>(`/tasks/${id}/topology-mapping`, {}),

  // ──  证据驱动交付：漏洞富化 / 证据截图 / 流量关联 ──
  // 路由挂在 /api/exploration/findings/{id} 命名空间下（与既有发现页一致）。
  findingDetail: (nodeId: string) => get<FindingDetailResp>(`/exploration/findings/${nodeId}/detail`),
  // AI 分析是异步的：POST 启动（或重新挂到已有）任务，GET status 轮询。
  // 生成在服务端 app ctx 上跑，切页面不会中断。
  findingUpdate: (
    nodeId: string,
    patch: { name?: string; target?: string; severity?: string; status?: string; locale?: string },
  ) => put<{ enrichment: Enrichment; enriching: boolean }>(`/exploration/findings/${nodeId}`, patch),
  findingEvidenceList: (nodeId: string) =>
    get<{ items: FindingEvidenceItem[] }>(`/exploration/findings/${nodeId}/evidence`).then((r) => r.items ?? []),
  findingEvidenceUpload: async (nodeId: string, file: File, caption = "", stepIndex = 0) => {
    const fd = new FormData();
    fd.append("file", file);
    if (caption) fd.append("caption", caption);
    fd.append("step_index", String(stepIndex));
    return uploadForm<FindingEvidenceItem>(`/api/exploration/findings/${nodeId}/evidence`, fd);
  },
  findingEvidenceUpdate: (
    nodeId: string,
    eid: number,
    patch: { caption: string; step_index: number; sort_order: number },
  ) => put<{ ok: boolean }>(`/exploration/findings/${nodeId}/evidence/${eid}`, patch),
  findingEvidenceDelete: (nodeId: string, eid: number) =>
    del<{ deleted: number }>(`/exploration/findings/${nodeId}/evidence/${eid}`),
};

export type TasksApi = typeof tasksApi;
