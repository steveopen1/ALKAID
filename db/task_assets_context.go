// task_assets_context.go：基于 CTE 查询任务的上下文、覆盖度与资产来源。
// 主要函数/类型：
//   - ListTaskScopeWithSources：带来源信息列出任务测试范围。
//   - TaskCoverageWithSources：带来源统计任务覆盖度。
//   - ListUntestedAssetsWithSources：分页查询未测试资产（含来源）。
//   - HostsByTaskWithSources：查询任务关联主机（含来源）。

package db

import (
	"net/url"
	"sort"
	"strconv"
	"strings"
)

// directTaskContextCTE is the current task plus exactly its explicitly related
// source tasks. It is deliberately non-recursive.
const directTaskContextCTE = `
context_tasks AS (
  SELECT t.id AS task_id, t.exploration_id
  FROM tasks t
  WHERE t.id=$1 AND t.deleted_at IS NULL
  UNION ALL
  SELECT source.id, source.exploration_id
  FROM task_relations relation
  JOIN tasks source ON source.id=relation.source_task_id AND source.deleted_at IS NULL
  WHERE relation.task_id=$1
)`

// taskAssetVisibilityCTE reads the policy on every query. Explicit source tasks
// contribute their own assets, never their global-sharing setting.
const taskAssetVisibilityCTE = `,
visible_assets AS (
  SELECT a.id FROM assets a
  WHERE EXISTS (
    SELECT 1 FROM tasks current
    WHERE current.id=$1 AND current.deleted_at IS NULL AND current.share_global_assets
  )
  OR EXISTS (SELECT 1 FROM context_tasks ctx WHERE ctx.task_id=ANY(a.task_ids))
  OR EXISTS (
    SELECT 1 FROM exploration_anchors anchor
    JOIN exploration_nodes node ON node.id=anchor.node_id
    JOIN context_tasks ctx ON ctx.exploration_id=node.exploration_id
    WHERE anchor.asset_id=a.id
  )
)`

const contextCoverageCTE = directTaskContextCTE + taskAssetVisibilityCTE + `,
target AS (
  SELECT DISTINCT a.id, a.type,
         COALESCE(a.url, a.domain, a.ip, a.app_name, a.root_domain, '') AS label
  FROM assets a
  JOIN task_scope ts ON (
       (ts.kind='company'     AND a.company_id = ts.company_id)
    OR (ts.kind='root_domain' AND a.root_domain = ts.domain)
    OR (ts.kind='subdomain'   AND a.domain = ts.domain)
    OR (ts.kind IN ('ip','cidr') AND ts.net >>= try_inet(a.ip))
    OR (ts.kind='icp' AND (
         lower(regexp_replace(COALESCE(a.icp,''), '[[:space:]]+', '', 'g')) = ts.value
         OR lower(regexp_replace(COALESCE(a.app_icp,''), '[[:space:]]+', '', 'g')) = ts.value
       ))
  )
  JOIN context_tasks ctx ON ctx.task_id=ts.task_id
  WHERE a.id IN (SELECT id FROM visible_assets)
    UNION
    SELECT a.id,a.type,COALESCE(a.url,a.domain,a.ip,a.app_name,a.root_domain,'') AS label
    FROM assets a WHERE EXISTS (SELECT 1 FROM context_tasks ctx WHERE ctx.task_id=ANY(a.task_ids))
	UNION
	SELECT a.id, a.type,
	       COALESCE(a.url, a.domain, a.ip, a.app_name, a.root_domain, '') AS label
	FROM assets a
	JOIN exploration_anchors ea ON ea.asset_id=a.id
	JOIN exploration_nodes en ON en.id=ea.node_id
	JOIN context_tasks ctx ON ctx.exploration_id=en.exploration_id
),
tested AS (
  SELECT DISTINCT ea.asset_id
  FROM exploration_anchors ea
  JOIN exploration_nodes en ON en.id=ea.node_id AND en.kind='fact'
  JOIN context_tasks ctx ON ctx.exploration_id=en.exploration_id
)`

// scopeTargetCTE applies the live visibility policy to DSL and ID reads.
// An isolated task sees only its own and explicitly related tasks' assets.
const scopeTargetCTE = directTaskContextCTE + taskAssetVisibilityCTE + `,
target AS (SELECT id FROM visible_assets)
`

// ListTaskScopeWithSources returns the current task's scope followed by the
// scopes of its direct source tasks. TaskScope.TaskID preserves provenance.
func (s *AssetStore) ListTaskScopeWithSources(taskID int64) ([]TaskScope, error) {
	rows, err := s.db.Query(`WITH `+directTaskContextCTE+`
SELECT ts.id, ts.task_id, ts.kind, COALESCE(ts.company_id,0), COALESCE(c.name,''), COALESCE(ts.domain,''),
       COALESCE(ts.net::text,''), COALESCE(ts.value,''), ts.source, COALESCE(ts.reason,'')
FROM task_scope ts
JOIN context_tasks ctx ON ctx.task_id=ts.task_id
LEFT JOIN companies c ON c.id=ts.company_id
ORDER BY CASE WHEN ts.task_id=$1 THEN 0 ELSE 1 END, ts.id`, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TaskScope{}
	for rows.Next() {
		var scope TaskScope
		var companyID int64
		if err := rows.Scan(&scope.ID, &scope.TaskID, &scope.Kind, &companyID, &scope.CompanyName, &scope.Domain, &scope.Net, &scope.Value, &scope.Source, &scope.Reason); err != nil {
			return nil, err
		}
		if companyID > 0 {
			scope.CompanyID = &companyID
		}
		out = append(out, scope)
	}
	return out, rows.Err()
}

// TaskCoverageWithSources computes one coverage view over the union of the
// current task and its direct sources: source scopes and anchored assets extend
// the denominator, while fact anchors count as tested. No row is copied.
func (s *AssetStore) TaskCoverageWithSources(taskID int64) (*Coverage, error) {
	cov := &Coverage{ByType: []CoverageByType{}}
	_ = s.db.QueryRow(`WITH `+directTaskContextCTE+`
SELECT count(*) FROM task_scope ts JOIN context_tasks ctx ON ctx.task_id=ts.task_id`, taskID).Scan(&cov.ScopeRows)
	rows, err := s.db.Query(`WITH `+contextCoverageCTE+`
SELECT target.type, count(*) AS total,
       count(*) FILTER (WHERE target.id IN (SELECT asset_id FROM tested)) AS tested
FROM target GROUP BY target.type ORDER BY target.type`, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var byType CoverageByType
		if err := rows.Scan(&byType.Type, &byType.Total, &byType.Tested); err != nil {
			return nil, err
		}
		cov.ByType = append(cov.ByType, byType)
		cov.Denominator += byType.Total
		cov.Tested += byType.Tested
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if cov.Denominator > 0 {
		pct := float64(cov.Tested) / float64(cov.Denominator)
		cov.Pct = &pct
	}
	return cov, nil
}

// ListUntestedAssetsWithSources is the direct-source-aware backlog query used
// by inherited tasks. Source fact anchors remove assets from the backlog.
func (s *AssetStore) ListUntestedAssetsWithSources(taskID int64, typ string, limit, offset int) ([]CoverageAsset, int, error) {
	if limit <= 0 {
		limit = 10
	}
	if offset < 0 {
		offset = 0
	}
	typeFilter := ""
	args := []any{taskID}
	if typ != "" {
		typeFilter = " AND target.type = $2"
		args = append(args, typ)
	}
	var total int
	if err := s.db.QueryRow(`WITH `+contextCoverageCTE+`
SELECT count(*) FROM target WHERE target.id NOT IN (SELECT asset_id FROM tested)`+typeFilter, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	pageArgs := append(append([]any{}, args...), limit, offset)
	limitPosition := strconv.Itoa(len(args) + 1)
	offsetPosition := strconv.Itoa(len(args) + 2)
	rows, err := s.db.Query(`WITH `+contextCoverageCTE+`
SELECT target.id, target.type, target.label FROM target
WHERE target.id NOT IN (SELECT asset_id FROM tested)`+typeFilter+`
ORDER BY target.id LIMIT $`+limitPosition+` OFFSET $`+offsetPosition, pageArgs...)
	if err != nil {
		return nil, total, err
	}
	defer rows.Close()
	out := []CoverageAsset{}
	for rows.Next() {
		var asset CoverageAsset
		if err := rows.Scan(&asset.ID, &asset.Type, &asset.Label); err != nil {
			return nil, total, err
		}
		out = append(out, asset)
	}
	return out, total, rows.Err()
}

// HostsByTaskWithSources resolves exact HTTP host candidates from assets that
// are attached to, anchored by, or in scope for the current task or a direct
// source. Traffic remains global and is not copied. This read helper must not be
// used for destructive task cleanup; HostsByTask intentionally retains that
// narrower, task-owned behavior.
func (s *AssetStore) HostsByTaskWithSources(taskID int64) ([]string, error) {
	rows, err := s.db.Query(`WITH `+directTaskContextCTE+taskAssetVisibilityCTE+`,
context_assets AS (
  SELECT DISTINCT a.id
  FROM assets a
  WHERE EXISTS (SELECT 1 FROM context_tasks ctx WHERE ctx.task_id=ANY(a.task_ids))
  UNION
  SELECT ea.asset_id
  FROM exploration_anchors ea
  JOIN exploration_nodes en ON en.id=ea.node_id
  JOIN context_tasks ctx ON ctx.exploration_id=en.exploration_id
  UNION
  SELECT DISTINCT a.id
  FROM assets a
  JOIN task_scope ts ON (
       (ts.kind='company'     AND a.company_id=ts.company_id)
    OR (ts.kind='root_domain' AND a.root_domain=ts.domain)
    OR (ts.kind='subdomain'   AND a.domain=ts.domain)
    OR (ts.kind IN ('ip','cidr') AND ts.net >>= try_inet(a.ip))
    OR (ts.kind='icp' AND (
         lower(regexp_replace(COALESCE(a.icp,''), '[[:space:]]+', '', 'g')) = ts.value
         OR lower(regexp_replace(COALESCE(a.app_icp,''), '[[:space:]]+', '', 'g')) = ts.value
       ))
  )
  JOIN context_tasks ctx ON ctx.task_id=ts.task_id
  WHERE a.id IN (SELECT id FROM visible_assets)
)
SELECT COALESCE(a.domain,''), COALESCE(a.ip,''), COALESCE(a.url,'')
FROM assets a JOIN context_assets ctx ON ctx.id=a.id`, taskID)
	if err != nil {
		return nil, err
	}
	hosts := map[string]struct{}{}
	add := func(host string) {
		host = strings.TrimSpace(strings.ToLower(host))
		if host != "" {
			hosts[host] = struct{}{}
		}
	}
	for rows.Next() {
		var domain, ip, rawURL string
		if err := rows.Scan(&domain, &ip, &rawURL); err != nil {
			return nil, err
		}
		add(domain)
		add(ip)
		if parsed, err := url.Parse(rawURL); err == nil {
			add(parsed.Hostname())
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	// A task may be scoped to domains before the asset graph has materialized
	// every matching subdomain/service row. Include the declared scope values so
	// task HTTP history still sees the real recorded traffic. Root domains use a
	// wildcard marker understood by traffic.Page and therefore include subdomains.
	scopes, err := s.ListTaskScopeWithSources(taskID)
	if err != nil {
		return nil, err
	}
	rootDomains := map[string]bool{}
	for _, scope := range scopes {
		domain := strings.TrimSpace(strings.ToLower(scope.Domain))
		switch scope.Kind {
		case "root_domain":
			if domain != "" {
				add(domain)
				rootDomains[domain] = false
			}
		case "subdomain":
			if domain != "" {
				add(domain)
			}
		case "ip", "cidr":
			add(strings.TrimSpace(strings.ToLower(scope.Value)))
			network := strings.TrimSpace(strings.ToLower(scope.Net))
			add(network)
			if slash := strings.IndexByte(network, '/'); slash > 0 {
				add(network[:slash])
			}
		}
	}
	for _, scope := range scopes {
		if scope.Kind != "subdomain" {
			continue
		}
		domain := strings.TrimSpace(strings.ToLower(scope.Domain))
		for root := range rootDomains {
			if domain == root || strings.HasSuffix(domain, "."+root) {
				rootDomains[root] = true
			}
		}
	}
	for root, hasChildren := range rootDomains {
		if !hasChildren {
			add("*." + root)
		}
	}
	out := make([]string, 0, len(hosts))
	for host := range hosts {
		out = append(out, host)
	}
	sort.Strings(out)
	return out, nil
}

// ── 未覆盖面（给 planner 的调度依据）──
//
// 为什么单开这个方法而不是复用 TaskCoverageWithSources：
// 覆盖度只给一个百分数（如 80%），模型无法据此决定「接下来测哪个资产的哪个面」。
// 多资产任务里真正需要的是：还有多少资产零触碰、它们是什么类型、以及哪些资产
// 曾经被测过但很久没再动。这三件事才能把「资源全压在一条链上」纠正回来。

// UntestedSurface 是未覆盖面的聚合视图。
type UntestedSurface struct {
	Total     int              `json:"total"`     // 范围内零事实锚点的资产总数
	ByType    []CoverageByType `json:"by_type"`   // 未测资产的类型分布（按未测数降序）
	Sample    []CoverageAsset  `json:"sample"`    // 最多 N 条样本，供模型直接点名
	Stale     []StaleAsset     `json:"stale"`     // 有事实但长期未再触碰的资产
	Truncated bool             `json:"truncated"` // Sample 是否只给了前 N 条
}

// StaleAsset 是一个「测过但很久没动」的资产。
// 这类资产是最容易被单条攻击链饿死的：它已进入 tested，覆盖率不再提醒，
// 但它的测试面很可能只做了一半。
type StaleAsset struct {
	ID                int64  `json:"id"`
	Type              string `json:"type"`
	Label             string `json:"label"`
	LastTouchedMinute int64  `json:"last_touched_minutes"`
}

// UntestedSurfaceWithSources 汇总本任务（含直接关联任务）的未覆盖面。
//
// staleMinutes 是「多久没碰算陈旧」的阈值；<=0 时用默认 180 分钟。
// sampleLimit 是样本条数上限；<=0 时用默认 8。
func (s *AssetStore) UntestedSurfaceWithSources(taskID int64, staleMinutes, sampleLimit int) (*UntestedSurface, error) {
	if staleMinutes <= 0 {
		staleMinutes = 180
	}
	if sampleLimit <= 0 {
		sampleLimit = 8
	}
	out := &UntestedSurface{ByType: []CoverageByType{}, Sample: []CoverageAsset{}, Stale: []StaleAsset{}}

	// 1) 未测资产总数 + 类型分布。按未测数降序——模型第一眼看到的就是最大的窟窿。
	rows, err := s.db.Query(`WITH `+contextCoverageCTE+`
SELECT target.type, count(*) AS untested
FROM target
WHERE target.id NOT IN (SELECT asset_id FROM tested)
GROUP BY target.type
ORDER BY untested DESC, target.type`, taskID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var byType CoverageByType
		if err := rows.Scan(&byType.Type, &byType.Total); err != nil {
			rows.Close()
			return nil, err
		}
		out.ByType = append(out.ByType, byType)
		out.Total += byType.Total
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	// 2) 样本：让模型能直接点名（"先测 211.149.170.65 和 wxpt.xifangtong.cn"），
	//    而不是只知道"还有 47 个没测"这种无法落地的数字。
	sampleRows, err := s.db.Query(`WITH `+contextCoverageCTE+`
SELECT target.id, target.type, target.label
FROM target
WHERE target.id NOT IN (SELECT asset_id FROM tested)
ORDER BY target.type, target.id
LIMIT $2`, taskID, sampleLimit+1)
	if err != nil {
		return nil, err
	}
	for sampleRows.Next() {
		var a CoverageAsset
		if err := sampleRows.Scan(&a.ID, &a.Type, &a.Label); err != nil {
			sampleRows.Close()
			return nil, err
		}
		a.Label = truncateLabel(a.Label)
		out.Sample = append(out.Sample, a)
	}
	if err := sampleRows.Err(); err != nil {
		sampleRows.Close()
		return nil, err
	}
	sampleRows.Close()
	if len(out.Sample) > sampleLimit {
		out.Sample = out.Sample[:sampleLimit]
		out.Truncated = true
	}

	// 3) 陈旧资产：已 tested 但最后一次事实锚点早于阈值。
	//    用 max(created_at) 作为"最后触碰"的代理——锚点本身就是写入探索图的时刻。
	staleRows, err := s.db.Query(`WITH `+contextCoverageCTE+`
SELECT target.id, target.type, target.label,
       FLOOR(EXTRACT(EPOCH FROM (now() - MAX(touched.t))) / 60)::bigint AS mins
FROM target
JOIN (
  SELECT ea.asset_id, en.created_at AS t
  FROM exploration_anchors ea
  JOIN exploration_nodes en ON en.id = ea.node_id
  JOIN context_tasks ctx ON ctx.exploration_id = en.exploration_id
) touched ON touched.asset_id = target.id
GROUP BY target.id, target.type, target.label
HAVING FLOOR(EXTRACT(EPOCH FROM (now() - MAX(touched.t))) / 60) >= $2
ORDER BY mins DESC
LIMIT $3`, taskID, staleMinutes, sampleLimit)
	if err != nil {
		// 陈旧资产是增强信息，查不出来不该让整个态势失败。
		return out, nil
	}
	defer staleRows.Close()
	for staleRows.Next() {
		var a StaleAsset
		if err := staleRows.Scan(&a.ID, &a.Type, &a.Label, &a.LastTouchedMinute); err != nil {
			break
		}
		a.Label = truncateLabel(a.Label)
		out.Stale = append(out.Stale, a)
	}
	return out, nil
}

// truncateLabel 截断资产标签，避免把整段 URL 说明文字塞进 planner 上下文。
//
// 真实数据里出现过 2000+ 字符的 label（agent 把注释写进了 url 字段）：
// untested_surface 一次带 8 条样本，不截断就是上万字符的噪声，而模型只需要
// 能识别出"这是哪个资产"。
func truncateLabel(s string) string {
	const max = 120
	rs := []rune(s)
	if len(rs) <= max {
		return s
	}
	return string(rs[:max]) + "…"
}

// contextAssetsCTE 是「本任务可见的资产 id 集合」（任务归属 + 事实锚点 + scope 匹配）。
//
// 与 contextCoverageCTE 里的 target 不同：target 带 label 且面向覆盖度统计，
// 这里只要 id 集合，用于「某站点下有没有 endpoint」这类存在性判断。
const contextAssetsCTE = `,
context_assets AS (
  SELECT DISTINCT a.id
  FROM assets a
  WHERE EXISTS (SELECT 1 FROM context_tasks ctx WHERE ctx.task_id=ANY(a.task_ids))
  UNION
  SELECT ea.asset_id
  FROM exploration_anchors ea
  JOIN exploration_nodes en ON en.id=ea.node_id
  JOIN context_tasks ctx ON ctx.exploration_id=en.exploration_id
  UNION
  SELECT DISTINCT a.id
  FROM assets a
  JOIN task_scope ts ON (
       (ts.kind='company'     AND a.company_id = ts.company_id)
    OR (ts.kind='root_domain' AND a.root_domain = ts.domain)
    OR (ts.kind='subdomain'   AND a.domain = ts.domain)
    OR (ts.kind IN ('ip','cidr') AND ts.net >>= try_inet(a.ip))
    OR (ts.kind='icp' AND (
         lower(regexp_replace(COALESCE(a.icp,''), '[[:space:]]+', '', 'g')) = ts.value
         OR lower(regexp_replace(COALESCE(a.app_icp,''), '[[:space:]]+', '', 'g')) = ts.value
       ))
  )
  JOIN context_tasks ctx ON ctx.task_id=ts.task_id
  WHERE a.id IN (SELECT id FROM visible_assets)
)`

// SitesWithoutEndpoints 返回「范围内有站点资产、但一条 endpoint 都没枚举到」的站点。
//
// 为什么这个信号值得单独给 planner：一个站点能被枚举出接口，说明前面已经做过
// 探测；一个站点零 endpoint，通常意味着它**根本没被碰过**——这是最典型的
// "漏测资产"。planner 视角里它比覆盖率百分比更有指向性。
//
// 判定：取范围内的 app / subdomain / root_domain 资产，其 domain（或 app 的
// root_domain）下不存在任何 assets.type='endpoint' 且同样落在范围内的记录。
// limit<=0 时默认 10 条。
func (s *AssetStore) SitesWithoutEndpoints(taskID int64, limit int) ([]CoverageAsset, int, error) {
	if limit <= 0 {
		limit = 10
	}
	// 站点候选：app / subdomain / root_domain，用 domain 归一化后去重。
	const sitesCTE = `WITH ` + contextCoverageCTE + contextAssetsCTE + `,
sites AS (
  SELECT DISTINCT ON (COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')))
         a.id,
         COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')) AS host,
         COALESCE(a.url, a.domain, a.root_domain, '') AS label,
         a.type
  FROM assets a
  JOIN context_assets ctx ON ctx.id = a.id
  WHERE a.type IN ('app','subdomain','root_domain')
    AND COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')) <> ''
  ORDER BY COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')), a.id
),
hits AS (
  SELECT s.id FROM sites s
  WHERE NOT EXISTS (
    SELECT 1 FROM assets e
    JOIN context_assets cte ON cte.id = e.id
    WHERE e.type = 'endpoint'
      AND COALESCE(NULLIF(e.domain,''), NULLIF(e.root_domain,'')) = s.host
  )
)
SELECT count(*) FROM hits`
	var total int
	if err := s.db.QueryRow(sitesCTE, taskID).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.Query(`WITH `+contextCoverageCTE+contextAssetsCTE+`,
sites AS (
  SELECT DISTINCT ON (COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')))
         a.id,
         COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')) AS host,
         COALESCE(a.url, a.domain, a.root_domain, '') AS label,
         a.type
  FROM assets a
  JOIN context_assets ctx ON ctx.id = a.id
  WHERE a.type IN ('app','subdomain','root_domain')
    AND COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')) <> ''
  ORDER BY COALESCE(NULLIF(a.domain,''), NULLIF(a.root_domain,'')), a.id
)
SELECT s.id, s.type, s.label FROM sites s
WHERE NOT EXISTS (
  SELECT 1 FROM assets e
  JOIN visible_assets cte ON cte.id = e.id
  WHERE e.type = 'endpoint'
    AND COALESCE(NULLIF(e.domain,''), NULLIF(e.root_domain,'')) = s.host
)
ORDER BY s.host
LIMIT $2`, taskID, limit)
	if err != nil {
		return nil, total, err
	}
	defer rows.Close()
	out := []CoverageAsset{}
	for rows.Next() {
		var a CoverageAsset
		if err := rows.Scan(&a.ID, &a.Type, &a.Label); err != nil {
			return nil, total, err
		}
		a.Label = truncateLabel(a.Label)
		out = append(out, a)
	}
	return out, total, rows.Err()
}
