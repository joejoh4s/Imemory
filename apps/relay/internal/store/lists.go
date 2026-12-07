package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"imemory/relay/internal/canonical"
)

// savePersonalList stores a mute list or bookmark list (policy.PersonalListKinds, NIP-51). Like the
// other replaceable kinds the newest version wins (NIP-01: higher created_at, then lower id), but
// only that version is kept: older versions are deleted, an older one arriving later is refused
// (ErrOlderList). No outbox row: these lists are the user's own, mostly encrypted, and not indexed.
func savePersonalList(ctx context.Context, tx pgx.Tx, ce canonical.Event, raw []byte) (Written, error) {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, hashtext($2))`, advisoryNamespace, fmt.Sprintf("%s:%d", ce.PubKey, ce.Kind)); err != nil {
		return Written{}, err
	}
	if deleted, err := deletedByAuthor(ctx, tx, ce.ID, ce.PubKey); err != nil || deleted {
		return Written{}, firstErr(err, ErrDeleted)
	}
	var newer bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM nostr_event_raw
		                WHERE pubkey = $1 AND kind = $2 AND event_id <> $3
		                  AND (extract(epoch FROM created_at)::bigint > $4
		                       OR (extract(epoch FROM created_at)::bigint = $4 AND event_id < $3)))`,
		ce.PubKey, ce.Kind, ce.ID, ce.CreatedAt).Scan(&newer); err != nil {
		return Written{}, err
	}
	if newer {
		return Written{}, ErrOlderList
	}
	inserted, err := insertEvent(ctx, tx, ce, raw, false)
	if err != nil || !inserted {
		return Written{}, firstErr(err, ErrDuplicate)
	}
	// Older versions go, their tags with them (ON DELETE CASCADE)
	if _, err := tx.Exec(ctx, `
		DELETE FROM nostr_event_raw WHERE pubkey = $1 AND kind = $2 AND event_id <> $3`,
		ce.PubKey, ce.Kind, ce.ID); err != nil {
		return Written{}, err
	}
	return Written{Op: "replace"}, nil
}
