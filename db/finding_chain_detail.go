// finding_chain_detail.go：漏洞攻击链路的「细化」数据。
//
// 与 FindingLineage 的区别：
//   - FindingLineage 只给节点 + 边（画布用，看拓扑）；
//   - 这里额外给每个链路节点上真正执行过的命令与响应，用于复盘"这一步是怎么打出来的"。
//
// 返回按节点分组，避免前端自己 join；每条命令带工具名、是否失败、命令与输出摘要。
package db

import (
	"database/sql"
	"encoding/json"
	"time"
)

// ChainStep 是链路上一个节点 + 它上面发生过的执行动作。
type ChainStep struct {
	NodeID    int64      `json:"node_id"`
	NodeType  string     `json:"node_type"`
	NodeState string     `json:"node_state"`
	Origin    string     `json:"origin"`
	Priority  int        `json:"priority"`
	Summary   string     `json:"summary"`
	TS        time.Time  `json:"ts"`
	Depth     int        `json:"depth"`
	Actions   []ChainAct `json:"actions"`
}

// ChainAct 是一条执行动作（工具调用或最终结论）。
type ChainAct struct {
	ID      int64     `json:"id"`
	Worker  string    `json:"worker"`
	Kind    string    `json:"kind"`
	Tool    string    `json:"tool"`
	IsError bool      `json:"is_error"`
	Command string    `json:"command"`
	Output  string    `json:"output"`
	TS      time.Time `json:"ts"`
}

const (
	chainMaxNodes    = 60
	chainMaxActsNode = 12
	chainMaxCommand  = 700
	chainMaxOutput   = 700
)

// FindingChainDetail 返回链路节点（含深度）与每个节点上的关键执行动作。
func (s *ExplorationStore) FindingChainDetail(nodeID int64) ([]ChainStep, error) {
	nodes, edges, err := s.FindingLineage(nodeID)
	if err != nil {
		return nil, err
	}
	if len(nodes) == 0 {
		return []ChainStep{}, nil
	}

	// 深度：从根节点（无入边）按 BFS 计算，用于前端缩进。
	children := map[int64][]int64{}
	hasParent := map[int64]bool{}
	for _, e := range edges {
		children[e.From] = append(children[e.From], e.To)
		hasParent[e.To] = true
	}
	depth := map[int64]int{}
	queue := []int64{}
	for _, n := range nodes {
		if !hasParent[n.ID] {
			depth[n.ID] = 0
			queue = append(queue, n.ID)
		}
	}
	if len(queue) == 0 && len(nodes) > 0 {
		depth[nodes[0].ID] = 0
		queue = append(queue, nodes[0].ID)
	}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		for _, child := range children[cur] {
			if _, ok := depth[child]; ok {
				continue
			}
			depth[child] = depth[cur] + 1
			queue = append(queue, child)
		}
	}

	ids := make([]int64, 0, len(nodes))
	for _, n := range nodes {
		if len(ids) >= chainMaxNodes {
			break
		}
		ids = append(ids, n.ID)
	}

	// 一次取回全部动作，按 node_id 分组；只取 tool_use / result / text。
	actsByNode := map[int64][]ChainAct{}
	rows, err := s.db.Query(`
SELECT id, COALESCE(node_id,0), COALESCE(worker,''), COALESCE(kind,''), COALESCE(tool,''),
       is_error, COALESCE(summary,''), COALESCE(detail,''), created_at
FROM activity
WHERE exploration_id=$1 AND node_id = ANY($2)
  AND kind IN ('tool_use','tool_result','result','text')
ORDER BY id ASC`, s.expID, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			act     ChainAct
			nodeID  int64
			summary string
			detail  string
		)
		if err := rows.Scan(&act.ID, &nodeID, &act.Worker, &act.Kind, &act.Tool,
			&act.IsError, &summary, &detail, &act.TS); err != nil {
			return nil, err
		}
		// 先全部收集再配对截断：tool_use 与 tool_result 是两条记录，
		// 若在扫描阶段按条数截断，配对的结果会被丢掉，命令就没有输出。
		// 命令优先取 detail（原始 tool input），没有就退回 summary。
		act.Command = clipRunes(firstNonEmptyStr(detail, summary), chainMaxCommand)
		actsByNode[nodeID] = append(actsByNode[nodeID], act)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// tool_result 合并到前一个 tool_use 的输出上，形成"命令 + 结果"一对。
	for nodeID, acts := range actsByNode {
		merged := make([]ChainAct, 0, len(acts))
		for i := 0; i < len(acts); i++ {
			cur := acts[i]
			if cur.Kind == "tool_result" && len(merged) > 0 && merged[len(merged)-1].Tool == cur.Tool {
				merged[len(merged)-1].Output = clipRunes(cur.Command, chainMaxOutput)
				merged[len(merged)-1].IsError = merged[len(merged)-1].IsError || cur.IsError
				continue
			}
			if cur.Kind == "tool_result" {
				cur.Output = cur.Command
				cur.Command = ""
			}
			merged = append(merged, cur)
		}
		if len(merged) > chainMaxActsNode {
			merged = merged[:chainMaxActsNode]
		}
		actsByNode[nodeID] = merged
	}

	out := make([]ChainStep, 0, len(ids))
	for _, n := range nodes {
		if len(out) >= chainMaxNodes {
			break
		}
		step := ChainStep{
			NodeID:    n.ID,
			NodeType:  n.Kind,
			NodeState: n.State,
			Origin:    n.Origin,
			Priority:  n.Priority,
			Summary:   nodeSummary(n),
			TS:        n.CreatedAt,
			Depth:     depth[n.ID],
			Actions:   actsByNode[n.ID],
		}
		if step.Actions == nil {
			step.Actions = []ChainAct{}
		}
		out = append(out, step)
	}
	return out, nil
}

// nodeSummary 从 payload 里取一句可读摘要（与前端同口径）。
func nodeSummary(n *Node) string {
	if n == nil || len(n.Payload) == 0 {
		return ""
	}
	var p map[string]any
	if err := json.Unmarshal(n.Payload, &p); err != nil {
		return clipRunes(string(n.Payload), 300)
	}
	for _, key := range []string{"summary", "text", "reason", "title"} {
		if v, ok := p[key].(string); ok && v != "" {
			return clipRunes(v, 300)
		}
	}
	return ""
}

func clipRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "…"
}

func firstNonEmptyStr(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

var _ = sql.ErrNoRows
