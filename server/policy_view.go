// policy_view.go：任务「目标 / 约束 / 策略 × 意图」的可视化聚合。
// 主要函数/类型：
//   - policyView：一次性返回三视图所需的全部数据（目标、约束、策略、意图台账、真实边）。
//
// 设计约束（很重要）：**只画数据里真实存在的关系**。
// 意图与目标/约束之间没有结构化的边（意图 payload 只有 summary / asset_ids /
// source_finding_id），所以本接口不臆造「这条意图推进了哪个目标」这类关联 ——
// 那需要 LLM 判定，会引入成本和不确定性。
//
// 能算的是这些客观事实：
//   - 意图 ↔ 资产（payload.asset_ids）
//   - 意图 ↔ 上游（derived_from / spawns 边）
//   - 意图 → 产出（yields 边）
//   - 某意图是否「空转」（没有任何 yields）
//   - 当前策略阈值是否越界、欠账几轮
// 前端用这些真实数据 + 状态高亮来表达「谁在推进、谁在空转、谁被约束挡住」。
package server

import (
	"encoding/json"
	"net/http"
	"sort"
	"strconv"

	"artex/agent"
	"artex/db"
)

// ── DTO ──

type policyViewIntent struct {
	ID       string `json:"id"`
	Summary  string `json:"summary"`
	State    string `json:"state"`
	Priority int    `json:"priority"`
	Origin   string `json:"origin"`
	TS       string `json:"ts"`
	// AssetIDs 是本意图点名要测的资产（真实关联，来自 payload）。
	AssetIDs []int64 `json:"asset_ids"`
	// Upstream 是派生自哪些上游节点（真实边）。
	Upstream []string `json:"upstream"`
	// Yields 是产出了哪些事实/发现（真实边）。
	Yields []string `json:"yields"`
	// DryRun 表示这条意图没有任何产出 —— 空转的直接证据。
	DryRun bool `json:"dry_run"`
}

type policyViewGoal struct {
	ID    string `json:"id"`
	Text  string `json:"text"`
	State string `json:"state"`
}

type policyViewConstraint struct {
	ID   int64  `json:"id"`
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type policyViewPolicy struct {
	Policy    string                  `json:"policy"`
	Label     string                  `json:"label"`
	Effective agent.PolicyThresholds  `json:"effective"`
	Override  agent.PolicyThresholds  `json:"override"`
	Debt      db.PolicyDebtState      `json:"debt"`
}

// policyViewStatus 是能算出来的「当前是否处于压力下」。
type policyViewStatus struct {
	// Untested 是零事实锚点的资产数（来自 untested_surface）。
	Untested int `json:"untested"`
	// UntestedPct 是占范围内资产总数的百分比。
	UntestedPct int `json:"untested_pct"`
	// SitesWithoutEndpoints 是有站点但零接口枚举的数量。
	SitesWithoutEndpoints int `json:"sites_without_endpoints"`
	// DryRunStreak 是最近连续无产出的意图数。
	DryRunStreak int `json:"dry_run_streak"`
	// Overdue 表示当前是否已越过策略阈值（应与 planner 的判定一致）。
	Overdue bool `json:"overdue"`
	// DebtMinutes 是已连续让位的分钟数。
	DebtMinutes int `json:"debt_minutes"`
	// Reasons 是越界的具体原因（人能读懂的一句话列表）。
	Reasons []string `json:"reasons"`
}

type policyViewDTO struct {
	Goals       []policyViewGoal       `json:"goals"`
	Constraints []policyViewConstraint `json:"constraints"`
	Policy      policyViewPolicy       `json:"policy"`
	Status      policyViewStatus       `json:"status"`
	Intents     []policyViewIntent     `json:"intents"`
	// Assets 是意图涉及到的资产（id → 可读标签），前端画联线用。
	Assets map[string]string `json:"assets"`
}

// policyView 聚合三视图数据。
func (s *Server) policyView(w http.ResponseWriter, r *http.Request) {
	t, ok := s.m.Task(r.PathValue("id"))
	if !ok {
		writeErr(w, 404, "任务不存在")
		return
	}
	view, err := s.buildPolicyView(t)
	if err != nil {
		writeErrRedacted(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, view)
}

func (s *Server) buildPolicyView(t *Task) (*policyViewDTO, error) {
	out := &policyViewDTO{
		Goals:       []policyViewGoal{},
		Constraints: []policyViewConstraint{},
		Intents:     []policyViewIntent{},
		Assets:      map[string]string{},
	}

	// ── 目标 ──
	if goals, err := t.Store.ListByKind(db.KindGoal, 100); err == nil {
		for _, g := range goals {
			var p struct {
				Text string `json:"text"`
			}
			_ = json.Unmarshal(g.Payload, &p)
			out.Goals = append(out.Goals, policyViewGoal{
				ID: strconv.FormatInt(g.ID, 10), Text: p.Text, State: g.State,
			})
		}
	}

	// ── 约束 ──
	if cons, err := t.Store.ListConstraints(); err == nil {
		for _, c := range cons {
			out.Constraints = append(out.Constraints, policyViewConstraint{
				ID: c.ID, Kind: c.Kind, Text: c.Text,
			})
		}
	}

	// ── 策略 ──
	raw, th, _ := s.m.pg.TaskExplorationPolicy(t.ID)
	policy := agent.NormalizePolicy(raw)
	override := agent.PolicyThresholds{
		UntestedMinCount: th.UntestedMinCount, UntestedPct: th.UntestedPct,
		StaleMinutes: th.StaleMinutes, DryRunStreak: th.DryRunStreak,
	}
	debt, _ := s.m.pg.TaskPolicyDebt(t.ID)
	out.Policy = policyViewPolicy{
		Policy: string(policy), Label: agent.PolicyLabel(policy),
		Effective: agent.ResolveThresholds(policy, override),
		Override:  override,
		Debt:      debt,
	}

	// ── 意图台账 + 真实边 ──
	intents, err := t.Store.ListByKind(db.KindIntent, 200)
	if err != nil {
		return out, nil // 意图列表失败不该让整页崩，返回已算好的部分
	}
	edges, _ := t.Store.Edges(20000)
	upstreamOf := map[int64][]string{}
	yieldsOf := map[int64][]string{}
	for _, e := range edges {
		switch e.Rel {
		case db.RelDerivedFrom, db.RelSpawns:
			upstreamOf[e.To] = append(upstreamOf[e.To], strconv.FormatInt(e.From, 10))
		case db.RelYields:
			yieldsOf[e.From] = append(yieldsOf[e.From], strconv.FormatInt(e.To, 10))
		}
	}

	assetIDSet := map[int64]struct{}{}
	for _, n := range intents {
		var p struct {
			Summary  string  `json:"summary"`
			AssetIDs []int64 `json:"asset_ids"`
			TargetID []int64 `json:"target_ids"` // 旧字段兼容
		}
		_ = json.Unmarshal(n.Payload, &p)
		assets := p.AssetIDs
		if len(assets) == 0 {
			assets = p.TargetID
		}
		if assets == nil {
			assets = []int64{}
		}
		for _, a := range assets {
			assetIDSet[a] = struct{}{}
		}
		// 必须显式兜空数组：map 查不到时返回 nil，序列化成 JSON null，
		// 前端 .length 会直接抛异常（实测踩到）。
		ups := upstreamOf[n.ID]
		if ups == nil {
			ups = []string{}
		}
		ys := yieldsOf[n.ID]
		if ys == nil {
			ys = []string{}
		}
		out.Intents = append(out.Intents, policyViewIntent{
			ID:       strconv.FormatInt(n.ID, 10),
			Summary:  p.Summary,
			State:    n.State,
			Priority: n.Priority,
			Origin:   n.Origin,
			TS:       rfc3339(n.CreatedAt),
			AssetIDs: assets,
			Upstream: ups,
			Yields:   ys,
			// 空转只对「已结束」的意图有意义：还在跑的还没产出是正常的。
			DryRun: isSettledIntent(n.State) && len(yieldsOf[n.ID]) == 0,
		})
	}

	// ── 资产标签 ──
	if len(assetIDSet) > 0 {
		ids := make([]int64, 0, len(assetIDSet))
		for id := range assetIDSet {
			ids = append(ids, id)
		}
		if resolved := s.resolveAssetIDs(ids); resolved != nil {
			for id, a := range resolved {
				if a == nil {
					continue
				}
				label := a.URL
				if label == "" {
					label = a.Domain
				}
				if label == "" {
					label = a.IP
				}
				if label == "" {
					label = a.AppName
				}
				if label == "" {
					label = a.RootDomain
				}
				out.Assets[strconv.FormatInt(id, 10)] = label
			}
		}
	}

	// ── 状态（与 planner 同源计算，避免界面上说的和模型看到的不一致）──
	out.Status = s.computePolicyStatus(t, out.Policy.Effective, out.Intents)
	return out, nil
}

// isSettledIntent 判断意图是否已跑完（结束态才谈得上"空转"）。
//
// 刻意排除 deleted / cancelled：这两类是被人为取消或删除的，没跑完不该算
// 「空转」——把它们计入会让空转率虚高，误导判断（实测看到一个 14 个资产的
// 意图因为被删而被标成空转）。
func isSettledIntent(state string) bool {
	switch state {
	case "done", "exhausted", "blocked", "stopped":
		return true
	}
	return false
}

// computePolicyStatus 算出当前是否处于策略压力下。
//
// 刻意复用与 planner 相同的输入（untested_surface / dry_run_streak / 阈值），
// 否则会出现「界面显示正常、模型却被强制转」或反之的矛盾。
func (s *Server) computePolicyStatus(t *Task, th agent.PolicyThresholds, intents []policyViewIntent) policyViewStatus {
	st := policyViewStatus{Reasons: []string{}}
	as := s.m.pg.Assets()
	if as == nil {
		return st
	}

	if surface, err := as.UntestedSurfaceWithSources(t.ExpID, th.StaleMinutes, 1); err == nil && surface != nil {
		st.Untested = surface.Total
	}
	if cov, err := as.TaskCoverageWithSources(t.ExpID); err == nil && cov != nil && cov.Denominator > 0 {
		st.UntestedPct = st.Untested * 100 / cov.Denominator
	}
	if _, total, err := as.SitesWithoutEndpoints(t.ExpID, 1); err == nil {
		st.SitesWithoutEndpoints = total
	}

	// dry_run_streak 从最新的已结束意图往前数（intents 按 id 倒序）。
	for _, it := range intents {
		if !isSettledIntent(it.State) {
			continue
		}
		if len(it.Yields) > 0 {
			break
		}
		st.DryRunStreak++
	}

	// 越界判定：与 planner 的 evaluatePolicyDebt 同口径。
	countOver := st.Untested >= th.UntestedMinCount
	pctOver := st.UntestedPct >= th.UntestedPct
	if countOver && pctOver {
		st.Overdue = true
		st.Reasons = append(st.Reasons,
			"未测资产 "+strconv.Itoa(st.Untested)+" 个、占 "+strconv.Itoa(st.UntestedPct)+"%，均达阈值")
	}
	if st.SitesWithoutEndpoints >= th.UntestedMinCount {
		st.Overdue = true
		st.Reasons = append(st.Reasons, "有 "+strconv.Itoa(st.SitesWithoutEndpoints)+" 个站点零接口枚举")
	}
	if st.DryRunStreak >= th.DryRunStreak {
		st.Overdue = true
		st.Reasons = append(st.Reasons,
			"最近连续 "+strconv.Itoa(st.DryRunStreak)+" 条意图无产出")
	}

	debt, _ := s.m.pg.TaskPolicyDebt(t.ID)
	st.DebtMinutes = debt.DeferredMinutes
	sort.Strings(st.Reasons)
	return st
}
