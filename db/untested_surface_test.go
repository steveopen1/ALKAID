package db

// ═══ 未覆盖面（给 planner 的调度依据）═══
//
// 这些查询的价值全在「准确」上：planner 会据此决定要不要暂停深挖去补测。
// 数字错了会直接导致调度跑偏，所以用真实 PG 建数据验证，不做纯单测。

import (
	"fmt"
	"testing"
	"time"
)

func TestUntestedSurfaceCountsUnanchoredAssets(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("untested surface", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })

	suffix := time.Now().UnixNano()
	domain := fmt.Sprintf("surface-%d.example.test", suffix)
	// 登记 3 个资产到范围内，一个都不锚事实 → 全部应算未测。
	if _, err := d.Assets().RegisterTaskAssetScopes(task.ID, []ScopeInput{
		{Kind: "domain", Value: domain},
	}); err != nil {
		t.Fatal(err)
	}

	surface, err := d.Assets().UntestedSurfaceWithSources(task.ID, 180, 8)
	if err != nil {
		t.Fatalf("surface: %v", err)
	}
	if surface == nil {
		t.Fatal("应返回非 nil 结果")
	}
	// 至少包含我们刚登记的域名；范围匹配可能带动关联资产，所以用「>= 1」而不是精确值。
	if surface.Total < 1 {
		t.Fatalf("未测资产数应 ≥1，实际 %d", surface.Total)
	}
	if len(surface.ByType) == 0 {
		t.Fatal("应给出按类型分布")
	}
	// 类型分布的合计必须等于总数，否则 planner 读到的是自相矛盾的数据。
	sum := 0
	for _, bt := range surface.ByType {
		sum += bt.Total
	}
	if sum != surface.Total {
		t.Fatalf("by_type 合计 %d 与 total %d 不一致", sum, surface.Total)
	}
	if len(surface.Sample) == 0 {
		t.Fatal("应给出可点名的样本")
	}
	// 样本里不该出现已测资产（这里的资产全未测，所以样本数应等于 total 或受 limit 限制）。
	if surface.Total <= 8 && len(surface.Sample) != surface.Total {
		t.Fatalf("total=%d 时样本应为 %d 条，实际 %d", surface.Total, surface.Total, len(surface.Sample))
	}
}

func TestUntestedSurfaceEmptyScopeIsZero(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("empty surface", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })

	// 没有任何 scope / 资产 → 应为 0，不能报错。
	surface, err := d.Assets().UntestedSurfaceWithSources(task.ID, 180, 8)
	if err != nil {
		t.Fatalf("空范围不应报错: %v", err)
	}
	if surface.Total != 0 {
		t.Fatalf("空范围未测数应为 0，实际 %d", surface.Total)
	}
}

func TestSitesWithoutEndpointsDetectsBareSites(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("sites without endpoints", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })

	suffix := time.Now().UnixNano()
	domain := fmt.Sprintf("bare-%d.example.test", suffix)
	if _, err := d.Assets().RegisterTaskAssetScopes(task.ID, []ScopeInput{
		{Kind: "domain", Value: domain},
	}); err != nil {
		t.Fatal(err)
	}

	sites, total, err := d.Assets().SitesWithoutEndpoints(task.ID, 10)
	if err != nil {
		t.Fatalf("sites: %v", err)
	}
	// 刚登记、没有任何 endpoint → 该站点应被识别为"无端点"。
	if total < 1 {
		t.Fatalf("应至少识别出 1 个无端点站点，实际 %d", total)
	}
	if len(sites) == 0 {
		t.Fatal("应给出站点样本")
	}
	// 样本条数不能超过 total。
	if len(sites) > total {
		t.Fatalf("样本 %d 多于总数 %d", len(sites), total)
	}
}

func TestSitesWithoutEndpointsLimitIsRespected(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("sites limit", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })

	suffix := time.Now().UnixNano()
	var inputs []ScopeInput
	for i := 0; i < 3; i++ {
		inputs = append(inputs, ScopeInput{
			Kind:  "domain",
			Value: fmt.Sprintf("lim-%d-%d.example.test", suffix, i),
		})
	}
	if _, err := d.Assets().RegisterTaskAssetScopes(task.ID, inputs); err != nil {
		t.Fatal(err)
	}

	sites, total, err := d.Assets().SitesWithoutEndpoints(task.ID, 1)
	if err != nil {
		t.Fatalf("sites: %v", err)
	}
	if total < 3 {
		t.Fatalf("应识别出 3 个站点，实际 %d", total)
	}
	if len(sites) != 1 {
		t.Fatalf("limit=1 时样本应为 1 条，实际 %d", len(sites))
	}
}

// 真实数据里出现过 2000+ 字符的 label（agent 把说明文字写进 url 字段）。
// untested_surface 一次带多条样本，不截断会把 planner 的上下文撑爆。
func TestUntestedSurfaceTruncatesHugeLabels(t *testing.T) {
	long := ""
	for i := 0; i < 500; i++ {
		long += "很长的说明文字"
	}
	got := truncateLabel(long)
	if len([]rune(got)) > 121 {
		t.Fatalf("label 应截断到 120 字（含省略号），实际 %d", len([]rune(got)))
	}
	short := "https://a.example.test/x"
	if truncateLabel(short) != short {
		t.Fatal("短标签不应被改动")
	}
}

func TestTaskExplorationPolicyRoundTrip(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("policy roundtrip", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })
	id := fmt.Sprint(task.ID)

	// 新建任务默认策略是 default（schema 注释：balanced 曾被当作默认，现已改回原版行为），四个阈值为 0（= 用档位默认）。
	policy, th, err := d.TaskExplorationPolicy(id)
	if err != nil {
		t.Fatal(err)
	}
	if policy != "default" {
		t.Fatalf("新任务默认策略应为 default，实际 %q", policy)
	}
	if th.UntestedMinCount != 0 || th.UntestedPct != 0 || th.StaleMinutes != 0 || th.DryRunStreak != 0 {
		t.Fatalf("新任务阈值应全为 0，实际 %+v", th)
	}

	// 写入后读回必须一致。
	if err := d.SetTaskExplorationPolicy(id, "breadth", TaskPolicyThresholds{
		UntestedMinCount: 5, UntestedPct: 10, StaleMinutes: 120, DryRunStreak: 2,
	}); err != nil {
		t.Fatal(err)
	}
	policy, th, err = d.TaskExplorationPolicy(id)
	if err != nil {
		t.Fatal(err)
	}
	if policy != "breadth" {
		t.Fatalf("策略应为 breadth，实际 %q", policy)
	}
	if th.UntestedMinCount != 5 || th.UntestedPct != 10 || th.StaleMinutes != 120 || th.DryRunStreak != 2 {
		t.Fatalf("阈值读回不一致: %+v", th)
	}

	// 空 policy 应被规整成 balanced，而不是写入空串。
	if err := d.SetTaskExplorationPolicy(id, "", TaskPolicyThresholds{}); err != nil {
		t.Fatal(err)
	}
	policy, _, err = d.TaskExplorationPolicy(id)
	if err != nil {
		t.Fatal(err)
	}
	if policy != "default" {
		t.Fatalf("空策略应规整为 default（原版行为），实际 %q", policy)
	}
}

func TestTaskExplorationPolicyMissingTaskIsEmpty(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	// 不存在的任务不该报错，返回空策略让调用方回落到默认档位。
	policy, _, err := d.TaskExplorationPolicy("999999999")
	if err != nil {
		t.Fatalf("不存在的任务不应报错: %v", err)
	}
	if policy != "" {
		t.Fatalf("不存在的任务策略应为空，实际 %q", policy)
	}
}

// ── 策略欠账：按「未测数未改善的持续时长」计，不按调用次数 ──
//
// 这是关键设计：planner 会被 edge 触发频繁唤醒（实测 22 分钟唤醒 8 次）。
// 若按调用次数计，欠账几十分钟就暴涨到上限，任务才刚越界就被判「超限」。

func TestPolicyDebtCountsDurationNotCalls(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("debt duration", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })
	id := fmt.Sprint(task.ID)

	// 首次：只记基线。
	st, err := d.AdvancePolicyDebt(id, 100)
	if err != nil {
		t.Fatal(err)
	}
	if st.Base != 100 || st.DeferredMinutes != 0 {
		t.Fatalf("首次应只记基线，实际 %+v", st)
	}

	// 连续快速调用多次、未测数不降 —— 欠账时长必须仍是 0（刚置位）。
	for i := 0; i < 8; i++ {
		st, err = d.AdvancePolicyDebt(id, 100)
		if err != nil {
			t.Fatal(err)
		}
	}
	if st.DeferredMinutes > 1 {
		t.Fatalf("8 次快速调用不应累积成多分钟欠账，实际 %d 分钟", st.DeferredMinutes)
	}
}

func TestPolicyDebtClearsOnRealDrop(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("debt clear", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })
	id := fmt.Sprint(task.ID)

	if _, err := d.AdvancePolicyDebt(id, 100); err != nil {
		t.Fatal(err)
	}
	// 人工把起点时间调早 200 分钟，模拟"已经欠了 200 分钟"。
	if _, err := d.Exec(`UPDATE tasks SET policy_debt_since=now()-interval '200 minutes' WHERE id::text=$1`, id); err != nil {
		t.Fatal(err)
	}
	st, err := d.TaskPolicyDebt(id)
	if err != nil {
		t.Fatal(err)
	}
	if st.DeferredMinutes < 199 {
		t.Fatalf("应读到约 200 分钟欠账，实际 %d", st.DeferredMinutes)
	}

	// 未测数明显下降 → 清零。
	st, err = d.AdvancePolicyDebt(id, 50)
	if err != nil {
		t.Fatal(err)
	}
	if st.DeferredMinutes != 0 {
		t.Fatalf("未测数大降应清零欠账，实际 %d 分钟", st.DeferredMinutes)
	}
	if st.Base != 50 {
		t.Fatalf("基线应跟到 50，实际 %d", st.Base)
	}
}

func TestPolicyDebtIgnoresTinyDrop(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("debt tiny", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })
	id := fmt.Sprint(task.ID)

	if _, err := d.AdvancePolicyDebt(id, 100); err != nil {
		t.Fatal(err)
	}
	// 100 → 98：只降 2，低于 min(3, 10%)，欠账起点应保持（不算改善）。
	if _, err := d.AdvancePolicyDebt(id, 98); err != nil {
		t.Fatal(err)
	}
	var since *time.Time
	if err := d.QueryRow(`SELECT policy_debt_since FROM tasks WHERE id::text=$1`, id).Scan(&since); err != nil {
		t.Fatal(err)
	}
	if since == nil {
		t.Fatal("微小下降不应清空欠账起点")
	}
}

func TestPolicyDebtMissingTaskIsEmpty(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	st, err := d.AdvancePolicyDebt("999999999", 10)
	if err != nil {
		t.Fatalf("不存在的任务不应报错: %v", err)
	}
	if st.DeferredMinutes != 0 {
		t.Fatalf("不存在的任务欠账应为 0，实际 %d", st.DeferredMinutes)
	}
}

// since 为空表示没有欠账在计时 —— 必须返回 0，不能信 policy_debt 列的残留值。
func TestPolicyDebtIgnoresStaleColumnWhenNoSince(t *testing.T) {
	d, err := Open(testDSN(t))
	if err != nil {
		t.Skipf("postgres unavailable (%v) - skipping", err)
	}
	t.Cleanup(func() { d.Close() })

	task, err := d.CreateTask("debt stale", "goal", nil, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.DeleteTask(task.ID) })
	id := fmt.Sprint(task.ID)

	// 模拟旧逻辑残留：policy_debt 有值但 since 为空。
	if _, err := d.Exec(`UPDATE tasks SET policy_debt=7, policy_debt_since=NULL WHERE id::text=$1`, id); err != nil {
		t.Fatal(err)
	}
	st, err := d.TaskPolicyDebt(id)
	if err != nil {
		t.Fatal(err)
	}
	if st.DeferredMinutes != 0 {
		t.Fatalf("since 为空时应返回 0，实际读到残留值 %d", st.DeferredMinutes)
	}
}
