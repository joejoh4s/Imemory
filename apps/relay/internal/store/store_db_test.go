package store

// Database tests: run with RELAY_TEST_DATABASE_URL, a PostgreSQL database with schema.sql applied
// (e.g. postgresql://relay:relay@localhost:5432/relay_test). Every test uses fresh random keys and
// removes its rows.

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sort"
	"testing"
	"time"

	"fiatjaf.com/nostr"
	"github.com/jackc/pgx/v5/pgxpool"

	"imemory/relay/internal/canonical"
)

func testDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("RELAY_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("RELAY_TEST_DATABASE_URL is not set")
	}
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	db, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	return db
}

type user struct {
	sk nostr.SecretKey
	pk string
}

// newUser makes a key whose rows are removed after the test.
func newUser(t *testing.T, db *pgxpool.Pool) user {
	t.Helper()
	sk := nostr.Generate()
	u := user{sk: sk, pk: nostr.GetPublicKey(sk).Hex()}
	ctx := context.Background()
	t.Cleanup(func() {
		for _, q := range []string{
			`DELETE FROM nostr_event_raw WHERE pubkey = $1`,
			`DELETE FROM relay_outbox WHERE pubkey = $1`,
		} {
			if _, err := db.Exec(ctx, q, u.pk); err != nil {
				t.Errorf("cleanup %s: %v", q, err)
			}
		}
	})
	return u
}

func mustExec(t *testing.T, db *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := db.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func count(t *testing.T, db *pgxpool.Pool, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := db.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return n
}

func (u user) event(t *testing.T, kind nostr.Kind, content string, tags nostr.Tags, at time.Time) nostr.Event {
	t.Helper()
	e := nostr.Event{Kind: kind, Content: content, Tags: tags, CreatedAt: nostr.Timestamp(at.Unix())}
	if err := e.Sign(u.sk); err != nil {
		t.Fatal(err)
	}
	return e
}

var now = time.Now()

func TestSaveRegular(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	member, other := newUser(t, db), newUser(t, db)

	post := member.event(t, 20, "a post <&> \u2028 😀", nostr.Tags{{"imeta", "url https://x"}, {"t", "cats"}, {"e", member.pk}}, now)
	if w, err := s.Save(ctx, post); err != nil || w.Op != "create" {
		t.Fatalf("save: %+v %v", w, err)
	}
	// raw_json is the canonical JSON, created_at is UTC seconds
	var raw string
	var epoch int64
	if err := db.QueryRow(ctx, `SELECT raw_json, extract(epoch FROM created_at)::bigint FROM nostr_event_raw WHERE event_id = $1`, post.ID.Hex()).Scan(&raw, &epoch); err != nil {
		t.Fatal(err)
	}
	want, _ := canonical.JSON(canonical.FromNostr(post))
	if raw != string(want) || epoch != int64(post.CreatedAt) {
		t.Errorf("stored %q at %d", raw, epoch)
	}
	if n := count(t, db, `SELECT count(*) FROM nostr_event_tags WHERE event_id = $1`, post.ID.Hex()); n != 2 {
		t.Errorf("%d tags indexed, want t and e", n)
	}
	if n := count(t, db, `SELECT count(*) FROM relay_outbox WHERE event_id = $1 AND op = 'create' AND target_ids IS NULL`, post.ID.Hex()); n != 1 {
		t.Errorf("outbox rows %d", n)
	}

	// Duplicate: nothing new
	if _, err := s.Save(ctx, post); !errors.Is(err, ErrDuplicate) {
		t.Errorf("duplicate: %v", err)
	}
	if n := count(t, db, `SELECT count(*) FROM relay_outbox WHERE event_id = $1`, post.ID.Hex()); n != 1 {
		t.Errorf("duplicate wrote an outbox row")
	}

	// A comment on it from another key
	comment := other.event(t, 1111, "hi", nostr.Tags{{"E", post.ID.Hex()}}, now)
	if w, err := s.Save(ctx, comment); err != nil || w.Op != "create" {
		t.Fatalf("comment: %+v %v", w, err)
	}
}

func TestDeletion(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	member, other := newUser(t, db), newUser(t, db)

	post := member.event(t, 20, "post", nil, now)
	comment := member.event(t, 1111, "comment", nil, now)
	like := member.event(t, 7, "+", nil, now)
	foreign := other.event(t, 20, "not yours", nil, now)
	for _, e := range []nostr.Event{post, comment, like, foreign} {
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatal(err)
		}
	}
	later := member.event(t, 20, "deleted before it arrived", nil, now)
	k5 := member.event(t, 5, "", nostr.Tags{{"e", post.ID.Hex()}, {"e", comment.ID.Hex()}, {"e", like.ID.Hex()}, {"e", foreign.ID.Hex()}, {"e", later.ID.Hex()}}, now)
	w, err := s.Save(ctx, k5)
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(w.Deleted)
	wantDeleted := []string{post.ID.Hex(), comment.ID.Hex(), like.ID.Hex()}
	sort.Strings(wantDeleted)
	if fmt.Sprint(w.Deleted) != fmt.Sprint(wantDeleted) {
		t.Fatalf("deleted %v, want %v", w.Deleted, wantDeleted)
	}
	for _, id := range wantDeleted {
		if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1 AND deleted_at IS NOT NULL`, id); n != 1 {
			t.Errorf("%s not marked deleted", id[:8])
		}
	}
	// Another author's event is untouched (NIP-09: only the same author)
	if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1 AND deleted_at IS NULL`, foreign.ID.Hex()); n != 1 {
		t.Error("a foreign event was deleted")
	}
	var targets []string
	if err := db.QueryRow(ctx, `SELECT target_ids FROM relay_outbox WHERE event_id = $1 AND op = 'delete'`, k5.ID.Hex()).Scan(&targets); err != nil {
		t.Fatal(err)
	}
	sort.Strings(targets)
	if fmt.Sprint(targets) != fmt.Sprint(wantDeleted) {
		t.Errorf("outbox targets %v", targets)
	}
	// A deleted event never comes back, and one deleted before it arrived is refused too
	mustExec(t, db, `DELETE FROM nostr_event_raw WHERE event_id = $1`, like.ID.Hex()) // also once its row is gone
	for _, e := range []nostr.Event{like, later} {
		if _, err := s.Save(ctx, e); !errors.Is(err, ErrDeleted) {
			t.Errorf("%s: %v, want ErrDeleted", e.ID.Hex()[:8], err)
		}
	}
	if _, err := s.Save(ctx, k5); !errors.Is(err, ErrDuplicate) {
		t.Errorf("kind:5 again: %v", err)
	}
}

// A kind:5 for three events whose transaction fails at the second target leaves
// nothing behind; sent again, everything is written at once.
func TestDeletionIsAtomic(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	member := newUser(t, db)
	var targets nostr.Tags
	var ids []string
	for i := 0; i < 3; i++ {
		e := member.event(t, 20, fmt.Sprintf("post %d", i), nil, now)
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatal(err)
		}
		targets = append(targets, nostr.Tag{"e", e.ID.Hex()})
		ids = append(ids, e.ID.Hex())
	}
	sort.Strings(ids)
	k5 := member.event(t, 5, "", targets, now)

	// Fail on the second target (in the order the rows are locked)
	fn := "relay_test_fail_" + member.pk[:12]
	mustExec(t, db, fmt.Sprintf(`CREATE FUNCTION %s() RETURNS trigger AS $$ BEGIN
		IF NEW.event_id = '%s' AND NEW.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`, fn, ids[1]))
	mustExec(t, db, fmt.Sprintf(`CREATE TRIGGER %s BEFORE UPDATE ON nostr_event_raw FOR EACH ROW EXECUTE FUNCTION %s()`, fn, fn))
	dropped := false
	drop := func() {
		if !dropped {
			mustExec(t, db, fmt.Sprintf(`DROP TRIGGER %s ON nostr_event_raw`, fn))
			mustExec(t, db, fmt.Sprintf(`DROP FUNCTION %s()`, fn))
			dropped = true
		}
	}
	t.Cleanup(drop)

	if _, err := s.Save(ctx, k5); err == nil {
		t.Fatal("the injected failure did not fail the write")
	}
	if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, k5.ID.Hex()); n != 0 {
		t.Error("the kind:5 was stored")
	}
	if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = ANY($1) AND deleted_at IS NOT NULL`, ids); n != 0 {
		t.Errorf("%d targets marked", n)
	}
	if n := count(t, db, `SELECT count(*) FROM relay_outbox WHERE event_id = $1`, k5.ID.Hex()); n != 0 {
		t.Error("outbox row written")
	}

	drop()
	if w, err := s.Save(ctx, k5); err != nil || len(w.Deleted) != 3 {
		t.Fatalf("resend: %+v %v", w, err)
	}
	if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = ANY($1) AND deleted_at IS NOT NULL`, ids); n != 3 {
		t.Errorf("%d targets marked after the resend", n)
	}
}

func TestReplaceable(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	member := newUser(t, db)

	v1 := member.event(t, 0, `{"name":"one"}`, nil, now.Add(-2*time.Minute))
	v2 := member.event(t, 0, `{"name":"two"}`, nil, now.Add(-time.Minute))
	v0 := member.event(t, 0, `{"name":"older"}`, nil, now.Add(-3*time.Minute))
	for _, e := range []nostr.Event{v1, v2, v0} {
		if w, err := s.Save(ctx, e); err != nil || w.Op != "replace" {
			t.Fatalf("save %s: %+v %v", e.Content, w, err)
		}
	}
	latest, err := s.QueryEvents(ctx, nostr.Filter{Authors: []nostr.PubKey{nostr.GetPublicKey(member.sk)}, Kinds: []nostr.Kind{0}}, 500)
	if err != nil || len(latest) != 1 || latest[0].ID != v2.ID {
		t.Fatalf("latest %v %v", latest, err)
	}
	// Old versions stay, marked superseded; the late older one was stored superseded at once
	if n := count(t, db, `SELECT count(*) FROM nostr_event_raw WHERE pubkey = $1 AND kind = 0 AND superseded_at IS NOT NULL`, member.pk); n != 2 {
		t.Errorf("%d superseded versions, want 2", n)
	}
	if n := count(t, db, `SELECT count(*) FROM relay_outbox WHERE pubkey = $1 AND kind = 0 AND op = 'replace'`, member.pk); n != 3 {
		t.Errorf("%d replace outbox rows, want 3", n)
	}
	// Same created_at: the lower id wins (NIP-01)
	a := member.event(t, 10002, "", nostr.Tags{{"r", "wss://a"}}, now)
	b := member.event(t, 10002, "", nostr.Tags{{"r", "wss://b"}}, now)
	for _, e := range []nostr.Event{a, b} {
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatal(err)
		}
	}
	winner := a
	if b.ID.Hex() < a.ID.Hex() {
		winner = b
	}
	got, _ := s.QueryEvents(ctx, nostr.Filter{Authors: []nostr.PubKey{nostr.GetPublicKey(member.sk)}, Kinds: []nostr.Kind{10002}}, 500)
	if len(got) != 1 || got[0].ID != winner.ID {
		t.Errorf("tie: got %v", got)
	}

	// A new version that fails midway leaves the old one as the latest
	fn := "relay_test_fail_" + member.pk[:12]
	v3 := member.event(t, 0, `{"name":"three"}`, nil, now)
	mustExec(t, db, fmt.Sprintf(`CREATE FUNCTION %s() RETURNS trigger AS $$ BEGIN
		IF NEW.event_id = '%s' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`, fn, v3.ID.Hex()))
	mustExec(t, db, fmt.Sprintf(`CREATE TRIGGER %s BEFORE INSERT ON relay_outbox FOR EACH ROW EXECUTE FUNCTION %s()`, fn, fn))
	t.Cleanup(func() {
		mustExec(t, db, fmt.Sprintf(`DROP TRIGGER IF EXISTS %s ON relay_outbox`, fn))
		mustExec(t, db, fmt.Sprintf(`DROP FUNCTION IF EXISTS %s()`, fn))
	})
	if _, err := s.Save(ctx, v3); err == nil {
		t.Fatal("the injected failure did not fail the write")
	}
	latest, _ = s.QueryEvents(ctx, nostr.Filter{Authors: []nostr.PubKey{nostr.GetPublicKey(member.sk)}, Kinds: []nostr.Kind{0}}, 500)
	if len(latest) != 1 || latest[0].ID != v2.ID {
		t.Errorf("after a failed replace the latest is %v", latest)
	}
}

func TestQuery(t *testing.T) {
	db := testDB(t)
	s := &Store{DB: db}
	ctx := context.Background()
	u := newUser(t, db)
	pk := nostr.GetPublicKey(u.sk)
	base := now.Add(-time.Hour).Truncate(time.Second)
	var posts []nostr.Event
	for i := 0; i < 5; i++ {
		e := u.event(t, 20, fmt.Sprint(i), nostr.Tags{{"t", fmt.Sprint("tag", i%2)}}, base.Add(time.Duration(i)*time.Minute))
		if _, err := s.Save(ctx, e); err != nil {
			t.Fatal(err)
		}
		posts = append(posts, e)
	}
	reply := u.event(t, 1111, "reply", nostr.Tags{{"E", posts[0].ID.Hex()}, {"e", posts[0].ID.Hex()}}, base)
	if _, err := s.Save(ctx, reply); err != nil {
		t.Fatal(err)
	}
	q := func(f nostr.Filter) []string {
		t.Helper()
		got, err := s.QueryEvents(ctx, f, 500)
		if err != nil {
			t.Fatal(err)
		}
		out := make([]string, len(got))
		for i, e := range got {
			out[i] = e.Content
		}
		return out
	}
	mine := []nostr.PubKey{pk}
	if got := q(nostr.Filter{Authors: mine, Kinds: []nostr.Kind{20}}); fmt.Sprint(got) != "[4 3 2 1 0]" {
		t.Errorf("newest first: %v", got)
	}
	if got := q(nostr.Filter{Authors: mine, Kinds: []nostr.Kind{20}, Limit: 2}); fmt.Sprint(got) != "[4 3]" {
		t.Errorf("limit: %v", got)
	}
	since, until := nostr.Timestamp(base.Add(time.Minute).Unix()), nostr.Timestamp(base.Add(3*time.Minute).Unix())
	if got := q(nostr.Filter{Authors: mine, Kinds: []nostr.Kind{20}, Since: since, Until: until}); fmt.Sprint(got) != "[3 2 1]" {
		t.Errorf("since/until inclusive: %v", got)
	}
	if got := q(nostr.Filter{Authors: mine, Tags: nostr.TagMap{"t": {"tag1"}}}); fmt.Sprint(got) != "[3 1]" {
		t.Errorf("#t: %v", got)
	}
	if got := q(nostr.Filter{Kinds: []nostr.Kind{1111}, Tags: nostr.TagMap{"E": {posts[0].ID.Hex()}, "e": {posts[0].ID.Hex()}}}); fmt.Sprint(got) != "[reply]" {
		t.Errorf("#E and #e: %v", got)
	}
	if got := q(nostr.Filter{IDs: []nostr.ID{posts[2].ID, reply.ID}}); fmt.Sprint(got) != "[2 reply]" {
		t.Errorf("ids: %v", got)
	}
	// Deleted events and rows without content are not returned
	k5 := u.event(t, 5, "", nostr.Tags{{"e", posts[4].ID.Hex()}}, now)
	if _, err := s.Save(ctx, k5); err != nil {
		t.Fatal(err)
	}
	mustExec(t, db, `UPDATE nostr_event_raw SET raw_json = NULL WHERE event_id = $1`, posts[3].ID.Hex())
	if got := q(nostr.Filter{Authors: mine, Kinds: []nostr.Kind{20}}); fmt.Sprint(got) != "[2 1 0]" {
		t.Errorf("after deletion: %v", got)
	}
	// The kind:5 itself is an event like any other
	if got := q(nostr.Filter{Authors: mine, Kinds: []nostr.Kind{5}}); len(got) != 1 {
		t.Errorf("kind:5 query: %v", got)
	}
}
