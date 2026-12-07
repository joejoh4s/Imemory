package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"fiatjaf.com/nostr"
	"github.com/jackc/pgx/v5/pgxpool"
)

const ownURL = "wss://relay.example.test"

// vanishCleanup removes the account_deletions rows of a test key (newUser removes the rest)
func vanishCleanup(t *testing.T, db *pgxpool.Pool, pk string) {
	t.Cleanup(func() { mustExec(t, db, `DELETE FROM account_deletions WHERE pubkey = $1`, pk) })
}

// runVanish calls VanishBatch until request `id` is done (other tests' requests may come first)
func runVanish(t *testing.T, s *Store, db *pgxpool.Pool, id string, limit int) []VanishResult {
	t.Helper()
	var mine []VanishResult
	for i := 0; i < 100; i++ {
		res, err := s.VanishBatch(context.Background(), limit)
		if err != nil {
			t.Fatal(err)
		}
		if res.Request == id {
			mine = append(mine, res)
		}
		if count(t, db, `SELECT count(*) FROM account_deletions WHERE request_id = $1 AND events_done_at IS NOT NULL`, id) == 1 {
			return mine
		}
		if res.Request == "" {
			t.Fatalf("no request waiting, %s not done", id)
		}
	}
	t.Fatalf("request %s never done", id)
	return nil
}

func authorIDs(t *testing.T, s *Store, pk string) map[string]bool {
	t.Helper()
	evs, err := s.QueryEvents(context.Background(), nostr.Filter{Authors: []nostr.PubKey{nostr.MustPubKeyFromHex(pk)}}, 500)
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]bool{}
	for _, e := range evs {
		ids[e.ID.Hex()] = true
	}
	return ids
}

// TestVanish: a NIP-62 request that names this relay is stored for good with its row and outbox;
// from then on the author's older events are neither served nor taken, newer ones are; the batches
// delete the older rows and can run again.
func TestVanish(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db, OwnURLs: []string{ownURL}}
	ctx := context.Background()
	u := newUser(t, db)
	other := newUser(t, db)
	vanishCleanup(t, db, u.pk)

	at := func(minutes int) time.Time { return now.Add(time.Duration(minutes) * time.Minute) }
	othersPost := other.event(t, 20, "a pier at low tide", nil, at(-120))
	save := func(e nostr.Event) {
		t.Helper()
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatalf("kind %d: %v", e.Kind, err)
		}
	}
	save(othersPost)
	post := u.event(t, 20, "a lighthouse in fog", nil, at(-10))
	comment := u.event(t, 1111, "lovely", nostr.Tags{{"E", othersPost.ID.Hex()}, {"K", "20"}, {"e", othersPost.ID.Hex()}, {"k", "20"}, {"p", other.pk}}, at(-10))
	profile := u.event(t, 0, `{"name":"gull"}`, nil, at(-10))
	like := u.event(t, 7, "+", nostr.Tags{{"e", othersPost.ID.Hex()}}, at(-10))
	repost := u.event(t, 16, "", nostr.Tags{{"e", othersPost.ID.Hex()}, {"k", "20"}}, at(-9))
	follows := u.event(t, 3, "", nostr.Tags{{"p", other.pk}}, at(-9))
	mutes := u.event(t, 10000, "", nostr.Tags{{"t", "noise"}}, at(-9))
	relays := u.event(t, 10002, "", nostr.Tags{{"r", "wss://relay.example.org"}}, at(-9))
	gone := u.event(t, 20, "a deleted post", nil, at(-9))
	k5 := u.event(t, 5, "", nostr.Tags{{"e", gone.ID.Hex()}}, at(-8))
	for _, e := range []nostr.Event{post, comment, profile, like, repost, follows, mutes, relays, gone, k5} {
		save(e)
	}

	t.Run("a request that does not name this relay is refused", func(t *testing.T) {
		for name, tags := range map[string]nostr.Tags{
			"another relay": {{"relay", "wss://other.example.test"}},
			"no relay tag":  {{"p", u.pk}},
			"lower case":    {{"relay", "all_relays"}},
		} {
			e := u.event(t, 62, "", tags, at(-5))
			if _, err := s.Save(ctx, e); !errors.Is(err, ErrVanishNotForUs) {
				t.Errorf("%s: %v", name, err)
			}
		}
		if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE pubkey = $1 AND kind = 62`, u.pk); n != 0 {
			t.Errorf("%d refused requests stored", n)
		}
	})

	req := u.event(t, 62, "please remove everything", nostr.Tags{{"relay", "WSS://Relay.Example.Test/"}}, at(-5))
	if w, err := s.Save(ctx, req); err != nil || w.Op != "vanish" {
		t.Fatalf("request: %+v %v", w, err)
	}
	if _, err := s.Save(ctx, req); !errors.Is(err, ErrDuplicate) {
		t.Errorf("again: %v", err)
	}

	t.Run("stored with its row and outbox in one transaction", func(t *testing.T) {
		if n := count(t, db, `SELECT count(*) FROM account_deletions WHERE request_id = $1 AND pubkey = $2 AND cutoff = to_timestamp($3::double precision) AT TIME ZONE 'UTC' AND events_done_at IS NULL`,
			req.ID.Hex(), u.pk, float64(req.CreatedAt)); n != 1 {
			t.Error("no account_deletions row")
		}
		if n := count(t, db, `SELECT count(*) FROM relay_outbox WHERE event_id = $1 AND op = 'vanish' AND kind = 62`, req.ID.Hex()); n != 1 {
			t.Error("no vanish outbox row")
		}
	})

	t.Run("nothing older is served; the request itself is", func(t *testing.T) {
		ids := authorIDs(t, s, u.pk)
		if len(ids) != 1 || !ids[req.ID.Hex()] {
			t.Errorf("served %v, want only the request", ids)
		}
		// by id too
		evs, err := s.QueryEvents(ctx, nostr.Filter{IDs: []nostr.ID{post.ID}}, 10)
		if err != nil || len(evs) != 0 {
			t.Errorf("by id: %d %v", len(evs), err)
		}
		// others' events are untouched
		if !authorIDs(t, s, other.pk)[othersPost.ID.Hex()] {
			t.Error("another author's post is hidden")
		}
	})

	t.Run("nothing older is taken again; newer events are", func(t *testing.T) {
		old := u.event(t, 20, "an older post sent late", nil, at(-6))
		if _, err := s.Save(ctx, old); !errors.Is(err, ErrVanished) {
			t.Errorf("older post: %v", err)
		}
		// at the request's own second: still older (created_at <= cutoff)
		same := u.event(t, 1111, "same second", nostr.Tags{{"E", othersPost.ID.Hex()}, {"e", othersPost.ID.Hex()}}, time.Unix(int64(req.CreatedAt), 0))
		if _, err := s.Save(ctx, same); !errors.Is(err, ErrVanished) {
			t.Errorf("same second: %v", err)
		}
		// a newer event starts the account again (NIP-62)
		fresh := u.event(t, 20, "a new start", nil, time.Unix(int64(req.CreatedAt)+1, 0))
		save(fresh)
		if !authorIDs(t, s, u.pk)[fresh.ID.Hex()] {
			t.Error("a newer post is not served")
		}
	})

	t.Run("a kind 5 naming the request has no effect", func(t *testing.T) {
		undo := u.event(t, 5, "", nostr.Tags{{"e", req.ID.Hex()}}, time.Unix(int64(req.CreatedAt)+2, 0))
		w, err := s.Save(ctx, undo)
		if err != nil || len(w.Deleted) != 0 {
			t.Fatalf("%+v %v", w, err)
		}
		if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1 AND deleted_at IS NULL`, req.ID.Hex()); n != 1 {
			t.Error("the request was deleted")
		}
		if n := count(t, db, `SELECT count(*) FROM account_deletions WHERE request_id = $1`, req.ID.Hex()); n != 1 {
			t.Error("the request's row is gone")
		}
	})

	t.Run("the batches delete every older row; again changes nothing", func(t *testing.T) {
		runs := runVanish(t, s, db, req.ID.Hex(), 500)
		if len(runs) != 1 || !runs[0].Done || runs[0].Deleted != 10 {
			t.Fatalf("runs %+v", runs)
		}
		for name, e := range map[string]nostr.Event{
			"post": post, "comment": comment, "profile": profile, "like": like, "repost": repost, "follow list": follows,
			"mute list": mutes, "relay list": relays, "deleted post": gone, "kind 5": k5,
		} {
			if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, e.ID.Hex()); n != 0 {
				t.Errorf("%s still stored", name)
			}
		}
		if n := count(t, db, `SELECT count(*) FROM nostr_event_tags t JOIN unnest($1::text[]) i ON i = t.event_id`, []string{comment.ID.Hex(), like.ID.Hex()}); n != 0 {
			t.Errorf("%d tags left", n)
		}
		if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE pubkey = $1 AND kind <> 62`, u.pk); n != 2 {
			t.Errorf("%d rows, want the new post and the kind 5 after the request", n)
		}
		before := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE pubkey = $1`, u.pk)
		mustExec(t, db, `UPDATE account_deletions SET events_done_at = NULL WHERE request_id = $1`, req.ID.Hex())
		again := runVanish(t, s, db, req.ID.Hex(), 500)
		if len(again) != 1 || again[0].Deleted != 0 {
			t.Errorf("again: %+v", again)
		}
		if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE pubkey = $1`, u.pk); n != before {
			t.Error("a second run changed rows")
		}
	})
}

// TestVanishMany: a request over more rows than a batch takes is done over several transactions
func TestVanishMany(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	u := newUser(t, db)
	vanishCleanup(t, db, u.pk)
	// 1,203 likes (rows only: the batches read ids and kinds)
	mustExec(t, db, `
		INSERT INTO nostr_event_raw (event_id, pubkey, kind, raw_json, created_at)
		SELECT encode(sha256(($1 || i)::bytea), 'hex'), $1, 7, '{}', now() AT TIME ZONE 'UTC' - interval '1 hour'
		  FROM generate_series(1, 1203) i`, u.pk)
	req := u.event(t, 62, "", nostr.Tags{{"relay", "ALL_RELAYS"}}, now)
	if _, err := s.Save(ctx, req); err != nil {
		t.Fatal(err)
	}
	runs := runVanish(t, s, db, req.ID.Hex(), 500)
	if len(runs) != 3 || runs[0].Done || runs[1].Done || !runs[2].Done || runs[0].Deleted != 500 || runs[2].Deleted != 203 {
		t.Errorf("runs %+v", runs)
	}
	if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE pubkey = $1 AND kind = 7`, u.pk); n != 0 {
		t.Errorf("%d likes left", n)
	}
}

// TestVanishWaits: a request whose last batch failed waits (retry_after) and never holds up another
func TestVanishWaits(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	a, b := newUser(t, db), newUser(t, db)
	vanishCleanup(t, db, a.pk)
	vanishCleanup(t, db, b.pk)
	reqA := a.event(t, 62, "", nostr.Tags{{"relay", "ALL_RELAYS"}}, now.Add(-time.Minute))
	reqB := b.event(t, 62, "", nostr.Tags{{"relay", "ALL_RELAYS"}}, now)
	for _, r := range []nostr.Event{reqA, reqB} {
		if _, err := s.Save(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	mustExec(t, db, `UPDATE account_deletions SET attempts = 1, last_error = 'x', retry_after = now() + interval '5 minutes' WHERE request_id = $1`, reqA.ID.Hex())
	runVanish(t, s, db, reqB.ID.Hex(), 500)
	if n := count(t, db, `SELECT count(*) FROM account_deletions WHERE request_id = $1 AND events_done_at IS NULL`, reqA.ID.Hex()); n != 1 {
		t.Error("the waiting request was taken")
	}
	mustExec(t, db, `UPDATE account_deletions SET retry_after = now() - interval '1 second' WHERE request_id = $1`, reqA.ID.Hex())
	runVanish(t, s, db, reqA.ID.Hex(), 500)
	if n := count(t, db, `SELECT count(*) FROM account_deletions WHERE request_id = $1 AND last_error IS NULL AND retry_after IS NULL`, reqA.ID.Hex()); n != 1 {
		t.Error("done, but the failure is still recorded")
	}
}
