// Package store is the relay's PostgreSQL storage (schema.sql). Every write of one event is one
// transaction: the event row (nostr_event_raw), its indexed tags (nostr_event_tags) and a
// relay_outbox row that other services (a read index, for example) consume in order. A kind 5 also
// marks the events it deletes, in the same transaction.
package store

import (
	"context"
	"errors"
	"fmt"
	"regexp"

	"fiatjaf.com/nostr"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"imemory/relay/internal/canonical"
	"imemory/relay/internal/policy"
)

var (
	// ErrDuplicate: the event is already stored; nothing was written.
	ErrDuplicate = errors.New("duplicate: event already exists")
	// ErrDeleted: its author deleted it (NIP-09); it is never stored again.
	ErrDeleted = errors.New("blocked: this event was deleted by its author")
	// ErrOlderList: a personal list older than the stored version; refused, not "duplicate", so the
	// client knows its change was not kept and starts again from the newest list.
	ErrOlderList = errors.New("blocked: a newer version of this list is stored")
)

// advisoryNamespace keys the per (pubkey, kind) lock of replaceable writes (the two-int advisory
// lock space).
const advisoryNamespace = 24

var (
	eventID   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	pubkeyHex = eventID
)

// Store writes and reads the event table.
type Store struct {
	DB *pgxpool.Pool
	// OwnURLs are the relay's public URLs, which a request to vanish must name (or ALL_RELAYS)
	OwnURLs []string
}

// Written describes a stored event.
type Written struct {
	Op string // create | replace | delete | vanish
	// Deleted lists the events a kind:5 marked deleted.
	Deleted []string
}

// Save stores one verified event in one transaction.
func (s *Store) Save(ctx context.Context, evt nostr.Event) (Written, error) {
	ce := canonical.FromNostr(evt)
	raw, err := canonical.JSON(ce)
	if err != nil {
		return Written{}, err
	}
	var w Written
	err = pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		// A request to vanish takes the account's lock itself; any other event of the account
		// older than one is refused
		if evt.Kind != policy.VanishKind {
			if err := refusedByVanish(ctx, tx, ce.PubKey, ce.CreatedAt); err != nil {
				return err
			}
		}
		var err error
		switch {
		case evt.Kind == policy.VanishKind:
			w, err = saveVanish(ctx, tx, ce, raw, s.OwnURLs)
		case evt.Kind == 5:
			w, err = saveDeletion(ctx, tx, ce, raw)
		case policy.PersonalListKinds[evt.Kind]:
			w, err = savePersonalList(ctx, tx, ce, raw)
		case policy.ReplaceableKinds[evt.Kind]:
			w, err = saveReplaceable(ctx, tx, ce, raw)
		default:
			w, err = saveRegular(ctx, tx, ce, raw)
		}
		return err
	})
	return w, err
}

// deletedByAuthor: a kind:5 of the same author names the id, including one that arrived first.
func deletedByAuthor(ctx context.Context, tx pgx.Tx, id, pubkey string) (bool, error) {
	var deleted bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM nostr_event_tags t JOIN nostr_event_raw d ON d.event_id = t.event_id
		                WHERE t.name = 'e' AND t.value = $1 AND d.kind = 5 AND d.pubkey = $2)`,
		id, pubkey).Scan(&deleted)
	return deleted, err
}

// insertEvent writes the event row and its tags; false when the id is already stored.
func insertEvent(ctx context.Context, tx pgx.Tx, ce canonical.Event, raw []byte, superseded bool) (bool, error) {
	tag, err := tx.Exec(ctx, `
		INSERT INTO nostr_event_raw (event_id, pubkey, kind, raw_json, created_at, superseded_at)
		VALUES ($1, $2, $3, $4, to_timestamp($5::double precision) AT TIME ZONE 'UTC',
		        CASE WHEN $6::boolean THEN now() AT TIME ZONE 'UTC' END)
		ON CONFLICT (event_id) DO NOTHING`,
		ce.ID, ce.PubKey, ce.Kind, string(raw), float64(ce.CreatedAt), superseded)
	if err != nil || tag.RowsAffected() == 0 {
		return false, err
	}
	err = insertTags(ctx, tx, ce.ID, ce.Tags)
	return err == nil, err
}

// insertTags writes the IndexedTags of an event row to nostr_event_tags.
func insertTags(ctx context.Context, tx pgx.Tx, id string, tags [][]string) error {
	names, values := IndexedTags(tags)
	if len(names) == 0 {
		return nil
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO nostr_event_tags (event_id, name, value)
		SELECT $1, n, v FROM unnest($2::text[], $3::text[]) AS t(n, v)
		ON CONFLICT DO NOTHING`, id, names, values)
	return err
}

func outbox(ctx context.Context, tx pgx.Tx, ce canonical.Event, op string, targets []string) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO relay_outbox (event_id, pubkey, kind, op, target_ids)
		VALUES ($1, $2, $3, $4, $5)`, ce.ID, ce.PubKey, ce.Kind, op, targets)
	return err
}

func saveRegular(ctx context.Context, tx pgx.Tx, ce canonical.Event, raw []byte) (Written, error) {
	if deleted, err := deletedByAuthor(ctx, tx, ce.ID, ce.PubKey); err != nil || deleted {
		return Written{}, firstErr(err, ErrDeleted)
	}
	if err := refusedByBlock(ctx, tx, ce); err != nil {
		return Written{}, err
	}
	inserted, err := insertEvent(ctx, tx, ce, raw, false)
	if err != nil || !inserted {
		return Written{}, firstErr(err, ErrDuplicate)
	}
	return Written{Op: "create"}, outbox(ctx, tx, ce, "create", nil)
}

// DeletionTargets are a kind:5's `e` tags, well-formed and deduplicated, in tag order (`a` tags
// are not used: no kind this relay stores is addressable).
func DeletionTargets(tags [][]string) []string {
	seen := map[string]bool{}
	var ids []string
	for _, t := range tags {
		if len(t) >= 2 && t[0] == "e" && eventID.MatchString(t[1]) && !seen[t[1]] {
			seen[t[1]] = true
			ids = append(ids, t[1])
		}
	}
	return ids
}

// saveDeletion stores a kind:5 (NIP-09) and marks every target of the same author that is not
// deleted yet: deleted_at on the event row, so it is no longer served. A personal list is deleted
// outright. The outbox row lists the events it marked.
func saveDeletion(ctx context.Context, tx pgx.Tx, ce canonical.Event, raw []byte) (Written, error) {
	inserted, err := insertEvent(ctx, tx, ce, raw, false)
	if err != nil || !inserted {
		return Written{}, firstErr(err, ErrDuplicate)
	}
	targets := DeletionTargets(ce.Tags)
	marked := []string{}
	if len(targets) > 0 {
		type row struct {
			id, pubkey string
			kind       int64
			deleted    bool
		}
		rows, err := tx.Query(ctx, `
			SELECT r.event_id, r.pubkey, r.kind, r.deleted_at IS NOT NULL
			  FROM nostr_event_raw r
			 WHERE r.event_id = ANY($1::text[]) ORDER BY r.event_id FOR UPDATE OF r`, targets)
		if err != nil {
			return Written{}, err
		}
		found := map[string]row{}
		for rows.Next() {
			var r row
			if err := rows.Scan(&r.id, &r.pubkey, &r.kind, &r.deleted); err != nil {
				rows.Close()
				return Written{}, err
			}
			found[r.id] = r
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return Written{}, err
		}
		for _, id := range targets {
			r, ok := found[id]
			// NIP-62: a kind 5 naming a request to vanish has no effect
			if !ok || r.pubkey != ce.PubKey || r.kind == 5 || r.kind == int64(policy.VanishKind) || r.deleted {
				continue
			}
			if policy.PersonalListKinds[nostr.Kind(r.kind)] {
				// A personal list is deleted outright, with no outbox row. The kind:5 stays, so the
				// list is not stored again (deletedByAuthor)
				if _, err := tx.Exec(ctx, `DELETE FROM nostr_event_raw WHERE event_id = $1`, r.id); err != nil {
					return Written{}, err
				}
				continue
			}
			if _, err := tx.Exec(ctx, `UPDATE nostr_event_raw SET deleted_at = coalesce(deleted_at, now() AT TIME ZONE 'UTC') WHERE event_id = $1`, r.id); err != nil {
				return Written{}, err
			}
			marked = append(marked, r.id)
		}
	}
	return Written{Op: "delete", Deleted: marked}, outbox(ctx, tx, ce, "delete", marked)
}

// saveReplaceable stores a version of a replaceable event. Older versions are marked superseded,
// not deleted; a version older than the latest is stored superseded at once. Queries return only
// the latest. Every version gets its outbox row.
func saveReplaceable(ctx context.Context, tx pgx.Tx, ce canonical.Event, raw []byte) (Written, error) {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, hashtext($2))`, advisoryNamespace, fmt.Sprintf("%s:%d", ce.PubKey, ce.Kind)); err != nil {
		return Written{}, err
	}
	if deleted, err := deletedByAuthor(ctx, tx, ce.ID, ce.PubKey); err != nil || deleted {
		return Written{}, firstErr(err, ErrDeleted)
	}
	type version struct {
		id        string
		createdAt int64
	}
	rows, err := tx.Query(ctx, `
		SELECT event_id, extract(epoch FROM created_at)::bigint FROM nostr_event_raw
		 WHERE pubkey = $1 AND kind = $2 AND superseded_at IS NULL AND deleted_at IS NULL AND event_id <> $3
		 FOR UPDATE`, ce.PubKey, ce.Kind, ce.ID)
	if err != nil {
		return Written{}, err
	}
	var current []version
	for rows.Next() {
		var v version
		if err := rows.Scan(&v.id, &v.createdAt); err != nil {
			rows.Close()
			return Written{}, err
		}
		current = append(current, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return Written{}, err
	}
	// NIP-01: the higher created_at wins, then the lower id
	newest := true
	for _, v := range current {
		if v.createdAt > ce.CreatedAt || (v.createdAt == ce.CreatedAt && v.id < ce.ID) {
			newest = false
			break
		}
	}
	inserted, err := insertEvent(ctx, tx, ce, raw, !newest)
	if err != nil || !inserted {
		return Written{}, firstErr(err, ErrDuplicate)
	}
	if newest {
		var superseded []string
		for _, v := range current {
			superseded = append(superseded, v.id)
		}
		if len(superseded) > 0 {
			if _, err := tx.Exec(ctx, `UPDATE nostr_event_raw SET superseded_at = now() AT TIME ZONE 'UTC' WHERE event_id = ANY($1::text[])`, superseded); err != nil {
				return Written{}, err
			}
		}
	}
	return Written{Op: "replace"}, outbox(ctx, tx, ce, "replace", nil)
}

func firstErr(err, otherwise error) error {
	if err != nil {
		return err
	}
	return otherwise
}

// IndexedTags are the (name, value) pairs the tag filters use: single-letter names a-z/A-Z and the
// first value, deduplicated; values over 512 bytes or with a NUL byte are not indexed (an index
// entry has a size limit, and text cannot hold NUL).
func IndexedTags(tags [][]string) (names, values []string) {
	seen := map[[2]string]bool{}
	for _, t := range tags {
		if len(t) < 2 || len(t[0]) != 1 {
			continue
		}
		c := t[0][0]
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z') {
			continue
		}
		v := t[1]
		if len(v) > 512 || containsNUL(v) {
			continue
		}
		key := [2]string{t[0], v}
		if seen[key] {
			continue
		}
		seen[key] = true
		names = append(names, t[0])
		values = append(values, v)
	}
	return names, values
}

func containsNUL(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] == 0 {
			return true
		}
	}
	return false
}
