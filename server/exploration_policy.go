// exploration_policy.go：任务级探索策略的 HTTP 接口。
// 主要函数/类型：
//   - getExplorationPolicy / setExplorationPolicy：读写档位与四个阈值。
//
// 策略本身在 agent/exploration_policy.go 里定义与解释；这一层只做 IO 与校验。

package server

import (
	"encoding/json"
	"net/http"

	"artex/agent"
	"artex/db"
)

type explorationPolicyDTO struct {
	Policy string `json:"policy"`
	// 实际生效的阈值（已合并档位默认值）——前端直接显示即可，不必自己算默认。
	Effective agent.PolicyThresholds `json:"effective"`
	// 任务级覆盖值（0 = 用档位默认）。前端高级设置面板编辑这三个字段。
	Override agent.PolicyThresholds `json:"override"`
}

func (s *Server) getExplorationPolicy(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	writeJSON(w, 200, s.policyDTO(t.ID))
}

func (s *Server) policyDTO(id string) explorationPolicyDTO {
	raw, th, err := s.m.pg.TaskExplorationPolicy(id)
	if err != nil {
		// 读失败不阻断界面：回落到 default（原版行为）。
		raw = string(agent.PolicyDefault)
	}
	override := agent.PolicyThresholds{
		UntestedMinCount: th.UntestedMinCount,
		UntestedPct:      th.UntestedPct,
		StaleMinutes:     th.StaleMinutes,
		DryRunStreak:     th.DryRunStreak,
	}
	policy := agent.NormalizePolicy(raw)
	return explorationPolicyDTO{
		Policy:    string(policy),
		Effective: agent.ResolveThresholds(policy, override),
		Override:  override,
	}
}

func (s *Server) setExplorationPolicy(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	var req struct {
		Policy   string                 `json:"policy"`
		Override agent.PolicyThresholds `json:"override"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}

	policy := agent.NormalizePolicy(req.Policy)
	// 阈值范围校验：超出合理区间的值一定是误填，直接挡掉比让它静默生效好。
	// 上界不是理论极限而是"再大就没意义"——比如占比 > 100% 永远触发不了。
	if v := req.Override.UntestedMinCount; v < 0 || v > 10000 {
		writeErr(w, 400, "未测资产数阈值需在 0–10000 之间（0 = 用档位默认）")
		return
	}
	if v := req.Override.UntestedPct; v < 0 || v > 100 {
		writeErr(w, 400, "未测占比阈值需在 0–100 之间（0 = 用档位默认）")
		return
	}
	if v := req.Override.StaleMinutes; v < 0 || v > 60*24*30 {
		writeErr(w, 400, "陈旧阈值需在 0–43200 分钟之间（0 = 用档位默认）")
		return
	}
	if v := req.Override.DryRunStreak; v < 0 || v > 100 {
		writeErr(w, 400, "空转次数阈值需在 0–100 之间（0 = 用档位默认）")
		return
	}

	if err := s.m.pg.SetTaskExplorationPolicy(t.ID, string(policy), db.TaskPolicyThresholds{
		UntestedMinCount: req.Override.UntestedMinCount,
		UntestedPct:      req.Override.UntestedPct,
		StaleMinutes:     req.Override.StaleMinutes,
		DryRunStreak:     req.Override.DryRunStreak,
	}); err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, s.policyDTO(t.ID))
}

// ── 停滞反思策略 ──

// stallPolicyDTO 是停滞反思配置的返回体。
//
// 同时返回「原始覆盖值」和「生效值」：前端表单要绑原始值（0 表示未覆盖），
// 而说明文案要展示真正生效的阈值，两者不能混。
type stallPolicyDTO struct {
	Mode       string `json:"mode"`
	MinMinutes int    `json:"min_minutes"` // 0 = 未覆盖
	MinRounds  int    `json:"min_rounds"`  // 0 = 未覆盖
	// Effective 是规整后真正生效的值。
	Effective struct {
		Mode       string `json:"mode"`
		MinMinutes int    `json:"min_minutes"`
		MinRounds  int    `json:"min_rounds"`
	} `json:"effective"`
}

func (s *Server) stallPolicyDTO(id string) stallPolicyDTO {
	mode, mins, rounds, err := s.m.pg.TaskStallPolicy(id)
	if err != nil {
		// 读失败不阻断界面：回落到默认策略。
		mode, mins, rounds = "", 0, 0
	}
	eff := agent.StallPolicyFromTask(mode, mins, rounds)
	out := stallPolicyDTO{Mode: mode, MinMinutes: mins, MinRounds: rounds}
	out.Effective.Mode = eff.Mode
	out.Effective.MinMinutes = eff.MinMinutes
	out.Effective.MinRounds = eff.MinRounds
	return out
}

// GET /api/tasks/{id}/stall-policy
func (s *Server) getStallPolicy(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	writeJSON(w, 200, s.stallPolicyDTO(t.ID))
}

// PUT /api/tasks/{id}/stall-policy
//
// 校验策略：不在白名单里的档位直接拒绝。这里不做"猜用户想填什么"的兜底——
// 一个拼错的档位如果静默回落到 balanced，用户会以为"我关了但它还在触发"。
func (s *Server) setStallPolicy(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	var req struct {
		Mode       string `json:"mode"`
		MinMinutes int    `json:"min_minutes"`
		MinRounds  int    `json:"min_rounds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	switch req.Mode {
	case "", agent.StallModeOff, agent.StallModeBalanced, agent.StallModeStrict:
	default:
		writeErr(w, 400, "停滞反思档位只能是 off / balanced / strict（空 = 用默认）")
		return
	}
	if req.MinMinutes < 0 || req.MinMinutes > 1440 {
		writeErr(w, 400, "停滞判定分钟数需在 0–1440 之间（0 = 用默认 20 分钟）")
		return
	}
	if req.MinRounds < 0 || req.MinRounds > 200 {
		writeErr(w, 400, "停滞判定轮次需在 0–200 之间（0 = 用默认 3 轮）")
		return
	}
	if err := s.m.pg.SetTaskStallPolicy(t.ID, req.Mode, req.MinMinutes, req.MinRounds); err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, s.stallPolicyDTO(t.ID))
}

// POST /api/tasks/{id}/refresh-scores
//
// 手动触发一次价值分重算。
//
// 为什么需要这个入口：
//   评分平时挂在「领单」热路径上（engine.claimNext），任务暂停/结束后就不再有
//   领单动作，界面上看到的分值会停在最后一次领单时的状态。用户改了阈值、
//   或想立刻看到最新评估时需要能主动刷一次。
func (s *Server) refreshScores(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	refreshed, err := t.Store.RefreshScores(r.Context(), t.ExpID)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	scores, _ := t.Store.ScoreByNode(r.Context(), t.ExpID)
	writeJSON(w, 200, map[string]any{
		// refreshed=false 表示图形未变化、跳过了重算（revision 相同）。
		"refreshed": refreshed,
		"scored":    len(scores),
	})
}
