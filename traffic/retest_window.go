package traffic

import (
	"context"
	"strings"
)

// ExchangesBetween returns real recorded exchanges for the given hosts inside
// a retest's time window. It only exposes metadata; bodies are loaded lazily
// through Get/exchange endpoint. Used to attach verifiable traffic to retest
// evidence without inventing steps the agent did not actually perform.
func (t *Traffic) ExchangesBetween(ctx context.Context, from, to int64, hosts []string, limit int) []ExchangeMeta {
	if t == nil || t.db == nil || from <= 0 || to < from || len(hosts) == 0 {
		return nil
	}
	if limit <= 0 || limit > 500 {
		limit = 300
	}
	clean := make([]string, 0, len(hosts))
	seen := map[string]bool{}
	for _, raw := range hosts {
		h := strings.ToLower(strings.TrimSpace(raw))
		if h != "" && !seen[h] {
			seen[h] = true
			clean = append(clean, h)
		}
	}
	if len(clean) == 0 {
		return nil
	}
	ph := make([]string, len(clean))
	args := make([]any, 0, len(clean)+3)
	args = append(args, from, to)
	for i, h := range clean {
		ph[i] = "?"
		args = append(args, h)
	}
	args = append(args, limit)
	q := `SELECT ` + exchangeMetaCols + ` FROM exchanges WHERE ts>=? AND ts<=? AND lower(host) IN (` + strings.Join(ph, ",") + `) ORDER BY ts ASC, id ASC LIMIT ?`
	rows, err := t.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := make([]ExchangeMeta, 0, 32)
	for rows.Next() {
		m, err := scanExchangeMeta(rows)
		if err != nil {
			return nil
		}
		out = append(out, m)
	}
	return out
}
