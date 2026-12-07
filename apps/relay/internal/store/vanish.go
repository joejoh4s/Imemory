package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"imemory/relay/internal/canonical"
	"imemory/relay/internal/policy"
)

// NIP-62 requests to vanish. A kind 62 that names this relay (policy.VanishNamesRelay: a `relay`
// tag with its public URL or ALL_RELAYS) is stored for good, with its account_deletions row and its
// outbox row (op `vanish`), in one transaction. From that commit the relay serves and takes none of
// the author's events created at or before the request's created_at; a later event is taken as
// usual (the same key can start again, as NIP-62 has it). VanishBatch then deletes the old rows a
// batch at a time. A kind 5 naming a kind 62 has no effect (NIP-62).
//
// A per-account advisory lock orders the request against the account's other writes: every write
// takes it shared, the request exclusively, so no event older than the request commits after it.

var (
	// ErrVanished: the author asked this relay to delete everything up to this event's time
	ErrVanished = errors.New("blocked: the author asked this relay to delete this account's events (NIP-62)")
	// ErrVanishNotForUs: the request names neither this relay nor ALL_RELAYS
	ErrVanishNotForUs = errors.New("invalid: this request to vanish does not name this relay")
)

// vanishLockNamespace keys the per-account lock (two-int advisory space; 24 replaceable writes)
const vanishLockNamespace = 62

// VanishedSQL is true for an event row `r` whose author vanished after it (any kind but the request
// itself; the caller leaves kind 62 out)
const VanishedSQL = `EXISTS (SELECT 1 FROM account_deletions ad WHERE ad.pubkey = r.pubkey AND ad.cutoff >= r.created_at)`

// lockAccount takes the account's vanish lock for this transaction: shared for its writes,
// exclusive for a request to vanish.
func lockAccount(ctx context.Context, tx pgx.Tx, pubkey string, exclusive bool) error {
	q := `SELECT pg_advisory_xact_lock_shared($1, hashtext($2))`
	if exclusive {
		q = `SELECT pg_advisory_xact_lock($1, hashtext($2))`
	}
	_, err := tx.Exec(ctx, q, vanishLockNamespace, pubkey)
	return err
}

// refusedByVanish: under the account's shared lock, ErrVanished for an event created at or before
// one of its author's requests to vanish.
func refusedByVanish(ctx context.Context, tx pgx.Tx, pubkey string, createdAt int64) error {
	if err := lockAccount(ctx, tx, pubkey, false); err != nil {
		return err
	}
	var gone bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM account_deletions
		                WHERE pubkey = $1 AND cutoff >= to_timestamp($2::double precision) AT TIME ZONE 'UTC')`,
		pubkey, float64(createdAt)).Scan(&gone)
	if err != nil {
		return err
	}
	if gone {
		return ErrVanished
	}
	return nil
}

// saveVanish stores a request to vanish (see the file comment). `own` are the relay's public URLs.
func saveVanish(ctx context.Context, tx pgx.Tx, ce canonical.Event, raw []byte, own []string) (Written, error) {
	if !policy.VanishNamesRelay(ce.Tags, own) {
		return Written{}, ErrVanishNotForUs
	}
	if err := lockAccount(ctx, tx, ce.PubKey, true); err != nil {
		return Written{}, err
	}
	inserted, err := insertEvent(ctx, tx, ce, raw, false)
	if err != nil || !inserted {
		return Written{}, firstErr(err, ErrDuplicate)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO account_deletions (request_id, pubkey, cutoff)
		VALUES ($1, $2, to_timestamp($3::double precision) AT TIME ZONE 'UTC')`,
		ce.ID, ce.PubKey, float64(ce.CreatedAt)); err != nil {
		return Written{}, err
	}
	return Written{Op: "vanish"}, outbox(ctx, tx, ce, "vanish", nil)
}

// VanishResult is one VanishBatch call.
type VanishResult struct {
	// Request is the request worked on ("" when none was waiting)
	Request string
	// Deleted rows removed
	Deleted int
	// Done: the request has no old row left (events_done_at set)
	Done bool
}

// VanishBatch deletes up to `limit` old event rows (their tags with them) of the oldest request
// whose deletion is not done, in one transaction. Requests are taken with SKIP LOCKED, so relays
// sharing the database work on different ones; running it again after a failure picks up where it
// stopped.
func (s *Store) VanishBatch(ctx context.Context, limit int) (VanishResult, error) {
	var out VanishResult
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var pubkey string
		var cutoff time.Time
		// A request whose last batch failed waits (retry_after), so it never holds up the others
		err := tx.QueryRow(ctx, `
			SELECT request_id, pubkey, cutoff FROM account_deletions
			 WHERE events_done_at IS NULL AND (retry_after IS NULL OR retry_after <= now())
			 ORDER BY received_at, request_id LIMIT 1 FOR UPDATE SKIP LOCKED`).Scan(&out.Request, &pubkey, &cutoff)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `
			DELETE FROM nostr_event_raw WHERE event_id IN (
			  SELECT event_id FROM nostr_event_raw
			   WHERE pubkey = $1 AND created_at <= $2 AND kind <> 62
			   ORDER BY event_id LIMIT $3)`, pubkey, cutoff, limit)
		if err != nil {
			return err
		}
		out.Deleted = int(tag.RowsAffected())
		if out.Deleted < limit {
			if _, err := tx.Exec(ctx, `UPDATE account_deletions SET events_done_at = now(), last_error = NULL, retry_after = NULL WHERE request_id = $1`, out.Request); err != nil {
				return err
			}
			out.Done = true
		}
		return nil
	})
	if err != nil {
		if out.Request != "" {
			// Recorded apart (the batch rolled back): five minutes before the next try
			if _, rerr := s.DB.Exec(ctx, `
				UPDATE account_deletions SET attempts = attempts + 1, last_error = left($2, 2000), retry_after = now() + interval '5 minutes'
				 WHERE request_id = $1`, out.Request, err.Error()); rerr != nil {
				return VanishResult{}, errors.Join(err, rerr)
			}
			return VanishResult{Request: out.Request}, &VanishFailed{Request: out.Request, Err: err}
		}
		return VanishResult{}, err
	}
	return out, nil
}

// VanishFailed: a batch of request Request failed (recorded on its row; tried again later)
type VanishFailed struct {
	Request string
	Err     error
}

func (e *VanishFailed) Error() string { return "request " + e.Request + ": " + e.Err.Error() }
func (e *VanishFailed) Unwrap() error { return e.Err }
