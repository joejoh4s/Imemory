package store

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"fiatjaf.com/nostr"
)

// Query is one REQ filter as SQL: only events that are neither deleted, nor superseded, nor
// without content (raw_json NULL), newest first (NIP-01: then lower id), at most min(limit,
// maxLimit). Tag filters use the indexed single-letter tags (IndexedTags). Nor an account's events
// up to its request to vanish (kind 62, which is served itself).
type Query struct {
	SQL  string
	Args []any
	// None: the filter can match nothing (an empty list, a tag name that is never indexed)
	None bool
}

// BuildQuery turns a filter into SQL.
func BuildQuery(f nostr.Filter, maxLimit int) Query {
	var where []string
	var args []any
	arg := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}
	where = append(where, "r.deleted_at IS NULL", "r.superseded_at IS NULL", "r.raw_json IS NOT NULL")
	// Nothing of an account up to its request to vanish; the request itself stays (it asks the
	// other relays too)
	where = append(where, "(r.kind = 62 OR NOT "+VanishedSQL+")")

	if f.IDs != nil {
		if len(f.IDs) == 0 {
			return Query{None: true}
		}
		ids := make([]string, len(f.IDs))
		for i, id := range f.IDs {
			ids[i] = id.Hex()
		}
		where = append(where, "r.event_id = ANY("+arg(ids)+"::text[])")
	}
	if f.Authors != nil {
		if len(f.Authors) == 0 {
			return Query{None: true}
		}
		authors := make([]string, len(f.Authors))
		for i, a := range f.Authors {
			authors[i] = a.Hex()
		}
		where = append(where, "r.pubkey = ANY("+arg(authors)+"::text[])")
	}
	if f.Kinds != nil {
		if len(f.Kinds) == 0 {
			return Query{None: true}
		}
		kinds := make([]int32, len(f.Kinds))
		for i, k := range f.Kinds {
			kinds[i] = int32(k)
		}
		where = append(where, "r.kind = ANY("+arg(kinds)+"::int[])")
	}
	if f.Since != 0 {
		where = append(where, "r.created_at >= to_timestamp("+arg(float64(f.Since))+"::double precision) AT TIME ZONE 'UTC'")
	}
	if f.Until != 0 {
		where = append(where, "r.created_at <= to_timestamp("+arg(float64(f.Until))+"::double precision) AT TIME ZONE 'UTC'")
	}
	names := make([]string, 0, len(f.Tags))
	for name := range f.Tags {
		names = append(names, name)
	}
	sort.Strings(names) // stable SQL text for tests
	for _, name := range names {
		values := f.Tags[name]
		if len(name) != 1 || !(name[0] >= 'a' && name[0] <= 'z' || name[0] >= 'A' && name[0] <= 'Z') || len(values) == 0 {
			return Query{None: true}
		}
		where = append(where, "EXISTS (SELECT 1 FROM nostr_event_tags t WHERE t.event_id = r.event_id AND t.name = "+
			arg(name)+" AND t.value = ANY("+arg(values)+"::text[]))")
	}

	limit := maxLimit
	if f.Limit > 0 && f.Limit < maxLimit {
		limit = f.Limit
	}
	sql := "SELECT r.raw_json FROM nostr_event_raw r WHERE " + strings.Join(where, " AND ") +
		" ORDER BY r.created_at DESC, r.event_id ASC LIMIT " + arg(limit)
	return Query{SQL: sql, Args: args}
}

// QueryEvents runs one filter. Rows that do not decode are skipped.
func (s *Store) QueryEvents(ctx context.Context, f nostr.Filter, maxLimit int) ([]nostr.Event, error) {
	q := BuildQuery(f, maxLimit)
	if q.None {
		return nil, nil
	}
	rows, err := s.DB.Query(ctx, q.SQL, q.Args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []nostr.Event
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var evt nostr.Event
		if err := json.Unmarshal([]byte(raw), &evt); err != nil {
			continue
		}
		out = append(out, evt)
	}
	return out, rows.Err()
}
