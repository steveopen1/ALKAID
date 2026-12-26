// tasks.go：任务注册表（tasks 表）的 CRUD 与队列状态管理。
// 主要函数/类型：
//   - Task / TaskCreateOptions / TaskPatch：任务行与创建选项、补丁输入。
//   - CreateTask / CreateTaskWithOptions：创建任务并写入公司、来源、LLM 配置。
//   - ListTasks / GetTask / UpdateTask：任务列表、单查与更新。
//   - SetPaused / Enqueue / Dequeue / SetQueued：暂停与队列状态切换。
//   - ChildTasksByParentRef：按父引用查询子任务。

package db

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Task is a row in the task registry (1:1 with an exploration).
type Task struct {
	ID            int64      `json:"id"`
	Name          string     `json:"name"` // 可选任务名称;空=未命名
	Remark        string     `json:"remark"`
	CategoryID    *int64     `json:"category_id,omitempty"`
	CategoryName  string     `json:"category_name,omitempty"`
	CategoryNKey  string     `json:"category_nkey,omitempty"`
	Pinned        bool       `json:"pinned"`
	PinnedAt      *time.Time `json:"pinned_at,omitempty"`
	Description   string     `json:"description"`
	Goal          string     `json:"goal"`
	ExplorationID int64      `json:"exploration_id"`
	Status        string     `json:"status"`
	Paused        bool       `json:"paused"`
	PauseReason   string     `json:"pause_reason,omitempty"`
	Queued        bool       `json:"queued"`
	QueuedAt      *time.Time `json:"queued_at,omitempty"`
	QueueMode     string     `json:"queue_mode,omitempty"`
	LLMProfileID  *int64     `json:"llm_profile_id,omitempty"`
	// Task-level ordered LLM chain. LLMProfileID remains the compatibility alias
	// for ActiveLLMProfileID while older API clients still send one profile id.
	LLMProfileIDs      []int64    `json:"llm_profile_ids,omitempty"`
	ActiveLLMProfileID *int64     `json:"active_llm_profile_id,omitempty"`
	LLMChainRevision   int64      `json:"-"`
	LLMFailoverState   string     `json:"llm_failover_state,omitempty"`
	LLMFailoverReason  string     `json:"llm_failover_reason,omitempty"`
	SourceTaskIDs      []int64    `json:"source_task_ids,omitempty"`
	CompanyIDs         []int64    `json:"company_ids,omitempty"`
	ParentRef          string     `json:"parent_ref,omitempty"` // 父任务 id(编排 spawn 记录;空=顶层)
	CreatedAt          time.Time  `json:"created_at"`
	CompletedAt        *time.Time `json:"completed_at,omitempty"` // 进入终态(done/failed/timeout)的时刻;非终态为 nil
	// 无成果止损：按实际运行时长只检查一次，达标漏洞不足时自动收尾。
	NoResultSeconds     int        `json:"no_result_seconds"`
	NoResultMinFindings int        `json:"no_result_min_findings"`
	NoResultMinSeverity string     `json:"no_result_min_severity"`
	NoResultBaseSeconds int64      `json:"no_result_base_seconds"`
	NoResultCheckedAt   *time.Time `json:"no_result_checked_at,omitempty"`
	StopReason          string     `json:"stop_reason"`
	// 任务级超时(见 docs/任务级超时与收尾设计.md)。
	TimeoutSeconds      int        `json:"timeout_seconds"`        // 0=不限时
	FirstRunAt          *time.Time `json:"first_run_at,omitempty"` // 首次真正开始运行的时刻(非 created_at);nil=尚未运行
	DeadlineAt          *time.Time `json:"deadline_at,omitempty"`  // = first_run_at + timeout_seconds;nil=不限或未运行
	ActiveRunSeconds    int64      `json:"active_run_seconds"`
	RunSegmentStartedAt *time.Time `json:"run_segment_started_at,omitempty"`
	// planner 心跳触发间隔(秒)：距上轮 plan 结束/任务开始满该值且期间无触发 → 触发一轮。
	// 下限=默认=300(5min)，低于一律抬到 300(在 CreateTask 归一)。见 docs/planner-trigger-impl-plan.md
	PlanHeartbeatSeconds int `json:"plan_heartbeat_seconds"`
	// CoverageEnabled 是「资产覆盖度功能」总开关(默认 true)。false 时：不计算/不展示测试
	// 覆盖度、不自动累积 task_scope(source=auto)、不给 agent 开放 add_task_scope/
	// list_untested_assets、态势里不注入 coverage 块(scope 字段仍保留)。company 关联
	// (task_scope kind=company)与此开关无关，永不受影响。见 db/task_scope.go。
	CoverageEnabled   bool `json:"coverage_enabled"`
	ShareGlobalAssets bool `json:"share_global_assets"`
	// 【增强·P-TPL·D2】起 —— tasks 两新列（planner 提示词快照 + 任务级 worker 池大小）
	// PlannerPromptOverride 是 planner 提示词的任务级快照（建任务时由模板/手填灌入，之后与模板库脱钩；空=走全局/默认链）。
	PlannerPromptOverride string `json:"planner_prompt_override,omitempty"`
	// WorkerPromptOverride 是 Worker 提示词任务级快照；空值走全局 Agent/默认模板链。
	WorkerPromptOverride string `json:"worker_prompt_override,omitempty"`
	// WorkerCount 任务级 worker 池大小：0=跟随全局并发，1~16=本任务专属 worker 数。
	WorkerCount int `json:"worker_count"`
	// ReviewAuto 任务级自动审核开关（01 册 S5 自动处置分支）：true=预审轮自动放行/驳回/留人；false=人工面板处置。
	ReviewAuto bool `json:"review_auto"`
	// ReviewEnabled 任务级意图审核总开关（m03934/D2c）：false(默认)=runner 跳过/面板 tab 隐藏/审核端点 409。
	ReviewEnabled bool `json:"review_enabled"`
	// ModelFallbackApproval 任务级模型兜底审批：开启后命中的拦截动作除人工审批外，
	// 还会由任务 LLM 再做一次放行判断（无人值守时减少卡死）。默认 false=零行为变化。
	ModelFallbackApproval bool `json:"model_fallback_approval"`
	// ScheduledAt 任务级一次性定时器的触发时刻（类似空调「定时开/关」）。
	// 为空 = 没有定时。与 schedules 表的「日历窗口」不同：那是有起止时刻的周期性排班，
	// 这是相对当前时间的一次性倒计时，适合「今晚 2 点前把它停了」这类临时意图。
	ScheduledAt *time.Time `json:"scheduled_at,omitempty"`
	// ScheduledAction 定时到点后执行的动作：'pause' | 'resume'（与 /control 的 action 同义）。
	ScheduledAction string `json:"scheduled_action,omitempty"`
	// ExplorationPolicy 任务级调度倾向：balanced（默认）/ depth / breadth。
	// 决定「深度优先」与「广度覆盖」冲突时谁让位，见 agent/exploration_policy.go。
	ExplorationPolicy string `json:"exploration_policy"`
	// 四个仲裁阈值；0 = 用该档位默认值。
	UntestedMinCount int `json:"untested_min_count"`
	UntestedPct      int `json:"untested_pct"`
	StaleMinutes     int `json:"stale_minutes"`
	DryRunStreak     int `json:"dry_run_streak"`
	// AssetMode 资产图模式标签（m04039/D12 占位）：pentest/vuln_research/code_audit；建任务从分类快照，展示层后做。
	AssetMode string `json:"asset_mode"`
	// StandingIntel 信息收集常驻开关：true=任务运行期间始终保持 1 条常驻意图在队列，
	// 跑完由引擎重排（有次数上限）。它占普通 worker 槽位、受 worker 数统筹，不额外开通道。
	StandingIntel bool `json:"standing_intel"`
	// StandingAgent 是常驻意图的执行器 executor_key；空=内置 recon agent。
	StandingAgent  string `json:"standing_agent,omitempty"`
	ExecutorNodeID int64  `json:"executor_node_id,omitempty"`
	// ScopeEnforcement 任务级「授权范围校验」开关（默认 true）。
	// false = 该任务跳过 scope 校验（命令级/代理层/受管工具/重放），用于临时靶场等
	// 不需要范围约束的场景。只是不做拦截，task_scope 条目仍保留（仍可用作覆盖度分母）。
	ScopeEnforcement bool `json:"scope_enforcement"`
	// 【增强·P-TPL·D2】止
	// 【增强·P-INTENT·D7】PreAgent 不列表（不落 tasks 表）：仅经 TaskCreateOptions 建任务时透传给 seedFirstIntent（S10）写意图 payload。
	PreAgent string `json:"pre_agent,omitempty"`
}

// TaskDeleteResult reports optional related-data cleanup performed in the same
// transaction as the task/exploration delete.
type TaskDeleteResult struct {
	AssetsDeleted     int64
	AssetsDetached    int64
	FindingsDeleted   int64
	LLMRecordsDeleted int64
}

// TaskDeletePreparation is produced inside the PostgreSQL deletion transaction
// after asset and anchor writers have been excluded. Prepare callbacks may use
// TrafficHosts to stage an external traffic deletion before PostgreSQL commits.
type TaskDeletePreparation struct {
	ExplorationID int64
	TrafficHosts  []string
}

// IsTerminal reports whether a task status is a terminal (finished) state.
// 单一真源，替换散落各处的 done/failed 硬编码判定。
func IsTerminal(status string) bool {
	return status == "done" || status == "failed" || status == "timeout"
}

// CreateTask creates an exploration + task in one transaction and returns the task.
// timeoutSeconds is the task-level wall-clock budget (0 = 不限时); deadline_at is
// stamped later at first real run (see engine), not here.
// planner 心跳间隔：默认 60s，可被任务级 plan_heartbeat_seconds 覆盖。
//
// 历史：这里原本把下限和默认都钉在 600s(10min)，理由是「防止把 planner 打爆」。
// 但心跳是**兜底**通道——边沿触发(worker 结束/新 fact)才是主路径，心跳只在
// 完全没动静时补一轮。十几分钟的空窗意味着 worker 都在睡而没人补位（实测
// exp30 平均只有 0.58 个 open 意图），代价远大于多花几轮 planner。
// 现在默认 60s，并把下限放到 15s：用户可按任务调，但仍有最低保护。
const (
	// DefaultPlanHeartbeatSeconds 是未配置时的心跳间隔。
	DefaultPlanHeartbeatSeconds = 60
	// MinPlanHeartbeatSeconds 是允许配置的最小值（含缺省/负值/误配小值的兜底）。
	// 再低会让 planner 轮次挤占 worker 的模型调用配额，且单轮规划本身就要几秒。
	MinPlanHeartbeatSeconds = 15
	// MaxPlanHeartbeatSeconds 是允许配置的最大值：超过它心跳已失去「兜底」意义
	// （任务大概率早就靠边沿触发推进了），钳制一下避免误配成几天。
	MaxPlanHeartbeatSeconds = 3600
)

// SetTaskStandingIntel 设置任务的信息收集常驻开关（幂等）。引擎据此在意图结算后
// 决定是否重排常驻意图（见 engine.settleStandingIntent）。持久化是为了重启后
// 仍能恢复，而不是只活在本轮内存状态里。
func (d *DB) SetTaskStandingIntel(taskID int64, on bool) error {
	_, err := d.Exec(`UPDATE tasks SET standing_intel=$1 WHERE id=$2`, on, taskID)
	return err
}

// UpdateTaskStandingAgent 设置常驻意图的执行器 executor_key（”=内置 recon）。
// 单独一个 setter 是因为建任务/配置页两条路径都要改它，走完整 UpdateTask 太重。
func (d *DB) UpdateTaskStandingAgent(taskID int64, executorKey string) error {
	_, err := d.Exec(`UPDATE tasks SET standing_agent=$1 WHERE id=$2`, strings.TrimSpace(executorKey), taskID)
	return err
}

// TaskStandingIntel 读取任务是否开启了信息收集常驻。读不到（任务不存在/库错）
// 一律按关闭处理：常驻层是可选增强，不能因一次读库失败而偷偷占槽。
func (d *DB) TaskStandingIntel(taskID int64) bool {
	var on bool
	if err := d.QueryRow(`SELECT COALESCE(standing_intel,false) FROM tasks WHERE id=$1`, taskID).Scan(&on); err != nil {
		return false
	}
	return on
}

// MaxTaskSourceCount bounds the amount of live inherited context one task can
// pull into every planner/main-agent prompt. Inheritance is intentionally direct
// only; keeping the fan-in bounded also prevents a single create request from
// multiplying graph and asset-context queries without limit.
const MaxTaskSourceCount = 8

// MaxTaskCompanyCount bounds the number of company asset scopes attached to a
// task. Company scopes are prompt context, and their currently attributed
// assets are snapshotted into the task at creation time.
const MaxTaskCompanyCount = 32

const taskCompanyAssetSource = "company"

var (
	ErrTaskCompanyIDsInvalid = errors.New("invalid task company ids")
	ErrTaskCompanyNotFound   = errors.New("task company not found")
)

// NormalizeTaskCompanyIDs validates IDs and removes duplicates while retaining
// the user's first-seen order.
func NormalizeTaskCompanyIDs(ids []int64) ([]int64, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	seen := make(map[int64]struct{}, min(len(ids), MaxTaskCompanyCount))
	normalized := make([]int64, 0, min(len(ids), MaxTaskCompanyCount))
	for _, id := range ids {
		if id <= 0 {
			return nil, fmt.Errorf("%w: company id must be positive", ErrTaskCompanyIDsInvalid)
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		normalized = append(normalized, id)
		if len(normalized) > MaxTaskCompanyCount {
			return nil, fmt.Errorf("%w: got more than %d unique companies", ErrTaskCompanyIDsInvalid, MaxTaskCompanyCount)
		}
	}
	return normalized, nil
}

// NormalizeHeartbeat 把任务的 plan_heartbeat_seconds 归一到一个可用值。
// 0/负值（=未配置）→ 默认 60s；低于下限抬到下限；高于上限钳到上限。
// 导出是因为 engine 侧还要对从 DB 直读的历史行再兜一次底。
func NormalizeHeartbeat(sec int) int {
	if sec <= 0 {
		return DefaultPlanHeartbeatSeconds
	}
	if sec < MinPlanHeartbeatSeconds {
		return MinPlanHeartbeatSeconds
	}
	if sec > MaxPlanHeartbeatSeconds {
		return MaxPlanHeartbeatSeconds
	}
	return sec
}

// MaxTaskWorkerCount is the hard upper bound for a per-task worker override.
const MaxTaskWorkerCount = 50

// MaxTaskRemarkRunes is the shared limit for task and template remarks.
const MaxTaskRemarkRunes = 2000

// normalizeWorkerCount converts negative per-task worker overrides to 0.
// The upper bound is enforced separately by validateWorkerCount; 0 means
// "use the global settings.workers default".
func normalizeWorkerCount(n int) int {
	if n < 0 {
		return 0
	}
	return n
}

func validateWorkerCount(n int) error {
	if n < 0 {
		return fmt.Errorf("Worker 运行数量不能为负数")
	}
	if n > MaxTaskWorkerCount {
		return fmt.Errorf("Worker 运行数量最多 %d", MaxTaskWorkerCount)
	}
	return nil
}

func (d *DB) CreateTask(description, goal string, llmProfileID *int64, timeoutSeconds, planHeartbeatSeconds int) (*Task, error) {
	var ids []int64
	if llmProfileID != nil {
		ids = []int64{*llmProfileID}
	}
	return d.CreateTaskWithOptions(description, goal, TaskCreateOptions{
		LLMProfileIDs: ids, TimeoutSeconds: timeoutSeconds, PlanHeartbeatSeconds: planHeartbeatSeconds,
	})
}

// TaskCreateOptions contains the task data that must be committed atomically
// with the task/exploration row.
type TaskCreateOptions struct {
	Schedule             *TaskScheduleInput
	Name                 string // 可选任务名称;空=未命名
	CategoryID           *int64
	SourceTaskIDs        []int64
	CompanyIDs           []int64
	LLMProfileIDs        []int64
	TimeoutSeconds       int
	NoResultSeconds      int
	NoResultMinFindings  int
	NoResultMinSeverity  string
	PlanHeartbeatSeconds int
	// CoverageEnabled 是「资产覆盖度功能」开关;nil=默认开(true)，让不关心该开关的创建
	// 路径(编排 spawn、老 API)沿用原行为。仅 web 创建任务时可显式传 false 关闭。
	CoverageEnabled *bool
	// ScopeEnforcement 是任务级「授权范围校验」开关;nil=默认开(true)。
	// 传 false 表示本任务跳过范围校验（命令级/代理层/受管工具/重放）。
	ScopeEnforcement *bool
	// ShareGlobalAssets allows reading unrelated global assets. The default is false.
	ShareGlobalAssets bool
	// WorkerCount 是本任务并发运行的工作 Agent 数;0/省略=用全局默认。上限 MaxTaskWorkerCount。
	WorkerCount int
	// Remark 是创建时可带的任务备注(最多 2000 字);空=无备注。
	Remark string
	// InterceptRules 是任务级资产拦截规则,创建时随任务在同一事务内写入 task_intercept_rules。
	InterceptRules []TaskInterceptRuleInput
	// 【增强·P-INTENT·D7】起 —— TaskCreateOptions 五新字段（00 册 D7；pre_agent 种子 executor + planner 快照/模板 + worker 池）
	// PreAgent 种子意图 executor_key（01 册 S10：种子落 open 时写 payload.executor；空=默认 worker）。
	PreAgent       string
	ExecutorNodeID int64
	// PlannerPrompt 提示词全文快照（与 PlannerTemplateID 同传时本字段优先，K22）。
	PlannerPrompt string
	// PlannerTemplateID 仅选模板 id：建任务时取正文试渲染后【快照】进 PlannerPromptOverride（03 册 S13）。
	PlannerTemplateID int64
	// WorkerPrompt 是 Worker 提示词全文快照，优先于 WorkerTemplateID。
	WorkerPrompt string
	// WorkerTemplateID 仅选模板 id；服务端渲染后快照进 WorkerPrompt。
	WorkerTemplateID int64
	// ReviewEnabled 任务级意图审核总开关（m03934/D2c）；false=默认关。
	ReviewEnabled bool
	// ReviewAuto 任务级自动处置开关。只在 ReviewEnabled=true 时有意义；
	// spawn_task 派生内网子任务时随父任务一起继承，否则父任务开着自动处置、
	// 子任务的意图却全堆到人工面板（与「开了自动处置却不生效」同型）。
	ReviewAuto bool
	// AssetMode 资产图模式标签（m04039/D12）；空=建任务时从分类带出再兜底 pentest。
	AssetMode string
	// DispatchAssetKeys 是内网子任务实际目标的规范化主机键，不是继承资产。
	// 与任务创建在同一事务写入，唯一键阻止跨父任务/并发的同资产重复派发。
	DispatchAssetKeys []string
	DispatchFindingID int64
	// CopyFindingChain 仅复制 DispatchFindingID 的血缘祖先，不建立来源任务关系。
	CopyFindingChain bool
	// 【增强·P-INTENT·D7】止
}

// CreateTaskWithOptions creates an exploration, task, direct source relations,
// and the ordered task LLM chain in one transaction.
func (d *DB) CreateTaskWithOptions(description, goal string, opts TaskCreateOptions) (*Task, error) {
	if err := NormalizeNoResultOptions(&opts); err != nil {
		return nil, err
	}
	if len(opts.SourceTaskIDs) > MaxTaskSourceCount {
		return nil, fmt.Errorf("too many source tasks: got %d, maximum is %d", len(opts.SourceTaskIDs), MaxTaskSourceCount)
	}
	companyIDs, err := NormalizeTaskCompanyIDs(opts.CompanyIDs)
	if err != nil {
		return nil, err
	}
	opts.CompanyIDs = companyIDs
	tx, err := d.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var expID int64
	if err := tx.QueryRow(`INSERT INTO explorations(description, goal) VALUES ($1,$2) RETURNING id`, description, goal).Scan(&expID); err != nil {
		return nil, err
	}
	// origin fact: the exploration graph's root, a KindFact node (state='origin')
	// holding the original task description. Goals/intents/findings descend from
	// it, and the seeded target asset is anchored to it as lineage (the asset graph
	// is global and shared, not isolated per task). Being a fact (not a special 'begin' kind) lets every
	// intent uniformly connect to a fact node, including the first ones.
	originPayload, _ := json.Marshal(map[string]any{
		"summary":     "任务起点：" + description + "；目标：" + goal,
		"description": description,
		"goal":        goal,
	})
	if _, err := tx.Exec(`
INSERT INTO exploration_nodes(exploration_id, kind, payload, priority, state, origin)
VALUES ($1, 'fact', $2, 0, 'origin', 'system')`, expID, string(originPayload)); err != nil {
		return nil, err
	}
	if opts.TimeoutSeconds < 0 {
		opts.TimeoutSeconds = 0
	}
	opts.PlanHeartbeatSeconds = NormalizeHeartbeat(opts.PlanHeartbeatSeconds)
	coverageEnabled := opts.CoverageEnabled == nil || *opts.CoverageEnabled
	scopeEnforcement := opts.ScopeEnforcement == nil || *opts.ScopeEnforcement
	opts.WorkerCount = normalizeWorkerCount(opts.WorkerCount)
	if err := validateWorkerCount(opts.WorkerCount); err != nil {
		return nil, err
	}
	opts.Remark = strings.TrimSpace(opts.Remark)
	if utf8.RuneCountInString(opts.Remark) > MaxTaskRemarkRunes {
		return nil, fmt.Errorf("备注最多 %d 个字符", MaxTaskRemarkRunes)
	}
	var categoryName, categoryNKey string
	if opts.CategoryID != nil {
		if *opts.CategoryID <= 0 {
			return nil, fmt.Errorf("%w: category id must be positive", ErrTaskCategoryInvalid)
		}
		if err := tx.QueryRow(`SELECT name, nkey FROM task_categories WHERE id=$1`, *opts.CategoryID).Scan(&categoryName, &categoryNKey); err != nil {
			if err == sql.ErrNoRows {
				return nil, ErrTaskCategoryNotFound
			}
			return nil, err
		}
	}
	var active *int64
	if len(opts.LLMProfileIDs) > 0 {
		id := opts.LLMProfileIDs[0]
		active = &id
	}
	t := &Task{
		Name: opts.Name, CategoryID: opts.CategoryID, CategoryName: categoryName, CategoryNKey: categoryNKey,
		Description: description, Goal: goal, ExplorationID: expID,
		LLMProfileID: active, ActiveLLMProfileID: active,
		LLMProfileIDs:  append([]int64(nil), opts.LLMProfileIDs...),
		SourceTaskIDs:  append([]int64(nil), opts.SourceTaskIDs...),
		CompanyIDs:     append([]int64(nil), opts.CompanyIDs...),
		TimeoutSeconds: opts.TimeoutSeconds, PlanHeartbeatSeconds: opts.PlanHeartbeatSeconds,
		NoResultSeconds: opts.NoResultSeconds, NoResultMinFindings: opts.NoResultMinFindings, NoResultMinSeverity: opts.NoResultMinSeverity,
		CoverageEnabled:   coverageEnabled,
		ScopeEnforcement:  scopeEnforcement,
		ShareGlobalAssets: opts.ShareGlobalAssets,
		Remark:            opts.Remark,
		// 【增强·P-INTENT·D7】透传：prompt 快照优先于模板 id（K22）；WorkerCount 原样落列
		PlannerPromptOverride: opts.PlannerPrompt,
		WorkerPromptOverride:  opts.WorkerPrompt,
		WorkerCount:           opts.WorkerCount,
		ReviewEnabled:         opts.ReviewEnabled,
		ReviewAuto:            opts.ReviewAuto,
		AssetMode:             opts.AssetMode,
		ExecutorNodeID:        opts.ExecutorNodeID,
	}
	if err := tx.QueryRow(`
INSERT INTO tasks(name, remark, category_id, description, goal, exploration_id, llm_profile_id, active_llm_profile_id, timeout_seconds, plan_heartbeat_seconds, coverage_enabled, share_global_assets, worker_count, planner_prompt_override, worker_prompt_override, review_enabled, asset_mode, review_auto, scope_enforcement, no_result_seconds, no_result_min_findings, no_result_min_severity, executor_node_id)
VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NULLIF($22::bigint,0))
RETURNING id, status, paused, created_at`, opts.Name, opts.Remark, opts.CategoryID, description, goal, expID, active, opts.TimeoutSeconds, opts.PlanHeartbeatSeconds, coverageEnabled, opts.ShareGlobalAssets, opts.WorkerCount, opts.PlannerPrompt, opts.WorkerPrompt, opts.ReviewEnabled, opts.AssetMode, opts.ReviewAuto, scopeEnforcement, opts.NoResultSeconds, opts.NoResultMinFindings, opts.NoResultMinSeverity, opts.ExecutorNodeID).Scan(&t.ID, &t.Status, &t.Paused, &t.CreatedAt); err != nil {
		return nil, err
	}
	// 【增强·P-INTENT·D7】内网派发：分发目标资产登记（唯一键防跨父任务/并发的同资产重复派发）。
	if len(opts.DispatchAssetKeys) > 0 && categoryNKey != "内网渗透" {
		return nil, fmt.Errorf("dispatch asset targets require the internal-pentest category")
	}
	if err := insertTaskDispatchTargets(tx, t.ID, opts.DispatchFindingID, opts.DispatchAssetKeys); err != nil {
		return nil, err
	}
	if opts.CopyFindingChain {
		if opts.DispatchFindingID <= 0 {
			return nil, fmt.Errorf("finding_id is required to copy finding chain")
		}
		if err := copyFindingChainTx(tx, expID, opts.DispatchFindingID); err != nil {
			return nil, err
		}
	}
	if err := insertTaskRelations(tx, t.ID, opts.SourceTaskIDs); err != nil {
		return nil, err
	}
	if err := insertTaskCompanies(tx, t.ID, opts.CompanyIDs); err != nil {
		return nil, err
	}
	if err := insertTaskLLMProfiles(tx, t.ID, opts.LLMProfileIDs); err != nil {
		return nil, err
	}
	if err := insertTaskInterceptRules(tx, t.ID, opts.InterceptRules); err != nil {
		return nil, err
	}
	if len(opts.LLMProfileIDs) == 0 {
		t.LLMFailoverState = "default"
	} else {
		t.LLMFailoverState = "ready"
	}
	if opts.Schedule != nil {
		in, err := normalizeScheduleInput(*opts.Schedule)
		if err != nil {
			return nil, err
		}
		in.TaskIDs = []int64{t.ID}
		if _, err = insertTaskSchedule(tx, in); err != nil {
			return nil, err
		}
		if !in.StartImmediately {
			if _, err = tx.Exec(`UPDATE tasks SET paused=true,pause_reason='paused_by_schedule',schedule_paused=true,queue_mode='bootstrap' WHERE id=$1`, t.ID); err != nil {
				return nil, err
			}
			t.Paused = true
			t.QueueMode = "bootstrap"
		}
	}
	return t, tx.Commit()
}

func insertTaskCompanies(tx *sql.Tx, taskID int64, companyIDs []int64) error {
	if len(companyIDs) == 0 {
		return nil
	}
	// Company scope edits rebuild assets.company_id. Serialize the creation-time
	// snapshot with those edits so the task sees one committed attribution state.
	if err := lockCompanyScopeMutation(tx); err != nil {
		return err
	}
	var inserted int
	err := tx.QueryRow(`
WITH requested(company_id, position) AS (
    SELECT company_id, position
    FROM unnest($2::bigint[]) WITH ORDINALITY AS requested(company_id, position)
), inserted AS (
    INSERT INTO task_scope(task_id, kind, company_id, source, reason)
    SELECT $1, 'company', companies.id, 'manual', '任务创建时关联企业'
    FROM requested
    JOIN companies ON companies.id=requested.company_id
    ORDER BY requested.position
    RETURNING company_id
)
SELECT count(*) FROM inserted`, taskID, companyIDs).Scan(&inserted)
	if err != nil {
		return err
	}
	if inserted != len(companyIDs) {
		return fmt.Errorf("%w: one or more companies do not exist", ErrTaskCompanyNotFound)
	}

	// Updating task_ids fires sync_task_asset_links, which first creates generic
	// source rows. The provenance upsert must therefore run afterwards so the
	// company name and creation-time reason remain visible to operators.
	if _, err := tx.Exec(`
UPDATE assets
SET task_ids=CASE
    WHEN $1=ANY(task_ids) THEN task_ids
    ELSE array_append(task_ids, $1)
END
WHERE company_id=ANY($2::bigint[])`, taskID, companyIDs); err != nil {
		return err
	}
	if _, err := tx.Exec(`
INSERT INTO task_asset_links(task_id, asset_id, source, source_summary)
SELECT $1, asset.id, $3, '任务创建时关联企业：' || company.name
FROM assets asset
JOIN companies company ON company.id=asset.company_id
WHERE asset.company_id=ANY($2::bigint[])
  AND $1=ANY(asset.task_ids)
ON CONFLICT (task_id, asset_id) DO UPDATE
SET source=EXCLUDED.source,
    source_summary=EXCLUDED.source_summary,
    source_node_id=NULL`, taskID, companyIDs, taskCompanyAssetSource); err != nil {
		return err
	}
	return nil
}

func insertTaskRelations(tx *sql.Tx, taskID int64, sourceIDs []int64) error {
	seen := map[int64]bool{}
	for _, sourceID := range sourceIDs {
		if sourceID <= 0 || sourceID == taskID || seen[sourceID] {
			return fmt.Errorf("invalid or duplicate source task id %d", sourceID)
		}
		seen[sourceID] = true
		res, err := tx.Exec(`INSERT INTO task_relations(task_id, source_task_id)
SELECT $1, id FROM tasks WHERE id=$2 AND deleted_at IS NULL`, taskID, sourceID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return fmt.Errorf("source task %d not found", sourceID)
		}
	}
	return nil
}

func insertTaskLLMProfiles(tx *sql.Tx, taskID int64, profileIDs []int64) error {
	seen := map[int64]bool{}
	for position, profileID := range profileIDs {
		if profileID <= 0 || seen[profileID] {
			return fmt.Errorf("invalid or duplicate LLM profile id %d", profileID)
		}
		seen[profileID] = true
		var format string
		if err := tx.QueryRow(`SELECT format FROM llm_profiles WHERE id=$1`, profileID).Scan(&format); err == nil && format == "jev" {
			return ErrJevProfileJudgeOnly
		}
		if _, err := tx.Exec(`INSERT INTO task_llm_profiles(task_id, profile_id, position) VALUES ($1,$2,$3)`, taskID, profileID, position); err != nil {
			return err
		}
	}
	return nil
}

const taskCols = `id, COALESCE(name,''), remark, category_id,
COALESCE((SELECT category.name FROM task_categories category WHERE category.id=tasks.category_id),''),
COALESCE((SELECT category.nkey FROM task_categories category WHERE category.id=tasks.category_id),''),
description, goal, exploration_id, status, paused, COALESCE(pause_reason,''), queued, queued_at, COALESCE(queue_mode,''), llm_profile_id, active_llm_profile_id, COALESCE(parent_ref,''), pinned_at, created_at, completed_at, COALESCE(timeout_seconds,0), COALESCE(plan_heartbeat_seconds,60), COALESCE(coverage_enabled,true), share_global_assets, first_run_at, deadline_at, COALESCE(active_run_seconds,0), run_segment_started_at, COALESCE(planner_prompt_override,''), COALESCE(worker_prompt_override,''), COALESCE(worker_count,0), COALESCE(review_auto,false), COALESCE(review_enabled,false), COALESCE(asset_mode,'pentest'), COALESCE(model_fallback_approval,false), scheduled_at, COALESCE(scheduled_action,''), COALESCE(exploration_policy,'balanced'), COALESCE(untested_min_count,0), COALESCE(untested_pct,0), COALESCE(stale_minutes,0), COALESCE(dry_run_streak,0), COALESCE(standing_intel,false), COALESCE(standing_agent, ''), COALESCE(scope_enforcement,true), no_result_seconds, no_result_min_findings, no_result_min_severity, no_result_base_seconds, no_result_checked_at, stop_reason, COALESCE(executor_node_id,0)` // 【增强·P-TPL·D2】尾部追加两列【增强·P-REVIEW·D2b】再追加 review_auto【增强·P-REVIEW·D2c】再追加 review_enabled【增强·P-REVIEW·D12】再追加 asset_mode

func scanTask(sc interface{ Scan(...any) error }) (*Task, error) {
	var t Task
	if err := sc.Scan(&t.ID, &t.Name, &t.Remark, &t.CategoryID, &t.CategoryName, &t.CategoryNKey, &t.Description, &t.Goal, &t.ExplorationID, &t.Status, &t.Paused, &t.PauseReason, &t.Queued, &t.QueuedAt, &t.QueueMode, &t.LLMProfileID, &t.ActiveLLMProfileID, &t.ParentRef, &t.PinnedAt, &t.CreatedAt, &t.CompletedAt, &t.TimeoutSeconds, &t.PlanHeartbeatSeconds, &t.CoverageEnabled, &t.ShareGlobalAssets, &t.FirstRunAt, &t.DeadlineAt, &t.ActiveRunSeconds, &t.RunSegmentStartedAt, &t.PlannerPromptOverride, &t.WorkerPromptOverride, &t.WorkerCount, &t.ReviewAuto, &t.ReviewEnabled, &t.AssetMode, &t.ModelFallbackApproval, &t.ScheduledAt, &t.ScheduledAction, &t.ExplorationPolicy, &t.UntestedMinCount, &t.UntestedPct, &t.StaleMinutes, &t.DryRunStreak, &t.StandingIntel, &t.StandingAgent, &t.ScopeEnforcement, &t.NoResultSeconds, &t.NoResultMinFindings, &t.NoResultMinSeverity, &t.NoResultBaseSeconds, &t.NoResultCheckedAt, &t.StopReason, &t.ExecutorNodeID); err != nil { // 【增强·P-TPL·D2】尾部追加两个 Scan 目标【增强·P-REVIEW·D2b】再追加 ReviewAuto【增强·P-REVIEW·D2c】再追加 ReviewEnabled【增强·P-REVIEW·D12】再追加 AssetMode
		return nil, err
	}
	t.Pinned = t.PinnedAt != nil
	// 心跳归一只做在读出口：列上 DEFAULT 60 只约束新行，历史行可能是旧默认 300/600
	// 或直接改库写进来的异常值。engine 侧还会兜一次底，但 DTO/前端展示的也必须是
	// 实际生效值——两处口径不一致就会出现「界面显示 10 分钟、实际 60 秒在跑」。
	t.PlanHeartbeatSeconds = NormalizeHeartbeat(t.PlanHeartbeatSeconds)
	return &t, nil
}

// SetParentRef records a task's parent task id (编排 agent spawn_task 关联).
func (d *DB) SetParentRef(id int64, parentRef string) error {
	_, err := d.Exec(`UPDATE tasks SET parent_ref=NULLIF($2,'') WHERE id=$1`, id, parentRef)
	return err
}

// ChildTaskInfo is the lightweight view of a spawned child task (派发去重可见性).
type ChildTaskInfo struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Status string `json:"status"`
	Goal   string `json:"goal"`
}

// ChildTasksByParentRef lists tasks spawned from the given parent
// (spawn_task 记 parent_ref=父 id 字符串)。供 get_task_graph 附带 child_tasks，
// 让 dispatcher 的同资产去重有数据可查（原来探索图不含子任务，提示词纪律落空）。
func (d *DB) ChildTasksByParentRef(parentID int64) ([]ChildTaskInfo, error) {
	rows, err := d.Query(`SELECT id, COALESCE(name,''), status, goal FROM tasks WHERE parent_ref=$1 ORDER BY id`, strconv.FormatInt(parentID, 10))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChildTaskInfo{}
	for rows.Next() {
		var c ChildTaskInfo
		if err := rows.Scan(&c.ID, &c.Name, &c.Status, &c.Goal); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ListTasks returns alive tasks with pinned tasks first, then newest ids.
func (d *DB) ListTasks() ([]*Task, error) {
	// id 是 BIGSERIAL，同一时刻创建的任务也有稳定且唯一的顺序。
	rows, err := d.Query(`SELECT ` + taskCols + ` FROM tasks WHERE deleted_at IS NULL
ORDER BY (pinned_at IS NOT NULL) DESC, pinned_at DESC NULLS LAST, id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Task
	for rows.Next() {
		t, err := scanTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if err := d.hydrateTasksContext(out); err != nil {
		return nil, err
	}
	return out, nil
}

// TaskPatch updates editable metadata and global asset visibility.
type TaskPatch struct {
	Name              *string
	Remark            *string
	Pinned            *bool
	ShareGlobalAssets *bool
	// 【增强·P-REVIEW·D2b】ReviewAuto 自动审核开关（审核聊天窗 Switch 经 PATCH /api/tasks/{id} 翻它）。
	ReviewAuto *bool
	// 【增强·P-REVIEW·D2c】ReviewEnabled 任务级审核总开关（m03934；建任务抽屉勾选，PATCH 可改）。
	ReviewEnabled *bool
	// ModelFallbackApproval 模型兜底审批开关（PATCH /api/tasks/{id} 翻它）。
	ModelFallbackApproval *bool
	// StandingIntel 信息收集常驻开关（PATCH /api/tasks/{id} 翻它）。运行中打开时
	// 由 handler 负责补下发一条常驻意图，DB 层只管落库。
	StandingIntel *bool
	// StandingAgent 常驻意图的执行器 executor_key（''=内置 recon）。改它只影响
	// 下一次重排——正在跑的那轮仍由原执行器跑完。
	StandingAgent *string
	// ScopeEnforcement 任务级授权范围校验开关（PATCH /api/tasks/{id} 翻它）。
	ScopeEnforcement *bool
	// WorkerCount 任务级 Worker 并发数（0=跟随全局，上限 MaxTaskWorkerCount）。
	WorkerCount *int
	// ExecutorNodeID 任务级远程执行节点；0 或 nil 表示中心本地执行。
	ExecutorNodeID *int64
}

// UpdateTask applies a partial metadata/visibility mutation and returns the updated row.
// Re-pinning an already pinned task preserves its original position.
func (d *DB) UpdateTask(id int64, patch TaskPatch) (*Task, error) {
	if patch.WorkerCount != nil {
		if err := validateWorkerCount(*patch.WorkerCount); err != nil {
			return nil, err
		}
	}
	// 指针参数不能直接交给驱动：*string 会被当成 unsupported 类型塞进占位符，
	// PG 侧报 "syntax error at or near )"（实测）。先解引用成值再传。
	standingAgent := ""
	if patch.StandingAgent != nil {
		standingAgent = *patch.StandingAgent
	}
	executorNodeID := int64(0)
	if patch.ExecutorNodeID != nil {
		executorNodeID = *patch.ExecutorNodeID
	}
	task, err := scanTask(d.QueryRow(`UPDATE tasks SET
	name = CASE WHEN $2::boolean THEN $3 ELSE name END,
	remark = CASE WHEN $5::boolean THEN $6 ELSE remark END,
	pinned_at = CASE
		WHEN $4::boolean IS NULL THEN pinned_at
		WHEN $4::boolean THEN COALESCE(pinned_at, now())
		ELSE NULL
	END,
	review_auto = CASE WHEN $8::boolean THEN $9 ELSE review_auto END,
	review_enabled = CASE WHEN $10::boolean THEN $11 ELSE review_enabled END,
	model_fallback_approval = CASE WHEN $12::boolean THEN $13 ELSE model_fallback_approval END,
	standing_intel = CASE WHEN $14::boolean THEN $15 ELSE standing_intel END,
	standing_agent = CASE WHEN $16::boolean THEN $17 ELSE standing_agent END,
	scope_enforcement = CASE WHEN $18::boolean THEN $19 ELSE scope_enforcement END,
	worker_count = COALESCE($20::integer, worker_count),
	share_global_assets = COALESCE($7::boolean, share_global_assets),
	executor_node_id = CASE WHEN $21::boolean THEN NULLIF($22::bigint,0) ELSE executor_node_id END
WHERE id=$1 AND deleted_at IS NULL
RETURNING `+taskCols, id, patch.Name != nil, patch.Name, patch.Pinned, patch.Remark != nil, patch.Remark, patch.ShareGlobalAssets, patch.ReviewAuto != nil, patch.ReviewAuto, patch.ReviewEnabled != nil, patch.ReviewEnabled, patch.ModelFallbackApproval != nil, patch.ModelFallbackApproval, patch.StandingIntel != nil, patch.StandingIntel, patch.StandingAgent != nil, standingAgent, patch.ScopeEnforcement != nil, patch.ScopeEnforcement, patch.WorkerCount, patch.ExecutorNodeID != nil, executorNodeID))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return task, nil
}

// ═══ 任务级一次性定时开关（类似空调的定时开/关）═══
//
// 语义：
//   - 每条任务最多一个待触发的定时器（scheduled_at + scheduled_action）。
//   - 到点由 Scheduler tick 取出并执行一次，随后清空这两列。
//   - 与 schedules 表的日历窗口互不干扰：那是周期性排班，这是一次性倒计时。

// DueTaskTimers 返回已经到点、等待执行的任务定时器。
//
// 用 now() 而不是在 Go 侧比时间：数据库时钟是唯一真源，避免服务所在机器的
// 时钟漂移导致「设了 5 分钟后，实际 5 分 3 秒才触发」这类偏差。
func (d *DB) DueTaskTimers(limit int) ([]TaskTimer, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := d.Query(`
SELECT id::text, scheduled_action
  FROM tasks
 WHERE deleted_at IS NULL
   AND scheduled_at IS NOT NULL
   AND scheduled_at <= now()
   AND scheduled_action IN ('pause','resume')
 ORDER BY scheduled_at
 LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TaskTimer{}
	for rows.Next() {
		var t TaskTimer
		if err := rows.Scan(&t.ID, &t.Action); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// TaskTimer 是一条待执行的定时器。
type TaskTimer struct {
	ID     string `json:"id"`
	Action string `json:"action"` // 'pause' | 'resume'
}

// TaskPolicyThresholds 是探索策略的四个仲裁阈值。0 = 用档位默认值。
type TaskPolicyThresholds struct {
	UntestedMinCount int
	UntestedPct      int
	StaleMinutes     int
	DryRunStreak     int
}

// TaskExplorationPolicy 只取探索策略与四个阈值，供 planner 每轮判定。
//
// 独立成窄查询而不是复用 GetTask：planner 每轮都要读一次，只需要 5 个标量，
// 不该为此拉整行 + hydrate。任务不存在时返回空结构（调用方用默认档位兜底）。
func (d *DB) TaskExplorationPolicy(id string) (policy string, th TaskPolicyThresholds, err error) {
	err = d.QueryRow(`SELECT COALESCE(exploration_policy,'default'),
       COALESCE(untested_min_count,0), COALESCE(untested_pct,0),
       COALESCE(stale_minutes,0), COALESCE(dry_run_streak,0)
FROM tasks WHERE id::text=$1 AND deleted_at IS NULL`, id).
		Scan(&policy, &th.UntestedMinCount, &th.UntestedPct, &th.StaleMinutes, &th.DryRunStreak)
	if err == sql.ErrNoRows {
		return "", th, nil
	}
	return policy, th, err
}

// PolicyDebtState 是策略欠账的持久化状态。
type PolicyDebtState struct {
	// DeferredMinutes 是「策略越界且未测数未改善」已持续的分钟数。
	DeferredMinutes int
	// Base 是上次判定时的未测资产数基线。
	Base int
}

// TaskPolicyDebt 读取欠账状态（含已经持续的分钟数）。
func (d *DB) TaskPolicyDebt(id string) (PolicyDebtState, error) {
	var st PolicyDebtState
	var since sql.NullTime
	err := d.QueryRow(`SELECT COALESCE(policy_debt,0), COALESCE(policy_debt_base,0), policy_debt_since
FROM tasks WHERE id::text=$1 AND deleted_at IS NULL`, id).Scan(&st.DeferredMinutes, &st.Base, &since)
	if err == sql.ErrNoRows {
		return st, nil
	}
	if err != nil {
		return st, err
	}
	// 以起点时刻为准重算分钟数 —— 调用间隔不均匀（高频/低频唤醒）都不会失真。
	// since 为空表示「当前没有欠账在计时」，此时必须返回 0：
	// policy_debt 列可能残留旧逻辑写入的值，不能拿它当真相。
	if !since.Valid {
		st.DeferredMinutes = 0
		return st, nil
	}
	st.DeferredMinutes = int(time.Since(since.Time).Minutes())
	if st.DeferredMinutes < 0 {
		st.DeferredMinutes = 0
	}
	return st, nil
}

// AdvancePolicyDebt 推进欠账状态并返回新值。
//
// **按持续时长计，不按调用次数计。** 这是关键设计：
// planner 会被 edge 触发频繁唤醒（实测任务 17 在 22 分钟内唤醒 8 次），
// 若按「每次调用 +1」计，欠账会在几十分钟内暴涨到上限、提示词直接跳到强制，
// 而任务其实才刚越过阈值。按时间计才是"这条路线多久没进展"的真实语义。
//
// 语义：
//   - 未测数明显下降 → 确实在补测，清空起点（欠账归零）
//   - 未测数没下降 → 若起点为空则置为现在；若已置位则保持（时长自然增长）
//   - 首次（base=0）→ 只记基线，不算欠账
func (d *DB) AdvancePolicyDebt(id string, currentUntested int) (PolicyDebtState, error) {
	var base int
	var since sql.NullTime
	err := d.QueryRow(`SELECT COALESCE(policy_debt_base,0), policy_debt_since
FROM tasks WHERE id::text=$1 AND deleted_at IS NULL`, id).Scan(&base, &since)
	if err == sql.ErrNoRows {
		return PolicyDebtState{}, nil
	}
	if err != nil {
		return PolicyDebtState{}, err
	}

	if base == 0 {
		// 首次：只记基线。
		if _, err := d.Exec(`UPDATE tasks SET policy_debt_base=$2 WHERE id::text=$1`, id, currentUntested); err != nil {
			return PolicyDebtState{}, err
		}
		return PolicyDebtState{Base: currentUntested}, nil
	}

	// 最低下降幅度：max(3, 基线的 10%)。微小波动（深挖时顺手锚定两三个资产）
	// 不足以抵掉欠账，否则模型可以永远"证明自己在补测"。
	needDrop := base / 10
	if needDrop < 3 {
		needDrop = 3
	}
	if base-currentUntested >= needDrop {
		// 真的在补测：清空起点，基线跟到新低点。
		if _, err := d.Exec(`UPDATE tasks SET policy_debt=0, policy_debt_base=$2, policy_debt_since=NULL
WHERE id::text=$1`, id, currentUntested); err != nil {
			return PolicyDebtState{}, err
		}
		return PolicyDebtState{Base: currentUntested}, nil
	}

	// 没改善：起点为空则置位（欠账开始计时），已置位则保持。
	if !since.Valid {
		if _, err := d.Exec(`UPDATE tasks SET policy_debt_since=now(), policy_debt_base=$2
WHERE id::text=$1`, id, currentUntested); err != nil {
			return PolicyDebtState{}, err
		}
		return PolicyDebtState{DeferredMinutes: 0, Base: currentUntested}, nil
	}
	// 已在计时：把当前分钟数落到 policy_debt 便于外部只读查询，起点不动。
	minutes := int(time.Since(since.Time).Minutes())
	if minutes < 0 {
		minutes = 0
	}
	_, err = d.Exec(`UPDATE tasks SET policy_debt=$2, policy_debt_base=$3 WHERE id::text=$1`,
		id, minutes, currentUntested)
	return PolicyDebtState{DeferredMinutes: minutes, Base: currentUntested}, err
}

// SetTaskExplorationPolicy 写入策略与阈值。空 policy 视为 balanced。
func (d *DB) SetTaskExplorationPolicy(id, policy string, th TaskPolicyThresholds) error {
	if policy == "" {
		policy = "default"
	}
	_, err := d.Exec(`UPDATE tasks SET exploration_policy=$2,
       untested_min_count=$3, untested_pct=$4, stale_minutes=$5, dry_run_streak=$6
WHERE id::text=$1 AND deleted_at IS NULL`,
		id, policy, th.UntestedMinCount, th.UntestedPct, th.StaleMinutes, th.DryRunStreak)
	return err
}

// TaskStatus 只取任务当前的真实 status，绕过内存态。
//
// 定时器执行失败后要用它复查：内存快照可能还是旧值（任务刚完成但 manager
// 尚未同步），据此判断「该不该放弃重试」会得出结论相反的结果。
// 任务不存在/已删除时 ok=false。
func (d *DB) TaskStatus(id string) (string, bool) {
	var status string
	err := d.QueryRow(`SELECT status FROM tasks WHERE id::text=$1 AND deleted_at IS NULL`, id).Scan(&status)
	if err != nil {
		return "", false
	}
	return status, true
}

// TaskTimer 读取任务的当前定时设定。没有定时时返回 (nil, "", nil)。
func (d *DB) TaskTimer(id string) (*time.Time, string, error) {
	var at *time.Time
	var action string
	err := d.QueryRow(`SELECT scheduled_at, COALESCE(scheduled_action,'')
FROM tasks WHERE id::text=$1 AND deleted_at IS NULL`, id).Scan(&at, &action)
	if err == sql.ErrNoRows {
		return nil, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	return at, action, nil
}

// SetTaskTimer 设置/清除任务定时器。
// at 为零值（或 action 为空）表示清除。
func (d *DB) SetTaskTimer(id string, at *time.Time, action string) error {
	if action != "" && action != "pause" && action != "resume" {
		return fmt.Errorf("action 只支持 pause 或 resume")
	}
	var atArg any
	if at == nil || action == "" {
		atArg = nil
		action = ""
	} else {
		atArg = *at
	}
	_, err := d.Exec(`UPDATE tasks SET scheduled_at=$2, scheduled_action=$3 WHERE id::text=$1 AND deleted_at IS NULL`,
		id, atArg, action)
	return err
}

// ClearTaskTimer 在定时器执行完成后清空，避免重复触发。
// 带 action 条件是为了幂等：如果用户在执行前已改过定时器，不要把新设定的也清掉。
func (d *DB) ClearTaskTimer(id string, action string) error {
	_, err := d.Exec(`UPDATE tasks SET scheduled_at=NULL, scheduled_action=''
WHERE id::text=$1 AND scheduled_action=$2`, id, action)
	return err
}

// TaskFallbackApproval 只取「模型兜底审批」开关，供拦截链路在每次工具调用前快速判定。
// 独立成窄查询而不是 GetTask：拦截在工具调用热路径上，只需要一个 bool，
// 不该为此拉整行 + hydrate。任务不存在/已删除时返回 false。
func (d *DB) TaskFallbackApproval(id string) bool {
	var on bool
	err := d.QueryRow(
		`SELECT COALESCE(model_fallback_approval,false) FROM tasks WHERE id::text=$1 AND deleted_at IS NULL`, id,
	).Scan(&on)
	if err != nil {
		return false
	}
	return on
}

// GetTask returns one alive task (nil if not found/deleted).
func (d *DB) GetTask(id int64) (*Task, error) {
	t, err := scanTask(d.QueryRow(`SELECT `+taskCols+` FROM tasks WHERE id=$1 AND deleted_at IS NULL`, id))
	if err != nil {
		if err.Error() == "sql: no rows in result set" {
			return nil, nil
		}
		return nil, err
	}
	if err := d.hydrateTaskContext(t); err != nil {
		return nil, err
	}
	return t, nil
}

// SetPaused persists a task's paused flag.
func (d *DB) SetPaused(id int64, paused bool) error {
	_, _, err := d.SetPausedRuntime(id, paused)
	return err
}

// SetPausedRuntime persists a task's paused flag and, when pausing, folds any
// open execution segment into active_run_seconds. Keeping this in the DB helper
// makes direct callers safe even when they do not go through Manager pause
// orchestration.
func (d *DB) SetPausedRuntime(id int64, paused bool) (int64, *time.Time, error) {
	var active int64
	var started *time.Time
	err := d.QueryRow(`UPDATE tasks
SET paused=$1,
    active_run_seconds=active_run_seconds + CASE WHEN $1 AND run_segment_started_at IS NOT NULL THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - run_segment_started_at)))::bigint) ELSE 0 END,
    run_segment_started_at=CASE WHEN $1 THEN NULL ELSE run_segment_started_at END
WHERE id=$2
RETURNING active_run_seconds, run_segment_started_at`, paused, id).Scan(&active, &started)
	if err == sql.ErrNoRows {
		return 0, nil, nil
	}
	return active, started, err
}

// StartTaskRunSegment begins the currently active execution segment. It is
// idempotent and refuses to start while a task is paused or waiting in the
// concurrency queue.
func (d *DB) StartTaskRunSegment(id int64) (int64, *time.Time, error) {
	var active int64
	var started *time.Time
	err := d.QueryRow(`UPDATE tasks
SET run_segment_started_at=COALESCE(run_segment_started_at, now())
WHERE id=$1 AND deleted_at IS NULL AND status IN ('created','running') AND NOT paused AND NOT queued
RETURNING active_run_seconds, run_segment_started_at`, id).Scan(&active, &started)
	if err == sql.ErrNoRows {
		err = d.QueryRow(`SELECT active_run_seconds, run_segment_started_at FROM tasks WHERE id=$1`, id).Scan(&active, &started)
		if err == sql.ErrNoRows {
			return 0, nil, nil
		}
	}
	return active, started, err
}

// FinalizeTaskRunSegment folds the current segment into active_run_seconds.
// A NULL segment makes this a safe no-op for repeated pause/terminal calls.
func (d *DB) FinalizeTaskRunSegment(id int64) (int64, *time.Time, error) {
	var active int64
	var started *time.Time
	err := d.QueryRow(`UPDATE tasks
SET active_run_seconds=active_run_seconds + GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - run_segment_started_at)))::bigint),
    run_segment_started_at=NULL
WHERE id=$1 AND run_segment_started_at IS NOT NULL
RETURNING active_run_seconds, run_segment_started_at`, id).Scan(&active, &started)
	if err == sql.ErrNoRows {
		err = d.QueryRow(`SELECT active_run_seconds, run_segment_started_at FROM tasks WHERE id=$1`, id).Scan(&active, &started)
		if err == sql.ErrNoRows {
			return 0, nil, nil
		}
	}
	return active, started, err
}

// Enqueue places a task at the tail of the persistent admission queue. Repeating
// the operation while it is already queued keeps its original FIFO position.
func (d *DB) Enqueue(id int64, mode string) error {
	if mode != "bootstrap" && mode != "resume" {
		return fmt.Errorf("invalid queue mode %q", mode)
	}
	_, err := d.Exec(`UPDATE tasks
SET queued=true,
    queued_at=CASE WHEN queued THEN COALESCE(queued_at, now()) ELSE now() END,
    active_run_seconds=active_run_seconds + CASE WHEN run_segment_started_at IS NOT NULL THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - run_segment_started_at)))::bigint) ELSE 0 END,
    run_segment_started_at=NULL,
    queue_mode=CASE
        WHEN queue_mode='bootstrap' OR $2='bootstrap' THEN 'bootstrap'
        ELSE 'resume'
    END
WHERE id=$1`, id, mode)
	return err
}

// Dequeue removes the concurrency hold. clearMode is false when a user pauses a
// queued task, preserving whether its next admission must bootstrap or resume.
func (d *DB) Dequeue(id int64, clearMode bool) error {
	_, err := d.Exec(`UPDATE tasks
SET queued=false,
    queued_at=NULL,
    queue_mode=CASE WHEN $2 THEN '' ELSE queue_mode END
WHERE id=$1`, id, clearMode)
	return err
}

// SetQueued is the compatibility helper used by older callers and tests. New
// scheduling code should use Enqueue/Dequeue so FIFO metadata is explicit.
func (d *DB) SetQueued(id int64, queued bool) error {
	if queued {
		return d.Enqueue(id, "bootstrap")
	}
	return d.Dequeue(id, true)
}

// SetStatus updates a task's lifecycle status. Entering a terminal state
// (done/failed/timeout) stamps completed_at once (COALESCE keeps the first stamp
// stable); moving back to a non-terminal state clears it, so a re-run has no stale
// finish time.
func (d *DB) SetStatus(id int64, status string) error {
	_, _, err := d.SetStatusRuntime(id, status)
	return err
}

// SetStatusRuntime updates a task status and returns the committed runtime
// fields from the same UPDATE. Terminal transitions finalize any open segment.
func (d *DB) SetStatusRuntime(id int64, status string) (int64, *time.Time, error) {
	var active int64
	var started *time.Time
	err := d.QueryRow(`
UPDATE tasks
   SET status = $1,
       stop_reason = CASE WHEN $1 IN ('done','failed') OR ($1 NOT IN ('done','failed','timeout') AND status IN ('done','failed','timeout')) THEN '' ELSE stop_reason END,
       pause_reason = CASE WHEN $1 IN ('done','failed','timeout') THEN '' ELSE pause_reason END,
       completed_at = CASE WHEN $1 IN ('done','failed','timeout') THEN COALESCE(completed_at, now()) ELSE NULL END,
       active_run_seconds = active_run_seconds + CASE WHEN $1 IN ('done','failed','timeout') AND run_segment_started_at IS NOT NULL THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - run_segment_started_at)))::bigint) ELSE 0 END,
       run_segment_started_at = CASE WHEN $1 IN ('done','failed','timeout') THEN NULL ELSE run_segment_started_at END
 WHERE id = $2
 RETURNING active_run_seconds, run_segment_started_at`, status, id).Scan(&active, &started)
	if err == sql.ErrNoRows {
		return 0, nil, nil
	}
	return active, started, err
}

// SetTerminalStatusGuarded sets a terminal status only when the task is NOT already
// terminal, so a completed↔timeout race resolves to the first writer (won=true).
// Returns won=false (no error) when another terminal status already stuck — the
// caller then leaves it alone. Non-terminal transitions / re-run still use SetStatus.
func (d *DB) SetTerminalStatusGuarded(id int64, status string) (won bool, err error) {
	_, _, won, err = d.SetTerminalStatusGuardedRuntime(id, status)
	return won, err
}

// SetTerminalStatusGuardedRuntime is the runtime-returning form used by the
// Manager so it can mirror the terminal clock before any follow-up hydration.
func (d *DB) SetTerminalStatusGuardedRuntime(id int64, status string) (active int64, started *time.Time, won bool, err error) {
	return d.SetTerminalStatusGuardedReasonRuntime(id, status, "")
}

// SetTerminalStatusGuardedReasonRuntime 在落终态的同时写入停止原因（仅 timeout 保留原因）。
func (d *DB) SetTerminalStatusGuardedReasonRuntime(id int64, status, reason string) (active int64, started *time.Time, won bool, err error) {
	if status != "timeout" {
		reason = ""
	}

	err = d.QueryRow(`
UPDATE tasks
   SET status = $1,
       pause_reason = '',
       stop_reason = $3,
       completed_at = COALESCE(completed_at, now()),
       active_run_seconds = active_run_seconds + CASE WHEN run_segment_started_at IS NOT NULL THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - run_segment_started_at)))::bigint) ELSE 0 END,
       run_segment_started_at = NULL
 WHERE id = $2 AND status NOT IN ('done','failed','timeout')
 RETURNING active_run_seconds, run_segment_started_at`, status, id, reason).Scan(&active, &started)
	if err == sql.ErrNoRows {
		// Preserve the authoritative runtime fields for the losing terminal
		// writer. The guarded transition itself is still a no-op.
		err = d.QueryRow(`SELECT active_run_seconds, run_segment_started_at FROM tasks WHERE id=$1`, id).Scan(&active, &started)
		if err == sql.ErrNoRows {
			return 0, nil, false, nil
		}
		return active, started, false, err
	}
	return active, started, err == nil, err
}

// FinalizeAllOpenTaskRunSegments folds every still-open execution segment into
// active_run_seconds and closes it. Called on graceful shutdown: the segment's
// elapsed wall time is known right now, so dropping it at next startup would
// silently shrink the task's "已跑" by the whole segment (实测一次重启能把 22 分钟
// 抹成 0). Crash-path segments are still cleared by ClearOpenTaskRunSegments.
func (d *DB) FinalizeAllOpenTaskRunSegments() (int64, error) {
	res, err := d.Exec(`UPDATE tasks
SET active_run_seconds = active_run_seconds
    + CASE WHEN run_segment_started_at IS NOT NULL
           THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - run_segment_started_at)))::bigint)
           ELSE 0 END,
    run_segment_started_at = NULL
WHERE run_segment_started_at IS NOT NULL`)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// ClearOpenTaskRunSegments drops execution segments that were live when the
// process stopped. Their wall time is unknowable after a crash or deploy, so
// startup deliberately begins with no live segment; the engine starts a fresh
// segment only when it actually resumes work.
func (d *DB) ClearOpenTaskRunSegments() (int64, error) {
	res, err := d.Exec(`UPDATE tasks SET run_segment_started_at=NULL WHERE run_segment_started_at IS NOT NULL`)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// StampFirstRun records a task's first-real-run moment and computes its absolute
// deadline (= now + timeoutSeconds). Idempotent: only stamps when first_run_at is
// still NULL, so restarts / re-entries keep the original clock. timeoutSeconds<=0
// leaves deadline_at NULL (不限时). Returns the resulting deadline (nil = 不限/未变).
func (d *DB) StampFirstRun(id int64, timeoutSeconds int) (*time.Time, error) {
	var deadline *time.Time
	err := d.QueryRow(`
UPDATE tasks
   SET first_run_at = COALESCE(first_run_at, now()),
       deadline_at  = CASE
           WHEN first_run_at IS NOT NULL THEN deadline_at            -- 已盖过章：不动
           WHEN $2 > 0 THEN now() + make_interval(secs => $2)
           ELSE NULL END
 WHERE id = $1
 RETURNING deadline_at`, id, timeoutSeconds).Scan(&deadline)
	return deadline, err
}

// DeleteTask preserves the historical behavior: remove the task and its
// exploration subgraph while retaining global assets.
func (d *DB) DeleteTask(id int64) error {
	_, err := d.DeleteTaskCascade(id, false, false)
	return err
}

// DeleteTaskCascade hard-deletes a task and its exploration subgraph
// (nodes/edges/activity via ON DELETE CASCADE). Optional standalone findings and
// assets owned only by this task are deleted in the same transaction; shared
// assets are retained and only have this task id detached. deleteLLMRecords is
// optional to preserve callers of the original two-option API.
func (d *DB) DeleteTaskCascade(id int64, deleteAssets, deleteFindings bool, deleteLLMRecords ...bool) (TaskDeleteResult, error) {
	deleteRecords := len(deleteLLMRecords) > 0 && deleteLLMRecords[0]
	return d.DeleteTaskCascadePrepared(id, deleteAssets, deleteFindings, deleteRecords, nil)
}

// DeleteTaskCascadePrepared coordinates reversible external deletion with the
// PostgreSQL cascade. When prepare is non-nil, host ownership is resolved and
// prepare is invoked inside this transaction while asset and anchor writers are
// excluded. The locks remain held through commit, closing the window where a
// host could become shared after its traffic had already been staged.
//
// prepare must only stage reversible work. Any returned error or later database
// error rolls PostgreSQL back; the caller remains responsible for rolling back
// external work that its callback staged successfully.
func (d *DB) DeleteTaskCascadePrepared(
	id int64,
	deleteAssets, deleteFindings, deleteLLMRecords bool,
	prepare func(TaskDeletePreparation) error,
) (TaskDeleteResult, error) {
	var result TaskDeleteResult
	tx, err := d.Begin()
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	var expID int64
	if err := tx.QueryRow(`SELECT exploration_id FROM tasks WHERE id=$1 FOR UPDATE`, id).Scan(&expID); err != nil {
		if err == sql.ErrNoRows {
			return result, nil // already gone
		}
		return result, err
	}

	// SHARE ROW EXCLUSIVE conflicts with every INSERT/UPDATE/DELETE on these
	// tables and with another coordinated deletion. Taking both in one fixed order
	// prevents phantoms (a distinct asset row for the same host) as well as new
	// ownership/anchor references until the deletion transaction commits.
	if deleteAssets || prepare != nil {
		if _, err := tx.Exec(`LOCK TABLE assets, exploration_anchors IN SHARE ROW EXCLUSIVE MODE`); err != nil {
			return result, err
		}
	}
	if prepare != nil {
		hosts, err := hostsForTaskDeletion(tx, id, expID)
		if err != nil {
			return result, err
		}
		if err := prepare(TaskDeletePreparation{
			ExplorationID: expID,
			TrafficHosts:  hosts,
		}); err != nil {
			return result, err
		}
	}
	if deleteAssets {
		// Ownership is the union of explicit task_ids and this exploration's anchors.
		// An asset is deletable only when no other live task references it through
		// either mechanism. This covers legacy anchor-only seeds without destroying
		// evidence anchored by another task.
		res, err := tx.Exec(`
WITH candidate_assets AS (
  SELECT id FROM assets WHERE $1 = ANY(task_ids)
  UNION
  SELECT ea.asset_id
  FROM exploration_anchors ea
  JOIN exploration_nodes n ON n.id=ea.node_id
  WHERE n.exploration_id=$2
),
deletable AS (
  SELECT a.id
  FROM assets a
  JOIN candidate_assets c ON c.id=a.id
  WHERE NOT EXISTS (
    SELECT 1 FROM tasks t
    WHERE t.id<>$1 AND t.deleted_at IS NULL AND t.id=ANY(a.task_ids)
  ) AND NOT EXISTS (
    SELECT 1
    FROM exploration_anchors ea
    JOIN exploration_nodes n ON n.id=ea.node_id
    JOIN tasks t ON t.exploration_id=n.exploration_id
    WHERE ea.asset_id=a.id AND t.id<>$1 AND t.deleted_at IS NULL
  )
)
DELETE FROM assets a USING deletable d WHERE a.id=d.id`, id, expID)
		if err != nil {
			return result, err
		}
		result.AssetsDeleted, _ = res.RowsAffected()

		res, err = tx.Exec(`UPDATE assets SET task_ids = array_remove(task_ids, $1) WHERE $1 = ANY(task_ids)`, id)
		if err != nil {
			return result, err
		}
		result.AssetsDetached, _ = res.RowsAffected()
	}
	if deleteFindings {
		res, err := tx.Exec(`DELETE FROM findings WHERE task_id = $1`, id)
		if err != nil {
			return result, err
		}
		result.FindingsDeleted, _ = res.RowsAffected()
	}
	if deleteLLMRecords {
		res, err := tx.Exec(`DELETE FROM llm_records WHERE COALESCE(task_id,'')=$1`, strconv.FormatInt(id, 10))
		if err != nil {
			return result, err
		}
		result.LLMRecordsDeleted, _ = res.RowsAffected()
	}
	// intercept_pending.task_id 是 text 且没有指向 tasks 的外键，任务删除时不会级联，
	// 于是记录全部退化成"孤儿"：依然出现在「审批记录」页，状态停在 pending，
	// 点进去是个已不存在的任务，既无法处置也无法收敛（实测 1659 行里 1393 行是孤儿）。
	// 归档恢复路径（task_archives_restore.go）本来就清这张表，这里补齐同一处理。
	if _, err := tx.Exec(`DELETE FROM intercept_pending WHERE COALESCE(task_id,'')=$1`, strconv.FormatInt(id, 10)); err != nil {
		return result, err
	}
	// llm_usage (the token metering ledger) is intentionally NOT deleted with the
	// task — it is kept as historical accounting even after the task is gone.
	if _, err := tx.Exec(`DELETE FROM tasks WHERE id=$1`, id); err != nil {
		return result, err
	}
	if _, err := tx.Exec(`DELETE FROM explorations WHERE id=$1`, expID); err != nil {
		return result, err
	}
	return result, tx.Commit()
}

// ═══ ALKAID 增强 · [P-INTENT·D3] ═══
// 功能介绍：TasksWithProposed——任务列表"有待审意图"徽标数据源（01 册 D3 第七法；
//           双条件过滤与 exploration.go 的 proposedReviewFilter 一致）。
// 日期：2026-10-21

// TasksWithProposed 返回存在待审意图的任务 id 集合，供任务列表打"待审"标记/未读计数。
// 【增强·审核流 PR2】过滤片段复用 ProposedPendingFilter（pending 单一闸门，§3.6）。
func (d *DB) TasksWithProposed() (map[int64]int, error) {
	rows, err := d.Query(`SELECT t.id, COUNT(n.id) FROM tasks t
JOIN exploration_nodes n ON n.exploration_id=t.exploration_id
WHERE t.deleted_at IS NULL
  AND t.review_enabled
  AND ` + proposedPendingCols("n") + `
GROUP BY t.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]int{}
	for rows.Next() {
		var id int64
		var cnt int
		if err := rows.Scan(&id, &cnt); err != nil {
			return nil, err
		}
		out[id] = cnt
	}
	return out, rows.Err()
}

// 【增强·P-INTENT·D3】止

// TaskStallPolicy 读取停滞反思配置（0/空 = 用默认值）。
//
// 与 TaskExplorationPolicy 同理：planner 每轮都要读，单独走窄查询，
// 不为 3 个标量拉整行。
func (d *DB) TaskStallPolicy(id string) (mode string, minMinutes, minRounds int, err error) {
	err = d.QueryRow(`SELECT COALESCE(stall_review_mode,''),
       COALESCE(stall_min_minutes,0), COALESCE(stall_min_rounds,0)
FROM tasks WHERE id::text=$1 AND deleted_at IS NULL`, id).
		Scan(&mode, &minMinutes, &minRounds)
	if err == sql.ErrNoRows {
		return "", 0, 0, nil
	}
	return mode, minMinutes, minRounds, err
}

// SetTaskStallPolicy 保存任务级停滞反思配置。
func (d *DB) SetTaskStallPolicy(id, mode string, minMinutes, minRounds int) error {
	_, err := d.Exec(`UPDATE tasks SET stall_review_mode=$2, stall_min_minutes=$3, stall_min_rounds=$4
WHERE id::text=$1 AND deleted_at IS NULL`, id, mode, minMinutes, minRounds)
	return err
}
