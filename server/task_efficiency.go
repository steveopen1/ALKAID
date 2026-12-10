package server

import (
	"fmt"
	"net/http"
	"strconv"

	"artex/db"
)

// taskEfficiency 是任务「执行效率」看板的数据接口。
//
// 目标：让用户一眼看出「慢在哪」，而不是只看到进度条不动。
// 三块硬数据：
//  1. 时间去向 —— 观察窗口内的总工时 = LLM 往返 + 工具执行 + 空闲（窗口 × worker 数）
//  2. 谁在拖   —— 分角色 p50/p90 延迟与累计耗时（worker / planner / compactor / main）
//  3. 卡了多久 —— 最慢意图 Top10（含工具调用数、排队时长、LLM 与工具耗时拆分）
//
// 数据全部来自现有表（llm_usage / activity / exploration_nodes），不新增写入。
func (s *Server) taskEfficiency(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	hours := 24
	if v := r.URL.Query().Get("hours"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 168 {
			hours = n
		}
	}
	// 与 SSE 走同一套快照组装：HTTP 首帧 = SSE 第一帧，口径不会分叉。
	snap, err := s.TaskEfficiencySnapshot(t.ID, t, hours)
	if err != nil {
		writeErr(w, 500, "计算执行效率失败: "+err.Error())
		return
	}
	writeJSON(w, 200, snap)
}

// efficiencyDiagnosis 把数字翻译成「瓶颈在哪」的一句话结论。
// 只在比例超过阈值时才说，避免满屏正确的废话。
func efficiencyDiagnosis(e *db.TaskEfficiency, workers int) []string {
	out := []string{}
	total := e.TimeSplit.TotalSec
	if total <= 0 {
		total = 1
	}
	pct := func(v int64) float64 { return float64(v) * 100 / float64(total) }

	llmPct := pct(e.TimeSplit.LLMSec)
	idlePct := pct(e.TimeSplit.IdleSec)
	toolPct := pct(e.TimeSplit.ToolSec)

	// 1) 空闲优先说：队列供不上时，其他都次要。
	if idlePct >= 40 {
		out = append(out, fmt.Sprintf(
			"worker 有 %.0f%% 的时间在空闲 —— 队列供不上（planner 产出 < 消费速度，或任务已收尾）",
			idlePct))
	}
	// 2) LLM 往返占比
	if len(e.ByRole) > 0 {
		var w *db.EffRole
		for i := range e.ByRole {
			if e.ByRole[i].Role == "worker" {
				w = &e.ByRole[i]
				break
			}
		}
		if w != nil && w.Calls > 0 {
			out = append(out, fmt.Sprintf(
				"LLM 往返占 %.0f%%：worker 每次 %.1fs（p90 %.1fs），共 %d 次；单次成本由网关解码速度决定，减少往返次数才降得下来",
				llmPct, float64(w.AvgMS)/1000, float64(w.P90MS)/1000, w.Calls))
		}
		if p := findByRole(e.ByRole, "planner"); p != nil && p.Calls > 0 && p.AvgMS >= 20000 {
			out = append(out, fmt.Sprintf(
				"planner 每次 %.1fs、输出约 %d tokens（是 worker 的 %.1f 倍），规划轮期间会挤占 worker 的网关配额",
				float64(p.AvgMS)/1000, p.AvgOut, float64(p.AvgOut)/mathMax1(w.AvgOut)))
		}
	}
	// 3) 工具/网络耗时
	if toolPct >= 20 && len(e.TopTools) > 0 {
		top := e.TopTools[0]
		out = append(out, fmt.Sprintf(
			"工具执行占 %.0f%%：最重的是 %s（%d 次、平均 %.1fs、累计 %.0f 分钟）",
			toolPct, top.Tool, top.Calls, top.AvgSec, top.TotalSec/60))
	}
	// 4) 长尾意图
	if len(e.SlowIntents) > 0 && e.SlowIntents[0].Sec >= 600 {
		it := e.SlowIntents[0]
		out = append(out, fmt.Sprintf(
			"最慢意图 #%d 用了 %.1f 分钟（%d 次工具调用，其中 LLM %.1f 分、工具 %.1f 分）",
			it.ID, float64(it.Sec)/60, it.ToolCalls, float64(it.LLMSec)/60, float64(it.ToolSec)/60))
	}
	// 5) 上下文规模（压缩是否生效的体感指标）
	if n := len(e.ContextTrend); n > 0 {
		last := e.ContextTrend[n-1]
		if last.P90In > 120000 {
			out = append(out, fmt.Sprintf(
				"上下文 p90 = %dK tokens（偏高）：每次调用的 input 越大，首字延迟越高；检查 LLM profile 的 context_window_k 是否设得过大导致压缩不触发",
				last.P90In/1000))
		}
	}
	if len(out) == 0 {
		out = append(out, "当前没有明显瓶颈：时间主要花在有效执行上")
	}
	return out
}

func findByRole(rs []db.EffRole, role string) *db.EffRole {
	for i := range rs {
		if rs[i].Role == role {
			return &rs[i]
		}
	}
	return nil
}

func mathMax1(v int64) float64 {
	if v <= 0 {
		return 1
	}
	return float64(v)
}
