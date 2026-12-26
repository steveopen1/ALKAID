// task_metadata.go：更新任务列表级元数据（名称/置顶/审核开关）的 HTTP 端点。
// 主要函数/类型：
//   - updateTaskMetadata：PATCH 任务 name/pinned/review_auto/review_enabled/standing_intel，
//     关审核前须清空待审队列；翻转 standing_intel 时补下发/撤销常驻意图。
package server

import (
	"artex/db"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"unicode/utf8"
)

const (
	maxTaskNameRunes           = 200
	maxTaskMetadataRequestSize = 16 << 10
)

// updateTaskMetadata updates editable metadata and the live asset-sharing policy.
func (s *Server) updateTaskMetadata(w http.ResponseWriter, r *http.Request) {
	taskID := r.PathValue("id")
	if _, ok := s.m.Task(taskID); !ok {
		writeErr(w, http.StatusNotFound, "任务不存在")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxTaskMetadataRequestSize)
	var request struct {
		Name                  *string `json:"name"`
		Remark                *string `json:"remark"`
		Pinned                *bool   `json:"pinned"`
		ShareGlobalAssets     *bool   `json:"share_global_assets"`
		ReviewAuto            *bool   `json:"review_auto"`             // 【增强·P-REVIEW·D2b】自动审核开关
		ReviewEnabled         *bool   `json:"review_enabled"`          // 【增强·P-REVIEW·D2c】任务级审核总开关（m03934）
		ModelFallbackApproval *bool   `json:"model_fallback_approval"` // 任务级模型兜底审批开关
		StandingIntel         *bool   `json:"standing_intel"`          // 信息收集常驻开关（占 worker 槽位）
		StandingAgent         *string `json:"standing_agent"`          // 常驻意图执行器 executor_key（''=内置 recon）
		ScopeEnforcement      *bool   `json:"scope_enforcement"`       // 授权范围校验开关（默认开）
		WorkerCount           *int    `json:"worker_count"`            // 任务级 Worker 并发（0=跟随全局，1..50）
		ExecutorNodeID        *int64  `json:"executor_node_id"`        // 任务级执行节点；0=中心本地
	}
	if err := decode(r, &request); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeErr(w, http.StatusRequestEntityTooLarge, "请求正文过大")
		} else {
			writeErr(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	if request.Name == nil && request.Pinned == nil && request.Remark == nil && request.ShareGlobalAssets == nil && request.ReviewAuto == nil && request.ReviewEnabled == nil && request.ModelFallbackApproval == nil && request.StandingIntel == nil && request.StandingAgent == nil && request.ScopeEnforcement == nil && request.WorkerCount == nil && request.ExecutorNodeID == nil {
		writeErr(w, http.StatusBadRequest, "至少需要提供 name、pinned、remark、share_global_assets、review_auto、review_enabled、model_fallback_approval、standing_intel、standing_agent、scope_enforcement、worker_count 或 executor_node_id")
		return
	}
	if request.WorkerCount != nil && (*request.WorkerCount < 0 || *request.WorkerCount > db.MaxTaskWorkerCount) {
		writeErr(w, http.StatusBadRequest, fmt.Sprintf("worker_count 必须在 0 到 %d 之间", db.MaxTaskWorkerCount))
		return
	}
	if request.ExecutorNodeID != nil {
		if *request.ExecutorNodeID < 0 {
			writeErr(w, http.StatusBadRequest, "executor_node_id 无效")
			return
		}
		if *request.ExecutorNodeID > 0 {
			if err := s.m.pg.EnsureUsableExecutionNode(*request.ExecutorNodeID); err != nil {
				writeErr(w, http.StatusBadRequest, "所选执行节点不存在或已吊销")
				return
			}
		}
	}
	if request.Name != nil {
		name := strings.TrimSpace(*request.Name)
		if name == "" {
			writeErr(w, http.StatusBadRequest, "任务名称不能为空")
			return
		}
		if utf8.RuneCountInString(name) > maxTaskNameRunes {
			writeErr(w, http.StatusBadRequest, fmt.Sprintf("任务名称最多 %d 个字符", maxTaskNameRunes))
			return
		}
		request.Name = &name
	}
	if request.Remark != nil {
		// 【】备注归一：去空白 + 长度上限校验（server 侧拦一次，db 侧再兜一层）。
		remark, err := normalizeRemark(*request.Remark)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		request.Remark = &remark
	}
	// 【增强·审核流 §2.9.6】关闭审核前必须清空待审队列（pending）与待修订稿（rejected）：
	// 任一存在时返回 409 + 数量，要求先批准、修订重送或显式取消；否则 ReviewRunner 停用后
	// 会留下再也无法处置的孤儿稿。开启审核不校验（不回改已有 open，见 §10.1）。
	if request.ReviewEnabled != nil && !*request.ReviewEnabled {
		if t, ok := s.m.Task(taskID); ok && t.Store != nil {
			pend, _ := t.Store.ProposedIntents(1000)
			rej, _ := t.Store.RejectedIntents(1000)
			if len(pend)+len(rej) > 0 {
				writeErr(w, http.StatusConflict, fmt.Sprintf(
					"仍有 %d 条待审、%d 条待修订意图：请先批准、修订重送或显式取消（cancel_intent）后再关闭审核",
					len(pend), len(rej)))
				return
			}
		}
		// 关闭审核时一并关掉自动处置：自动处置完全依赖审核轮（sweep 只拾取
		// review_enabled 的任务），留着 true 就是个再也不生效的僵尸开关 ——
		// 面板上显示"自动审核中"却永远不动，正是「开了但没反应」的经典误判来源。
		off := false
		request.ReviewAuto = &off
	}
	// 反向缺口：审核是关的，却要把自动处置打开。这个组合同样造出僵尸开关 ——
	// 面板显示「自动审核中」，而 sweep 只拾取 review_enabled=true 的任务，审核轮
	// 永远不会跑。它与上面那个方向是同一个 bug 的两面，早期只堵了一面，实测
	// 对 review_enabled=false 的任务 PATCH {"review_auto":true} 仍能成功落库。
	//
	// 这里选择拒绝而不是「顺手把审核也打开」：开启审核会让任务开始拦截意图、
	// 把待审队列堆起来，这是用户没有明说的副作用，静默替人做决定不合适。
	//
	// 判定读数据库而不是内存态：内存里的 t.ReviewEnabled 可能与库不一致（重启、
	// 外部改库、并发 PATCH 都会造成），用它做闸门会误拒合法请求。审核开关是
	// 单表单列，读一次库的代价可以忽略。
	if request.ReviewAuto != nil && *request.ReviewAuto && request.ReviewEnabled == nil {
		var reviewEnabled bool
		if err := s.m.pg.QueryRow(`SELECT review_enabled FROM tasks WHERE id=$1`, taskID).Scan(&reviewEnabled); err == nil {
			if !reviewEnabled {
				writeErr(w, http.StatusConflict, "该任务未开启意图审核：请先开启 review_enabled，再开启自动处置（自动处置依赖审核轮，否则不会生效）")
				return
			}
		}
		// 查询失败不阻断：交给下面的 UpdateTaskMetadata 报出真实错误，
		// 而不是在这里假装「未开启审核」掩盖数据源故障。
	}
	if request.StandingAgent != nil {
		trimmed := strings.TrimSpace(*request.StandingAgent)
		// 空串 = 回到内置 recon；非空必须是可用执行器，否则落到常驻意图里只会静默回退。
		if err := validatePreAgent(s.m.pg, trimmed); err != nil {
			writeErr(w, http.StatusBadRequest, fmt.Sprintf("常驻执行器 %q 不可用（须为已启用自定义 agent 的 executor_key）", trimmed))
			return
		}
		request.StandingAgent = &trimmed
	}
	task, err := s.m.UpdateTaskMetadata(taskID, db.TaskPatch{Name: request.Name, Pinned: request.Pinned, Remark: request.Remark, ShareGlobalAssets: request.ShareGlobalAssets, ReviewAuto: request.ReviewAuto, ReviewEnabled: request.ReviewEnabled, ModelFallbackApproval: request.ModelFallbackApproval, StandingIntel: request.StandingIntel, StandingAgent: request.StandingAgent, ScopeEnforcement: request.ScopeEnforcement, WorkerCount: request.WorkerCount, ExecutorNodeID: request.ExecutorNodeID})
	if err != nil {
		writeErrRedacted(w, http.StatusInternalServerError, err.Error())
		return
	}
	if task == nil {
		writeErr(w, http.StatusNotFound, "任务不存在")
		return
	}
	// 「信息收集常驻」开关的运行中副作用：开 → 补下发一条（若还没有在队的）；
	// 关 → 撤掉还没被领取的那条（在跑的让它跑完，结算时开关已是 false 不会重排）。
	// 放在落库之后：DB 是唯一真源，即便这里失败也只是「本轮不生效」，下次心跳/重开仍按
	// 库里状态走，不会出现内存开关与库不一致。
	if request.StandingIntel != nil && task.Store != nil {
		if *request.StandingIntel {
			if active, err := task.Store.HasActiveStandingIntent(); err == nil && !active {
				s.seedStandingIntent(task)
				task.Notify()
			}
		} else {
			if n, err := task.Store.StopOpenStandingIntents(); err != nil {
				log.Printf("[standing] task %s: 撤销排队中的常驻意图失败: %v", taskID, err)
			} else if n > 0 {
				log.Printf("[standing] task %s: 已撤销 %d 条排队中的常驻意图", taskID, n)
			}
			task.Notify()
		}
	}
	if request.WorkerCount != nil {
		s.engine.ReconcileWorkers(task)
	}
	dto := taskDTO(task, s.resolvedTaskStatus(task))
	dto.WorkerActualCount, dto.WorkerTargetCount = s.engine.WorkerCounts(task)
	writeJSON(w, http.StatusOK, dto)
}
