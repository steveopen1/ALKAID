package server

import (
	"testing"

	"artex/agent"
)

// 回归：迁移绝不能把领域模板（内网渗透/权限提升/漏洞利用/漏洞挖掘/代码审计）
// 覆盖成默认模板。曾经用 `WHERE builtin AND body<>$1` 误刷 5 个领域模板，
// 导致所有领域任务都拿到了外网渗透提示词。
func TestDomainTemplatesAreDistinct(t *testing.T) {
	plannerSeeds := agent.PlannerDomainSeeds()
	if len(plannerSeeds) == 0 {
		t.Fatal("planner domain seeds empty")
	}
	seen := map[string]string{}
	for nkey, body := range plannerSeeds {
		for otherKey, otherBody := range seen {
			if body == otherBody {
				t.Errorf("planner 领域模板 %q 与 %q 正文相同（被覆盖成默认模板的特征）", nkey, otherKey)
			}
		}
		seen[nkey] = body
	}
	workerSeeds := agent.WorkerDomainSeeds()
	seenW := map[string]string{}
	for _, seed := range workerSeeds {
		for otherKey, otherBody := range seenW {
			if seed.Body == otherBody {
				t.Errorf("worker 领域模板 %q 与 %q 正文相同（被覆盖成默认模板的特征）", seed.NKey, otherKey)
			}
		}
		seenW[seed.NKey] = seed.Body
	}
}
