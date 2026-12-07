package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"fiatjaf.com/nostr"
)

// TestPersonalLists: mute and bookmark lists keep only their latest version and leave no outbox
// row.
func TestPersonalLists(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	member := newUser(t, db)
	author := nostr.GetPublicKey(member.sk)

	for _, kind := range []nostr.Kind{10000, 10003} {
		v1 := member.event(t, kind, "", nostr.Tags{{"p", member.pk}}, now.Add(-2*time.Minute))
		v2 := member.event(t, kind, "ciphertext", nil, now.Add(-time.Minute))
		older := member.event(t, kind, "", nil, now.Add(-3*time.Minute))
		for _, e := range []nostr.Event{v1, v2} {
			if w, err := s.Save(ctx, e); err != nil || w.Op != "replace" {
				t.Fatalf("kind %d: save: %+v %v", kind, w, err)
			}
		}
		// An older version arriving later is refused (not "duplicate": the client must know)
		if _, err := s.Save(ctx, older); !errors.Is(err, ErrOlderList) {
			t.Errorf("kind %d: older version: %v, want ErrOlderList", kind, err)
		}
		// The same version again
		if _, err := s.Save(ctx, v2); !errors.Is(err, ErrDuplicate) {
			t.Errorf("kind %d: same version again: %v", kind, err)
		}
		if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE pubkey = $1 AND kind = $2`, member.pk, int(kind)); n != 1 {
			t.Errorf("kind %d: %d rows, want only the latest", kind, n)
		}
		// The first version's tags went with it
		if n := count(t, db, `SELECT count(*) FROM nostr_event_tags WHERE event_id = $1`, v1.ID.Hex()); n != 0 {
			t.Errorf("kind %d: %d tags of the deleted version left", kind, n)
		}
		got, err := s.QueryEvents(ctx, nostr.Filter{Authors: []nostr.PubKey{author}, Kinds: []nostr.Kind{kind}}, 500)
		if err != nil || len(got) != 1 || got[0].ID != v2.ID {
			t.Errorf("kind %d: query %v %v", kind, got, err)
		}

		// Same created_at: the lower id wins (NIP-01), the other is not kept
		a := member.event(t, kind, "a", nil, now)
		b := member.event(t, kind, "b", nil, now)
		low, high := a, b
		if b.ID.Hex() < a.ID.Hex() {
			low, high = b, a
		}
		if _, err := s.Save(ctx, high); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Save(ctx, low); err != nil {
			t.Fatalf("kind %d: the lower id at the same time: %v", kind, err)
		}
		if _, err := s.Save(ctx, high); !errors.Is(err, ErrDuplicate) && !errors.Is(err, ErrOlderList) {
			t.Errorf("kind %d: the higher id at the same time after the lower one: %v", kind, err)
		}
		got, _ = s.QueryEvents(ctx, nostr.Filter{Authors: []nostr.PubKey{author}, Kinds: []nostr.Kind{kind}}, 500)
		if len(got) != 1 || got[0].ID != low.ID {
			t.Errorf("kind %d: tie: %v", kind, got)
		}
	}
	// A kind:5 of a list deletes it outright, with no outbox row for the list
	list := member.event(t, 10003, "", nil, now.Add(time.Minute))
	if _, err := s.Save(ctx, list); err != nil {
		t.Fatal(err)
	}
	del := member.event(t, 5, "", nostr.Tags{{"e", list.ID.Hex()}, {"k", "10003"}}, now.Add(time.Minute))
	if w, err := s.Save(ctx, del); err != nil || len(w.Deleted) != 0 {
		t.Fatalf("delete the list: %+v %v", w, err)
	}
	if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, list.ID.Hex()); n != 0 {
		t.Errorf("the deleted list is still stored")
	}
	if _, err := s.Save(ctx, list); !errors.Is(err, ErrDeleted) {
		t.Errorf("the deleted list again: %v, want ErrDeleted", err)
	}
	// Only the kind:5's own outbox row, with no target
	if n := count(t, db, `SELECT count(*) FROM relay_outbox WHERE pubkey = $1 AND (kind <> 5 OR cardinality(target_ids) > 0)`, member.pk); n != 0 {
		t.Errorf("%d outbox rows for lists, want none", n)
	}
}
