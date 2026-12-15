package traffic

import (
	"context"
)

// CountAnnualHTTP returns the number of recorded HTTP exchanges whose timestamp
// falls in [startUnix, endUnix). It is deliberately count-only: the annual
// report never reads hosts, URLs, or bodies.
func (t *Traffic) CountAnnualHTTP(ctx context.Context, startUnix, endUnix int64) (int64, bool) {
	if t == nil || t.db == nil {
		return 0, false
	}
	var count int64
	if err := t.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM exchanges WHERE ts >= ? AND ts < ?`, startUnix, endUnix).Scan(&count); err != nil {
		return 0, false
	}
	return count, true
}
