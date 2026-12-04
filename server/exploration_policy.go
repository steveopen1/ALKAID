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
