// task_timer.go：任务级一次性定时开关（类似空调的「定时开/关」）。
// 主要函数/类型：
//   - fireTaskTimers：Scheduler tick 调用，取出到点的定时器并执行一次。
//   - drainTaskTimers：逐个执行并把结果写进审计日志。
//
// 语义边界（改动时必须守住）：
//  1. 只做「一次」：执行后立即清空 scheduled_at/scheduled_action，绝不重复触发。
//  2. 只做 pause / resume：与 /api/tasks/{id}/control 完全同一个动作，
//     不引入第二套启停逻辑，否则「手动暂停」和「定时暂停」会出现状态不一致。
//  3. 终态任务跳过：已完成/已归档的任务定时「暂停」没有意义，清掉定时器即可，
//     不要报错刷屏。
//  4. 过期补执行：服务停机期间错过的定时器，重启后第一轮 tick 就会执行。
//     静默丢弃等于用户的意图被吃掉 —— 那比"晚执行"更糟。
//
// ⚠️ 最容易被忽略的边界：**任务在定时到点前就完成了**。
//    典型场景：设了「2 小时后关闭」，但任务 30 分钟就跑完。
//    此时必须清掉定时器且不做任何状态改动。
//
//    这里有个致死陷阱：applyTaskControl 的第一道判断读的是**内存 lifecycle**，
//    而内存可能滞后于 DB。实测踩过——DB 已 done、内存仍是 paused，于是
//    applyTaskControl 走「已经暂停」分支直接返回成功，定时器被当成执行成功清掉，
//    任务被留下 done+paused=true 的脏状态。
//
//    所以门禁必须**在动手前直接查 DB**（见 fireOneTaskTimer 的前置检查），
//    不能依赖内存快照，也不能只在失败后补救。
package server

import (
	"encoding/json"
	"net/http"
	"time"

	"artex/db"
	"artex/xlog"
)

// taskTimerSweepLimit 单轮最多处理多少条定时器。正常场景一两条，
// 限制只是防御「几千个任务同时到点」时把一轮 tick 拖长。
const taskTimerSweepLimit = 50

// fireTaskTimers 执行所有已到点的任务定时器。由 Scheduler.step 每 5 秒调用。
func (sc *Scheduler) fireTaskTimers() {
	timers, err := sc.pg.DueTaskTimers(taskTimerSweepLimit)
	if err != nil {
		xlog.Oncef("task-timer", 5*time.Minute, xlog.LevelError,
			"[task-timer] 查询到期定时器失败: %v", err)
		return
	}
	for _, tm := range timers {
		sc.fireOneTaskTimer(tm)
	}
}

// fireOneTaskTimer 执行单条定时器。
//
// 先清定时器再动作，还是先动作再清？这里选**先动作、成功后清**：
// 如果先清再动作而动作失败（比如任务正在删除），用户的定时意图就永久丢了。
// 失败时保留定时器，下一轮 tick 会重试 —— 代价是可能的重复尝试，
// 但 applyTaskControl 本身对「已是目标状态」是幂等的。
func (sc *Scheduler) fireOneTaskTimer(tm db.TaskTimer) {
	t, ok := sc.s.m.Task(tm.ID)
	if !ok {
		// 任务已删除：清掉定时器，别让它一直占着队列。
		_ = sc.pg.ClearTaskTimer(tm.ID, tm.Action)
		return
	}

	label := "关闭"
	if tm.Action == "resume" {
		label = "开启"
	}

	// ── 前置门禁：以 **DB 真实状态** 为准，不看内存快照 ──
	//
	// 为什么必须这样：applyTaskControl 的第一个判断用的是内存 lifecycle，
	// 而内存可能滞后于 DB（任务刚在别处完成、manager 尚未同步）。
	// 实测踩过这个坑——DB 已 done、内存仍是 paused，于是 applyTaskControl 走
	// 「已经暂停」分支直接返回成功，定时器被当成"执行成功"清掉，
	// 任务被标成 done+paused=true 的脏状态。
	//
	// 因此定时器在动手前自己查一次 DB：终态就直接丢弃，绝不进入控制链路。
	status, ok := sc.pg.TaskStatus(tm.ID)
	if !ok {
		// 任务已删除：清掉定时器，别让它一直占着队列。
		_ = sc.pg.ClearTaskTimer(tm.ID, tm.Action)
		return
	}
	if isTerminalStatus(status) {
		// 终态任务的「定时开启」是合理的：用户想让它在那个时间点自动接着扫。
		// 等价于到点自动点一下「继续扫描」（走 continue 通道重新 admit）。
		// 「定时关闭」则毫无意义 —— 任务早结束了，丢弃即可。
		if tm.Action == "pause" {
			_ = sc.pg.ClearTaskTimer(tm.ID, tm.Action)
			xlog.Oncef("task-timer-settled-"+tm.ID, 0, xlog.LevelInfo,
				"[task-timer] 任务 %s 在定时%s前已完成（status=%s），丢弃定时", tm.ID, label, status)
			return
		}
		// action == "resume" 落到下面继续执行；applyTaskControl 的 continue 分支
		// 接受终态任务（requirePaused=false）。
	}

	// 终态任务的 resume 必须走 continue（它才接受终态任务）；普通任务仍用 resume
	// （requirePaused=true，语义是「撤销暂停」）。
	action := tm.Action
	if action == "resume" && isTerminalStatus(status) {
		action = "continue"
	}
	if _, err := sc.s.applyTaskControl(t, action); err != nil {
		// 失败分两类，处理完全不同：
		//
		//   a) 任务在此刻之后变成终态/正在删除 —— 终止性失败，必须清掉定时器，
		//      否则每 5 秒重试一次、永远重试。
		//   b) 其它瞬时冲突（如并发准入的短暂拒绝）—— 保留定时器，下一轮重试。
		if s2, ok := sc.pg.TaskStatus(tm.ID); !ok || isTerminalStatus(s2) {
			_ = sc.pg.ClearTaskTimer(tm.ID, tm.Action)
			xlog.Oncef("task-timer-settled-"+tm.ID, 0, xlog.LevelInfo,
				"[task-timer] 任务 %s 在定时%s前已结束（status=%s），丢弃定时", tm.ID, label, s2)
			return
		}
		xlog.Oncef("task-timer-fail-"+tm.ID, 30*time.Second, xlog.LevelWarn,
			"[task-timer] 任务 %s 定时%s失败（将重试）: %v", tm.ID, label, err)
		return
	}

	// 成功后才清。带 action 条件：若用户在此期间改过定时器，不要误清新设定。
	_ = sc.pg.ClearTaskTimer(tm.ID, tm.Action)
	xlog.Oncef("task-timer-done-"+tm.ID, 0, xlog.LevelInfo,
		"[task-timer] 任务 %s 已按定时%s", tm.ID, label)
}

// ── HTTP 接口 ──

// taskTimerDTO 是定时器的对外形态。remaining_seconds 由服务端算好，
// 前端不用自己拿 scheduled_at 减当前时间（客户端时钟可能不准）。
type taskTimerDTO struct {
	ScheduledAt     string `json:"scheduled_at,omitempty"`
	Action          string `json:"action,omitempty"`
	RemainingSecond int64  `json:"remaining_seconds"`
}

func (s *Server) getTaskTimer(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	at, action, err := s.m.pg.TaskTimer(t.ID)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, taskTimerDTO{}.fill(at, action))
}

// fill 把 DB 里的两列转成对前端友好的形态。
// remaining_seconds 由服务端算好：客户端时钟可能不准，"还剩多久"必须以服务端为准。
func (d taskTimerDTO) fill(at *time.Time, action string) taskTimerDTO {
	if at == nil || action == "" {
		return taskTimerDTO{}
	}
	remaining := int64(at.Sub(time.Now()).Seconds())
	if remaining < 0 {
		remaining = 0
	}
	return taskTimerDTO{
		ScheduledAt:     at.Format(time.RFC3339),
		Action:          action,
		RemainingSecond: remaining,
	}
}

// setTaskTimer 设置或清除定时器。
//
// 请求体：{"action":"pause|resume","after_seconds":1800} 或 {"action":""} 清除。
// 只接受相对秒数而非绝对时间：前端选「0 小时 30 分钟」，换算放在服务端，
// 避免客户端时钟偏差把「30 分钟后」变成「29 分 40 秒后」。
func (s *Server) setTaskTimer(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	var req struct {
		Action       string `json:"action"`
		AfterSeconds int64  `json:"after_seconds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}

	// 清除
	if req.Action == "" {
		if err := s.m.pg.SetTaskTimer(t.ID, nil, ""); err != nil {
			writeErrRedacted(w, 500, err.Error())
			return
		}
		writeJSON(w, 200, taskTimerDTO{})
		return
	}

	if req.Action != "pause" && req.Action != "resume" {
		writeErr(w, 400, "action 只支持 pause、resume 或空（清除）")
		return
	}
	// 上限 30 天：再长的"定时"已经不是临时意图，应该用日历计划窗口。
	const maxAfter = int64(30 * 24 * 3600)
	if req.AfterSeconds < 60 || req.AfterSeconds > maxAfter {
		writeErr(w, 400, "定时时长需在 1 分钟到 30 天之间")
		return
	}

	// 终态任务**只接受定时开启**：已完成的任务再"定时暂停"没有语义，
	// 但"定时重新开始扫描"是合理的（等价于到点自动点一下「继续扫描」）。
	// 查 DB 而不是内存快照 —— 内存可能滞后，用旧值会得出相反结论。
	if status, ok := s.m.pg.TaskStatus(t.ID); !ok || isTerminalStatus(status) {
		if req.Action == "pause" {
			writeErr(w, 409, "已完成的任务不能定时关闭，只能定时开启（重新扫描）")
			return
		}
	}

	at := time.Now().Add(time.Duration(req.AfterSeconds) * time.Second)
	if err := s.m.pg.SetTaskTimer(t.ID, &at, req.Action); err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, taskTimerDTO{}.fill(&at, req.Action))
}
