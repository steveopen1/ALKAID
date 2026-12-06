// exploration_score.go：节点「探索价值分」——可解释的调度依据。
//
// 为什么需要：
//
//	Frontier() 原来只按「priority + 等待时长」取意图，等价于"先来先做"。
//	一条反复失败、已烧掉大量 token 的意图，与一条刚创建、有充分事实支撑的
//	高价值意图，排序上没有区别。结果是调度不智能，也没法向客户解释
//	"为什么系统在做这件事、不做那件事"。
//
// 做法（参考 Gatyusha 的 strategic/scoring.ts，按本仓库的数据模型重写）：
//
//	给每个图节点算 0..100 的价值分，并把每一分拆成可读的 factors：
//	  [{label:"基础探索机会", points:40}, {label:"重复尝试成本", points:-8}, ...]
//	这样排序有依据，前端也能直接把「这 100 分怎么来的」摊开展示。
//
// 关键设计：
//  1. 只依赖真实数据：边（derived_from/yields/spawns）、节点状态、尝试次数、
//     严重度、复核结果。不臆造「这条意图推进了哪个目标」这类 LLM 判定。
//  2. revision 哈希：节点/边/复核都没变就跳过重算（轮询友好）。
//  3. 写库时保留 previous_score/delta，前端可以显示 ↑↓ 趋势。
//  4. 分批写入而非逐条 upsert：单个任务的节点量在千级，逐条往返太慢。
package db

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ScoreFactor 是价值分的一项来源。points 可正可负。
type ScoreFactor struct {
	Label  string `json:"label"`
	Points int    `json:"points"`
}

// NodeScore 是单个节点的评分结果。
type NodeScore struct {
	NodeID        int64         `json:"node_id"`
	Score         int           `json:"score"`
	PreviousScore *int          `json:"previous_score,omitempty"`
	Delta         int           `json:"delta"`
	Policy        string        `json:"policy"` // priority / normal / low_frequency
	Factors       []ScoreFactor `json:"factors"`
	BasisIDs      []int64       `json:"basis_ids"`
	Confidence    string        `json:"confidence"`
}

// scoreWeights 集中放因子分值，便于后续调参时一处修改。
var scoreWeights = struct {
	BaseIntent, BaseFinding, BaseFact, BaseGoal int
	PriorityFactor                              int
	ObservedFact                                int
	InferredFact                                int
	EvidenceRecorded                            int
	UpstreamIntentOpen                          int
	DonePenalty                                 int
	BlockedPenalty                              int
	AttemptPenaltyPer                           int
	AttemptPenaltyCap                           int
	Severity                                    map[string]int
	Verified                                    int
	NotReproduced                               int
	UnverifiedFinding                           int
	InactivePenalty                             int
}{
	BaseIntent:         40,
	BaseFinding:        35,
	BaseFact:           25,
	BaseGoal:           20,
	PriorityFactor:     2, // priority 0..10 → 最多 +20
	ObservedFact:       18,
	InferredFact:       5,
	EvidenceRecorded:   7,
	UpstreamIntentOpen: 4, // 每个仍可推进的下游意图 +4
	DonePenalty:        -18,
	BlockedPenalty:     -22,
	AttemptPenaltyPer:  -4,
	AttemptPenaltyCap:  16,
	Severity:           map[string]int{"critical": 20, "high": 15, "medium": 8, "low": 3},
	Verified:           20,
	NotReproduced:      -22,
	UnverifiedFinding:  5,
	InactivePenalty:    -30,
}

func clampScore(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// settledIntent 表示意图已经结束（不再可推进）。
func settledIntent(state string) bool {
	switch state {
	case "done", "blocked", "exhausted", "stopped", "deleted":
		return true
	}
	return false
}

// activeIntent 表示意图还可以继续推进。
func activeIntent(state string) bool {
	return state == "open" || state == "running"
}

// intentPayload 是评分需要从 payload 里读的字段。其余一律忽略。
type intentPayload struct {
	Summary    string          `json:"summary"`
	Confidence string          `json:"confidence"`
	Evidence   string          `json:"evidence"`
	Severity   string          `json:"severity"`
	Decision   json.RawMessage `json:"decision"`
}

func decodePayload(raw json.RawMessage) intentPayload {
	var p intentPayload
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &p)
	}
	return p
}

// scoreGraph 对一张图做全量打分，返回节点分值与 revision。
//
// nodes/edges 由调用方一次性读入；verified 是"已通过独立复核"的 finding 节点 id 集合；
// attempts 是意图的尝试次数（来自 owner/state 历史，取不到时按 0 处理）。
func scoreGraph(
	nodes []*Node,
	edges []Edge,
	verified map[int64]bool,
	attempts map[int64]int,
) (map[int64]*NodeScore, string) {
	byID := make(map[int64]*Node, len(nodes))
	for _, n := range nodes {
		byID[n.ID] = n
	}

	// 只沿因果边建图；covers/proves 是展示用的，不参与价值推导。
	incoming := map[int64][]int64{}
	outgoing := map[int64][]int64{}
	for _, e := range edges {
		if e.Rel != RelDerivedFrom && e.Rel != RelYields && e.Rel != RelSpawns {
			continue
		}
		if _, ok := byID[e.From]; !ok {
			continue
		}
		if _, ok := byID[e.To]; !ok {
			continue
		}
		incoming[e.To] = append(incoming[e.To], e.From)
		outgoing[e.From] = append(outgoing[e.From], e.To)
	}

	// revision：把参与计算的字段压成一个哈希，用于跳过无变化的重算。
	revHash := sha256.New()
	for _, n := range nodes {
		fmt.Fprintf(revHash, "%d|%s|%s|%d|%d|%s\n", n.ID, n.Kind, n.State, n.Priority, n.ContentVersion, string(n.Payload))
	}
	for _, e := range edges {
		fmt.Fprintf(revHash, "%d>%d:%s\n", e.From, e.To, e.Rel)
	}
	verifiedIDs := make([]int64, 0, len(verified))
	for id := range verified {
		verifiedIDs = append(verifiedIDs, id)
	}
	sort.Slice(verifiedIDs, func(i, j int) bool { return verifiedIDs[i] < verifiedIDs[j] })
	fmt.Fprintf(revHash, "verified:%v\n", verifiedIDs)
	revision := hex.EncodeToString(revHash.Sum(nil))[:24]

	out := make(map[int64]*NodeScore, len(nodes))
	for _, n := range nodes {
		p := decodePayload(n.Payload)
		factors := make([]ScoreFactor, 0, 8)
		add := func(label string, pts int) {
			if pts != 0 {
				factors = append(factors, ScoreFactor{Label: label, Points: pts})
			}
		}

		switch n.Kind {
		case KindIntent:
			add("基础探索机会", scoreWeights.BaseIntent)
			add("任务派发优先级", clampScore(n.Priority, 0, 10)*scoreWeights.PriorityFactor)
			// 上游是否有"observed"事实做前提：有前提的意图更可能出成果。
			observed := 0
			for _, upID := range incoming[n.ID] {
				up := byID[upID]
				if up == nil || up.Kind != KindFact {
					continue
				}
				if decodePayload(up.Payload).Confidence == "observed" {
					observed++
				}
			}
			if observed > 0 {
				add("已有有效事实前提", clampScore(observed*4, 0, 12))
			}
			// 下游还有可推进的意图 → 这一步是"关键路径"。
			downstream := 0
			for _, dnID := range outgoing[n.ID] {
				if dn := byID[dnID]; dn != nil && dn.Kind == KindIntent && activeIntent(dn.State) {
					downstream++
				}
			}
			if downstream > 0 {
				add("可支撑后续检查", clampScore(downstream*scoreWeights.UpstreamIntentOpen, 0, 12))
			}
			if activeIntent(n.State) {
				add("仍可推进的验证", 8)
			}
			if n.State == "done" {
				add("当前步骤已完成", scoreWeights.DonePenalty)
			}
			if n.State == "exhausted" || n.State == "blocked" || n.State == "stopped" {
				add("当前执行条件或方法受阻", scoreWeights.BlockedPenalty)
			}
			if a := attempts[n.ID]; a > 1 {
				pen := -(a - 1) * -scoreWeights.AttemptPenaltyPer
				_ = pen
				add("重复尝试成本", clampScore(-(a-1)*-scoreWeights.AttemptPenaltyPer, scoreWeights.AttemptPenaltyCap*-1, 0))
			}

		case KindFact:
			add("基础探索机会", scoreWeights.BaseFact)
			if p.Confidence == "observed" {
				add("实际观察", scoreWeights.ObservedFact)
			} else if p.Confidence == "inferred" {
				add("待验证假设的探索机会", scoreWeights.InferredFact)
			}
			if p.Evidence != "" || p.Summary != "" {
				add("存在可追溯记录", scoreWeights.EvidenceRecorded)
			}
			next := 0
			for _, dnID := range outgoing[n.ID] {
				if dn := byID[dnID]; dn != nil && dn.Kind == KindIntent && activeIntent(dn.State) {
					next++
				}
			}
			if next > 0 {
				add("可支撑后续检查", clampScore(next*4, 0, 12))
			}

		case KindFinding:
			add("基础探索机会", scoreWeights.BaseFinding)
			sev := scoreWeights.Severity[strings.ToLower(p.Severity)]
			if verified[n.ID] {
				add("登记的影响级别", sev)
				add("独立复核支持", scoreWeights.Verified)
			} else {
				add("登记的影响级别", clampScore(sev, 0, 7))
				add("尚需独立核实", scoreWeights.UnverifiedFinding)
			}

		case KindGoal:
			add("基础探索机会", scoreWeights.BaseGoal)
		}

		// 已失效的节点整体降权：它的结论不再可信，不该继续吃调度配额。
		if n.State == "dismissed" || n.State == "abandoned" || n.DeleteReason != "" {
			add("节点已移除或结论已失效", scoreWeights.InactivePenalty)
		}

		total := 0
		for _, f := range factors {
			total += f.Points
		}
		total = clampScore(total, 0, 100)

		policy := "normal"
		if total >= 70 {
			policy = "priority"
		} else if total < 35 {
			policy = "low_frequency"
		}

		confidence := p.Confidence
		if n.Kind == KindFinding {
			if verified[n.ID] {
				confidence = "verified"
			} else {
				confidence = "not_reviewed"
			}
		}

		out[n.ID] = &NodeScore{
			NodeID:     n.ID,
			Score:      total,
			Policy:     policy,
			Factors:    factors,
			BasisIDs:   incoming[n.ID],
			Confidence: confidence,
		}
	}

	// 目标节点：取「当前可推进分支的最高价值」。目标本身不累积下属节点的分数，
	// 否则一个目标下面堆 100 条低价值意图，目标分会被刷到很高。
	maxIntentScore := 0
	for _, n := range nodes {
		if n.Kind == KindIntent && activeIntent(n.State) {
			if s := out[n.ID]; s != nil && s.Score > maxIntentScore {
				maxIntentScore = s.Score
			}
		}
	}
	for _, n := range nodes {
		if n.Kind != KindGoal {
			continue
		}
		s := out[n.ID]
		if s == nil {
			continue
		}
		s.Score = maxIntentScore
		s.Factors = []ScoreFactor{{Label: "当前可推进分支的最高价值", Points: maxIntentScore}}
		s.Policy = "normal"
		if maxIntentScore >= 70 {
			s.Policy = "priority"
		} else if maxIntentScore < 35 {
			s.Policy = "low_frequency"
		}
	}

	return out, revision
}

// RefreshScores 重算并持久化某任务的价值分。
//
// 返回 true 表示这次真的重算了（revision 变了）；false 表示图形未变化、已跳过。
// 这是热路径：planner 每轮、前端每次轮询都可能调用。
func (s *ExplorationStore) RefreshScores(ctx context.Context, taskID int64) (bool, error) {
	nodes, err := s.allNodes(ctx, 10000)
	if err != nil {
		return false, err
	}
	edges, err := s.allEdges(ctx)
	if err != nil {
		return false, err
	}
	verified, err := s.verifiedFindingNodes(ctx)
	if err != nil {
		return false, err
	}

	scores, revision := scoreGraph(nodes, edges, verified, nil)

	var prevRev string
	_ = s.db.QueryRowContext(ctx,
		`SELECT score_revision FROM task_strategy_state WHERE task_id=$1`, taskID).Scan(&prevRev)
	if prevRev == revision {
		return false, nil
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()

	// 读旧分，算出 delta。
	old := map[int64]int{}
	rows, err := tx.QueryContext(ctx, `SELECT node_id, score FROM exploration_scores WHERE task_id=$1`, taskID)
	if err == nil {
		for rows.Next() {
			var id int64
			var sc int
			if rows.Scan(&id, &sc) == nil {
				old[id] = sc
			}
		}
		rows.Close()
	}

	ids := make([]int64, 0, len(scores))
	for id := range scores {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })

	for _, id := range ids {
		sc := scores[id]
		prev, hadPrev := old[id]
		if hadPrev {
			sc.PreviousScore = &prev
			sc.Delta = sc.Score - prev
		}
		factors, _ := json.Marshal(sc.Factors)
		if _, err := tx.ExecContext(ctx, `
INSERT INTO exploration_scores(task_id,node_id,score,previous_score,delta,revision,policy,factors,basis_ids,confidence,updated_at)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
ON CONFLICT(task_id,node_id) DO UPDATE SET
  score=EXCLUDED.score, previous_score=EXCLUDED.previous_score, delta=EXCLUDED.delta,
  revision=EXCLUDED.revision, policy=EXCLUDED.policy, factors=EXCLUDED.factors,
  basis_ids=EXCLUDED.basis_ids, confidence=EXCLUDED.confidence, updated_at=now()`,
			taskID, id, sc.Score, scoreNullableInt(sc.PreviousScore), sc.Delta, revision, sc.Policy,
			factors, scoreBasisIDs(sc.BasisIDs), sc.Confidence); err != nil {
			return false, err
		}
		// 只在分值真的变化时写历史，避免历史表被无意义的重复行撑爆。
		if !hadPrev || prev != sc.Score {
			details, _ := json.Marshal(sc)
			if _, err := tx.ExecContext(ctx, `
INSERT INTO exploration_score_history(task_id,node_id,score,previous_score,revision,details)
VALUES($1,$2,$3,$4,$5,$6)`,
				taskID, id, sc.Score, scoreNullableInt(sc.PreviousScore), revision, details); err != nil {
				return false, err
			}
		}
	}

	// 每个节点只保留最近 20 条历史。
	if _, err := tx.ExecContext(ctx, `
DELETE FROM exploration_score_history WHERE id IN (
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY node_id ORDER BY id DESC) AS n
    FROM exploration_score_history WHERE task_id=$1
  ) r WHERE n > 20
)`, taskID); err != nil {
		return false, err
	}

	if _, err := tx.ExecContext(ctx, `
INSERT INTO task_strategy_state(task_id,score_revision,score_updated_at) VALUES($1,$2,now())
ON CONFLICT(task_id) DO UPDATE SET score_revision=EXCLUDED.score_revision, score_updated_at=now()`,
		taskID, revision); err != nil {
		return false, err
	}

	if err := tx.Commit(); err != nil {
		return false, err
	}
	return true, nil
}

// scoreNullableInt 把 *int 转成 SQL 可用的 nil/int。
func scoreNullableInt(v *int) any {
	if v == nil {
		return nil
	}
	return *v
}

// scoreBasisIDs 保证写库时是空数组而不是 nil（PG 数组列不接受 nil）。
func scoreBasisIDs(v []int64) []int64 {
	if v == nil {
		return []int64{}
	}
	return v
}

// ── 数据读取辅助 ──

func (s *ExplorationStore) allNodes(ctx context.Context, limit int) ([]*Node, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+nodeCols+` FROM exploration_nodes WHERE exploration_id=$1 ORDER BY id LIMIT $2`, s.expID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanNodes(rows)
}

func (s *ExplorationStore) allEdges(ctx context.Context) ([]Edge, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT src_id, rel, dst_id FROM exploration_edges WHERE exploration_id=$1`, s.expID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Edge
	for rows.Next() {
		var e Edge
		if err := rows.Scan(&e.From, &e.Rel, &e.To); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// verifiedFindingNodes 返回「已通过独立复核」的 finding 节点 id 集合。
//
// 本仓库没有独立的 verification 表，复核结果落在 finding_case_review_runs：
// reviewed_ids 是本次复核覆盖的 finding id，conclusion 记录结论。
// 这里只认「结论明确为确认」的那些，宁可少算也不虚高。
func (s *ExplorationStore) verifiedFindingNodes(ctx context.Context) (map[int64]bool, error) {
	out := map[int64]bool{}
	rows, err := s.db.QueryContext(ctx, `
SELECT reviewed_ids, conclusion FROM finding_case_review_runs
WHERE task_id = (SELECT id FROM tasks WHERE exploration_id=$1 LIMIT 1) AND state='done'`, s.expID)
	if err != nil {
		// 复核表不可用不能阻塞调度：退化为"全部未复核"。
		return out, nil
	}
	defer rows.Close()
	for rows.Next() {
		var rawIDs, rawConclusion []byte
		if err := rows.Scan(&rawIDs, &rawConclusion); err != nil {
			continue
		}
		var ids []int64
		_ = json.Unmarshal(rawIDs, &ids)
		var concl map[string]any
		_ = json.Unmarshal(rawConclusion, &concl)
		if concl == nil {
			continue
		}
		// 结论形如 {"confirmed":[...]} 或 {"findings":[{"id":..,"verdict":"confirmed"}]}，
		// 两种结构都兼容。
		confirmed := map[int64]bool{}
		if arr, ok := concl["confirmed"].([]any); ok {
			for _, v := range arr {
				if f, ok := v.(float64); ok {
					confirmed[int64(f)] = true
				}
			}
		}
		if arr, ok := concl["findings"].([]any); ok {
			for _, v := range arr {
				m, ok := v.(map[string]any)
				if !ok {
					continue
				}
				verdict, _ := m["verdict"].(string)
				idf, _ := m["id"].(float64)
				if verdict == "confirmed" && idf > 0 {
					confirmed[int64(idf)] = true
				}
			}
		}
		for _, id := range ids {
			if confirmed[id] {
				out[id] = true
			}
		}
	}
	return out, nil
}

// ScoreByNode 读取已落库的分值（不重算），供 policy-view 等只读路径使用。
func (s *ExplorationStore) ScoreByNode(ctx context.Context, taskID int64) (map[int64]*NodeScore, error) {
	rows, err := s.db.QueryContext(ctx, `
SELECT node_id, score, previous_score, delta, policy, factors,
       COALESCE(array_to_string(basis_ids, ','), '') AS basis_csv,
       confidence
FROM exploration_scores WHERE task_id=$1`, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]*NodeScore{}
	for rows.Next() {
		var sc NodeScore
		var factors []byte
		var prev *int
		var basisCSV string
		if err := rows.Scan(&sc.NodeID, &sc.Score, &prev, &sc.Delta, &sc.Policy, &factors, &basisCSV, &sc.Confidence); err != nil {
			return nil, err
		}
		sc.PreviousScore = prev
		sc.BasisIDs = parseInt64CSV(basisCSV)
		_ = json.Unmarshal(factors, &sc.Factors)
		out[sc.NodeID] = &sc
	}
	return out, rows.Err()
}

// parseInt64CSV 把 "1,2,3" 解析成 []int64。空串返回 nil。
func parseInt64CSV(csv string) []int64 {
	if csv == "" {
		return nil
	}
	parts := strings.Split(csv, ",")
	out := make([]int64, 0, len(parts))
	for _, p := range parts {
		if v, err := strconv.ParseInt(strings.TrimSpace(p), 10, 64); err == nil {
			out = append(out, v)
		}
	}
	return out
}

// ScoreHistory 返回某节点最近的分值变化，用于前端展示趋势。
func (s *ExplorationStore) ScoreHistory(ctx context.Context, taskID int64, nodeID int64, limit int) ([]map[string]any, error) {
	if limit <= 0 || limit > 20 {
		limit = 20
	}
	rows, err := s.db.QueryContext(ctx, `
SELECT score, previous_score, revision, details, created_at
FROM exploration_score_history WHERE task_id=$1 AND node_id=$2 ORDER BY id DESC LIMIT $3`,
		taskID, nodeID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var score int
		var prev *int
		var rev string
		var details []byte
		var at time.Time
		if err := rows.Scan(&score, &prev, &rev, &details, &at); err != nil {
			return nil, err
		}
		out = append(out, map[string]any{
			"score": score, "previous_score": prev, "revision": rev,
			"details": json.RawMessage(details), "at": at,
		})
	}
	return out, rows.Err()
}

// StrategyState 读取任务的评分状态（revision / 最近更新时间）。
func (s *ExplorationStore) StrategyState(ctx context.Context, taskID int64) (StrategyState, error) {
	var st StrategyState
	err := s.db.QueryRowContext(ctx, `
SELECT score_revision, COALESCE(score_updated_at, to_timestamp(0)), stall_checked_at
FROM task_strategy_state WHERE task_id=$1`, taskID).
		Scan(&st.ScoreRevision, &st.ScoreUpdatedAt, &st.StallCheckedAt)
	return st, err
}

// StrategyState 是 task_strategy_state 一行的投影。
type StrategyState struct {
	ScoreRevision  string     `json:"score_revision"`
	ScoreUpdatedAt time.Time  `json:"score_updated_at"`
	StallCheckedAt *time.Time `json:"stall_checked_at,omitempty"`
}

// VerifiedFindingCounts 统计某任务"已验证通过"的发现数，按严重度分档。
//
// 口径：finding_case_review_runs 里 state='done' 的复核结论中被判定 confirmed 的，
// 按 findings.severity 汇总成 (高危+严重, 中危, 其他)。
// 复核表不可用时返回全 0 —— 调用方据此视为"没有成果"，宁可多发一次反思提示，
// 也不要因为读不到表就把停滞判定永久关掉。
func (d *DB) VerifiedFindingCounts(taskID string) (high, mid, low int) {
	rows, err := d.Query(`
SELECT LOWER(COALESCE(f.severity,'')) AS sev, count(DISTINCT f.id)
FROM finding_case_review_runs r
JOIN LATERAL jsonb_array_elements_text(COALESCE(r.reviewed_ids,'[]'::jsonb)) AS rid ON true
JOIN findings f ON f.id = rid::bigint AND f.task_id = r.task_id
WHERE r.task_id::text = $1 AND r.state = 'done'
  AND (
    (r.conclusion ? 'confirmed' AND (r.conclusion->'confirmed') @> to_jsonb(f.id))
    OR (r.conclusion->'findings') @> jsonb_build_array(jsonb_build_object('id', f.id, 'verdict', 'confirmed'))
  )
GROUP BY 1`, taskID)
	if err != nil {
		return 0, 0, 0
	}
	defer rows.Close()
	for rows.Next() {
		var sev string
		var n int
		if rows.Scan(&sev, &n) != nil {
			continue
		}
		switch sev {
		case "critical", "high":
			high += n
		case "medium":
			mid += n
		default:
			low += n
		}
	}
	return high, mid, low
}
