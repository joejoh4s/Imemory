package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"fiatjaf.com/nostr"
	"github.com/jackc/pgx/v5/pgxpool"
)

// block writes a user_blocks row the way the app's block API does and
// removes it when the test ends.
func block(t *testing.T, db *pgxpool.Pool, blocker, blocked user) {
	t.Helper()
	mustExec(t, db, `INSERT INTO user_blocks (blocker_pubkey, blocked_pubkey) VALUES ($1, $2)
	                 ON CONFLICT (blocker_pubkey, blocked_pubkey) DO UPDATE SET removed_at = NULL, xact_id = pg_current_xact_id()`,
		blocker.pk, blocked.pk)
	t.Cleanup(func() {
		mustExec(t, db, `DELETE FROM user_blocks WHERE blocker_pubkey = $1 AND blocked_pubkey = $2`, blocker.pk, blocked.pk)
	})
}

// TestBlocks: the relay refuses the blocked account's comments, likes and reposts of
// the blocker's content and its posts tagging the blocker, also when the event leaves out the p tag
// and in the blocker's whole thread; nothing is written for a refused event. Others, the blocker
// and an unblocked account are not affected.
func TestBlocks(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	blocker := newUser(t, db)
	blocked := newUser(t, db)
	other := newUser(t, db)
	block(t, db, blocker, blocked)

	post := blocker.event(t, 20, "a lake at dawn", nil, now.Add(-10*time.Minute))
	otherPost := other.event(t, 20, "a field", nil, now.Add(-10*time.Minute))
	for _, e := range []nostr.Event{post, otherPost} {
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatal(err)
		}
	}
	pid := post.ID.Hex()
	// Stored before the block (the block is added below for it): sent again, it is a duplicate
	early := blocked.event(t, 7, "+", nostr.Tags{{"e", otherPost.ID.Hex()}, {"p", other.pk}}, now.Add(-10*time.Minute))
	// Someone else's comment in the blocker's thread
	otherComment := other.event(t, 1111, "lovely", nostr.Tags{{"E", pid}, {"K", "20"}, {"P", blocker.pk}, {"e", pid}, {"k", "20"}, {"p", blocker.pk}}, now.Add(-9*time.Minute))
	// The blocker's comment under someone else's post
	blockerComment := blocker.event(t, 1111, "nice", nostr.Tags{{"E", otherPost.ID.Hex()}, {"K", "20"}, {"P", other.pk}, {"e", otherPost.ID.Hex()}, {"k", "20"}, {"p", other.pk}}, now.Add(-9*time.Minute))
	for _, e := range []nostr.Event{otherComment, blockerComment} {
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatal(err)
		}
	}

	refused := map[string]nostr.Event{
		"a comment on the post":                      blocked.event(t, 1111, "hi", nostr.Tags{{"E", pid}, {"K", "20"}, {"P", blocker.pk}, {"e", pid}, {"k", "20"}, {"p", blocker.pk}}, now),
		"a comment without p tags":                   blocked.event(t, 1111, "hi", nostr.Tags{{"E", pid}, {"K", "20"}, {"e", pid}, {"k", "20"}}, now),
		"a reply to someone else in the thread":      blocked.event(t, 1111, "hi", nostr.Tags{{"E", pid}, {"K", "20"}, {"e", otherComment.ID.Hex()}, {"k", "1111"}, {"p", other.pk}}, now),
		"a reply to the blocker's comment elsewhere": blocked.event(t, 1111, "hi", nostr.Tags{{"E", otherPost.ID.Hex()}, {"K", "20"}, {"P", other.pk}, {"e", blockerComment.ID.Hex()}, {"k", "1111"}}, now),
		"a like":                            blocked.event(t, 7, "+", nostr.Tags{{"e", pid}, {"p", blocker.pk}, {"k", "20"}}, now),
		"a like without p":                  blocked.event(t, 7, "+", nostr.Tags{{"e", pid}}, now),
		"a like of the blocker's comment":   blocked.event(t, 7, "+", nostr.Tags{{"e", blockerComment.ID.Hex()}}, now),
		"a repost":                          blocked.event(t, 16, "", nostr.Tags{{"e", pid, "ws://localhost:7777"}, {"p", blocker.pk}, {"k", "20"}}, now),
		"a repost embedding the post only":  blocked.event(t, 16, `{"id":"`+pid+`","pubkey":"`+blocker.pk+`","kind":20}`, nil, now),
		"a post tagging the blocker":        blocked.event(t, 20, "with a friend", nostr.Tags{{"p", blocker.pk}}, now),
		"a post quoting the blocker's post": blocked.event(t, 20, "look", nostr.Tags{{"q", pid}}, now),
	}
	// A like of the blocker's post, stored before a block that comes now
	earlyLike := blocked.event(t, 7, "+", nostr.Tags{{"e", pid}, {"p", blocker.pk}}, now.Add(-8*time.Minute))
	mustExec(t, db, `DELETE FROM user_blocks WHERE blocker_pubkey = $1`, blocker.pk)
	for _, e := range []nostr.Event{early, earlyLike} {
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatal(err)
		}
	}
	block(t, db, blocker, blocked)
	if _, err := s.Save(ctx, earlyLike); !errors.Is(err, ErrDuplicate) {
		t.Errorf("an event stored before the block, sent again: %v, want ErrDuplicate", err)
	}

	for name, e := range refused {
		if _, err := s.Save(ctx, e); !errors.Is(err, ErrBlocked) {
			t.Errorf("%s: %v, want ErrBlocked", name, err)
		}
		if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, e.ID.Hex()); n != 0 {
			t.Errorf("%s: stored", name)
		}
	}
	if n := count(t, db, `SELECT count(*) FROM relay_outbox WHERE pubkey = $1 AND event_id NOT IN ($2, $3)`, blocked.pk, early.ID.Hex(), earlyLike.ID.Hex()); n != 0 {
		t.Errorf("%d outbox rows for refused events", n)
	}
	// The refusal names no one
	if msg := ErrBlocked.Error(); msg[:len("restricted: ")] != "restricted: " {
		t.Errorf("message %q", msg)
	}

	accepted := map[string]nostr.Event{
		// The blocked account's own content and its interactions with others are not affected
		"its own post":                     blocked.event(t, 20, "a tree", nil, now),
		"a comment on someone else's post": blocked.event(t, 1111, "hi", nostr.Tags{{"E", otherPost.ID.Hex()}, {"K", "20"}, {"P", other.pk}, {"e", otherPost.ID.Hex()}, {"k", "20"}, {"p", other.pk}}, now),
		"a like of someone else's post":    blocked.event(t, 7, "+", nostr.Tags{{"e", otherPost.ID.Hex()}, {"p", other.pk}}, now),
		// A block works one way: the blocker still interacts with the blocked account
		"the blocker's like of the blocked account": blocker.event(t, 7, "+", nostr.Tags{{"p", blocked.pk}, {"e", otherPost.ID.Hex()}}, now.Add(time.Second)),
		// Someone else tagging both
		"another account tagging the blocker": other.event(t, 20, "us", nostr.Tags{{"p", blocker.pk}, {"p", blocked.pk}}, now),
	}
	for name, e := range accepted {
		if _, err := s.Save(ctx, e); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}

	// Unblocked (removed_at set): accepted again
	mustExec(t, db, `UPDATE user_blocks SET removed_at = now(), xact_id = pg_current_xact_id() WHERE blocker_pubkey = $1 AND blocked_pubkey = $2`, blocker.pk, blocked.pk)
	again := blocked.event(t, 7, "+", nostr.Tags{{"e", pid}, {"p", blocker.pk}}, now.Add(3*time.Second))
	if _, err := s.Save(ctx, again); err != nil {
		t.Errorf("after the unblock: %v", err)
	}
}
