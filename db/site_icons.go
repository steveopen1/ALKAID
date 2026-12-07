// site_icons.go：站点图标（favicon）的缓存读写。
//
// 图标由后台扫描器抓取后落到 site_icons，前端只读列表与图片；不在这里做网络请求，
// 保证 DB 层可测试、可替换。
package db

import (
	"database/sql"
	"time"
)

// SiteIcon 是资产模块「站点图标」视图的一行：候选 host + 资产数 + 抓取状态。
type SiteIcon struct {
	Host        string
	RootDomain  string
	Assets      int
	Status      string
	ContentType string
	IconURL     string
	PageURL     string
	Error       string
	FetchedAt   *time.Time
	HasIcon     bool
}

// SiteIconTargets 返回需要抓取的 host：
//   - 从未抓过；
//   - 上次失败（允许重试）；
//   - 成功但超过 7 天（图标会换）。
//
// 按资产数从多到少，优先给重要站点补图标。
func (s *AssetStore) SiteIconTargets(limit int) ([]SiteIcon, error) {
	if limit <= 0 {
		limit = 200
	}
	rows, err := s.db.Query(`
WITH hosts AS (
    SELECT COALESCE(NULLIF(root_domain,''), NULLIF(domain,'')) AS host, count(*) AS assets
    FROM assets
    WHERE COALESCE(NULLIF(root_domain,''), NULLIF(domain,'')) <> ''
    GROUP BY 1
)
SELECT h.host, h.assets, COALESCE(i.root_domain,''), COALESCE(i.status,'pending'),
       COALESCE(i.icon_url,''), COALESCE(i.page_url,''), COALESCE(i.error,''), i.fetched_at
FROM hosts h
LEFT JOIN site_icons i ON i.host = h.host
WHERE i.host IS NULL
   OR i.status IN ('pending','error')
   OR (i.status = 'success' AND (i.fetched_at IS NULL OR i.fetched_at < now() - interval '7 days'))
ORDER BY h.assets DESC, h.host
LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SiteIcon
	for rows.Next() {
		var item SiteIcon
		var fetched sql.NullTime
		if err := rows.Scan(&item.Host, &item.Assets, &item.RootDomain, &item.Status,
			&item.IconURL, &item.PageURL, &item.Error, &fetched); err != nil {
			return nil, err
		}
		if fetched.Valid {
			t := fetched.Time
			item.FetchedAt = &t
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// ListSiteIcons 返回全部候选 host（含尚未抓取的），供前端网格展示。
func (s *AssetStore) ListSiteIcons(limit int) ([]SiteIcon, error) {
	if limit <= 0 {
		limit = 500
	}
	rows, err := s.db.Query(`
WITH hosts AS (
    SELECT COALESCE(NULLIF(root_domain,''), NULLIF(domain,'')) AS host, count(*) AS assets
    FROM assets
    WHERE COALESCE(NULLIF(root_domain,''), NULLIF(domain,'')) <> ''
    GROUP BY 1
)
SELECT h.host, h.assets, COALESCE(i.root_domain,''), COALESCE(i.status,'pending'),
       COALESCE(i.content_type,''), COALESCE(i.icon_url,''), COALESCE(i.page_url,''),
       COALESCE(i.error,''), i.fetched_at, i.data IS NOT NULL
FROM hosts h
LEFT JOIN site_icons i ON i.host = h.host
ORDER BY h.assets DESC, h.host
LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SiteIcon
	for rows.Next() {
		var item SiteIcon
		var fetched sql.NullTime
		if err := rows.Scan(&item.Host, &item.Assets, &item.RootDomain, &item.Status,
			&item.ContentType, &item.IconURL, &item.PageURL, &item.Error, &fetched, &item.HasIcon); err != nil {
			return nil, err
		}
		if fetched.Valid {
			t := fetched.Time
			item.FetchedAt = &t
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// PutSiteIcon 写入成功抓取的图标。
func (s *AssetStore) PutSiteIcon(item SiteIcon, data []byte) error {
	_, err := s.db.Exec(`
INSERT INTO site_icons (host, root_domain, page_url, icon_url, content_type, data, status, error, fetched_at, updated_at)
VALUES ($1,$2,$3,$4,$5,$6,'success','',now(),now())
ON CONFLICT (host) DO UPDATE SET
    root_domain=EXCLUDED.root_domain, page_url=EXCLUDED.page_url, icon_url=EXCLUDED.icon_url,
    content_type=EXCLUDED.content_type, data=EXCLUDED.data, status='success', error='',
    fetched_at=now(), updated_at=now()`,
		item.Host, item.RootDomain, item.PageURL, item.IconURL, item.ContentType, data)
	return err
}

// MarkSiteIcon 记录抓取开始/失败状态（失败保留旧图标，避免一次网络抖动把图标清空）。
func (s *AssetStore) MarkSiteIcon(host, status, errMsg string) error {
	_, err := s.db.Exec(`
INSERT INTO site_icons (host, status, error, updated_at)
VALUES ($1,$2,$3,now())
ON CONFLICT (host) DO UPDATE SET status=$2, error=$3, updated_at=now()`,
		host, status, errMsg)
	return err
}

// SiteIconData 返回已缓存的图标字节与 content-type。
func (s *AssetStore) SiteIconData(host string) ([]byte, string, error) {
	var data []byte
	var contentType string
	err := s.db.QueryRow(`SELECT data, content_type FROM site_icons WHERE host=$1 AND status='success' AND data IS NOT NULL`, host).
		Scan(&data, &contentType)
	return data, contentType, err
}
