package main

// End-to-end tests over a real websocket (khatru wired as in main). They need the database:
// RELAY_TEST_DATABASE_URL, as in internal/store.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"fiatjaf.com/nostr"
	"github.com/jackc/pgx/v5/pgxpool"

	"imemory/relay/internal/policy"
	"imemory/relay/internal/store"
)

type harness struct {
	db    *pgxpool.Pool
	relay *relay
	url   string // ws://
}

func setup(t *testing.T) *harness {
	t.Helper()
	url := os.Getenv("RELAY_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("RELAY_TEST_DATABASE_URL is not set")
	}
	db, err := pool(context.Background(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if err := checkSchema(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	h := &harness{db: db}
	r := newRelay(&store.Store{DB: db}, policy.DefaultLimits(), config{termsURL: "https://relay.example.test/terms"})
	pub := httptest.NewServer(r.khatru)
	t.Cleanup(func() { r.khatru.DisconnectAll(); pub.Close() })
	h.relay, h.url = r, "ws"+strings.TrimPrefix(pub.URL, "http")
	return h
}

func exec(t *testing.T, db *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := db.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func scalar[T any](t *testing.T, db *pgxpool.Pool, sql string, args ...any) T {
	t.Helper()
	var v T
	if err := db.QueryRow(context.Background(), sql, args...).Scan(&v); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
	return v
}

type key struct {
	sk nostr.SecretKey
	pk nostr.PubKey
}

func (h *harness) user(t *testing.T) key {
	sk := nostr.Generate()
	k := key{sk: sk, pk: nostr.GetPublicKey(sk)}
	hexpk := k.pk.Hex()
	t.Cleanup(func() {
		for _, q := range []string{
			`DELETE FROM nostr_event_raw WHERE pubkey = $1`, `DELETE FROM relay_outbox WHERE pubkey = $1`,
		} {
			exec(t, h.db, q, hexpk)
		}
	})
	return k
}

func (k key) sign(t *testing.T, kind nostr.Kind, content string, tags nostr.Tags, at time.Time) nostr.Event {
	t.Helper()
	e := nostr.Event{Kind: kind, Content: content, Tags: tags, CreatedAt: nostr.Timestamp(at.Unix())}
	if err := e.Sign(k.sk); err != nil {
		t.Fatal(err)
	}
	return e
}

func (h *harness) connect(t *testing.T) *nostr.Relay {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, err := nostr.RelayConnect(ctx, h.url, nostr.RelayOptions{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

func publish(c *nostr.Relay, e nostr.Event) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return c.Publish(ctx, e)
}

func next(t *testing.T, sub *nostr.Subscription, wait time.Duration) (nostr.Event, bool) {
	t.Helper()
	select {
	case e := <-sub.Events:
		return e, true
	case <-time.After(wait):
		return nostr.Event{}, false
	}
}

func TestPublishBroadcastQuery(t *testing.T) {
	h := setup(t)
	member := h.user(t)
	writer, reader := h.connect(t), h.connect(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	live, err := reader.Subscribe(ctx, nostr.Filter{Kinds: []nostr.Kind{20}, Authors: []nostr.PubKey{member.pk}}, nostr.SubscriptionOptions{})
	if err != nil {
		t.Fatal(err)
	}
	<-live.EndOfStoredEvents

	post := member.sign(t, 20, "hello <&> \u2028 😀", nostr.Tags{{"imeta", "url https://x", "x " + strings.Repeat("a", 64), "m image/webp"}}, time.Now())
	if err := publish(writer, post); err != nil {
		t.Fatalf("publish: %v", err)
	}
	if got, ok := next(t, live, 3*time.Second); !ok || got.ID != post.ID {
		t.Fatal("the subscriber did not receive the post")
	}
	// A duplicate is accepted (OK true) and not broadcast again
	if err := publish(writer, post); err != nil {
		t.Errorf("duplicate: %v", err)
	}
	if _, ok := next(t, live, 300*time.Millisecond); ok {
		t.Error("a duplicate was broadcast")
	}
	got, err := querySync(reader, nostr.Filter{IDs: []nostr.ID{post.ID}})
	if err != nil || len(got) != 1 || got[0].Content != post.Content {
		t.Errorf("query: %v %v", got, err)
	}
}

func TestRejections(t *testing.T) {
	h := setup(t)
	u := h.user(t)
	c := h.connect(t)
	for name, e := range map[string]nostr.Event{
		"created_at 16 minutes ago":   u.sign(t, 20, "x", nil, time.Now().Add(-16*time.Minute)),
		"created_at 16 minutes ahead": u.sign(t, 20, "x", nil, time.Now().Add(16*time.Minute)),
		"kind 1":                      u.sign(t, 1, "x", nil, time.Now()),
		"a form feed":                 u.sign(t, 1111, "a\fb", nil, time.Now()),
	} {
		if err := publish(c, e); err == nil {
			t.Errorf("%s: accepted", name)
		}
		if n := scalar[int](t, h.db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, e.ID.Hex()); n != 0 {
			t.Errorf("%s: stored", name)
		}
	}
	// Search is not supported
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	sub, err := c.Subscribe(ctx, nostr.Filter{Search: "cats"}, nostr.SubscriptionOptions{})
	if err == nil {
		select {
		case reason := <-sub.ClosedReason:
			if !strings.Contains(reason, "unsupported") {
				t.Errorf("closed with %q", reason)
			}
		case <-ctx.Done():
			t.Error("a search REQ was not closed")
		}
	}
}

// Blocks over the websocket: the blocked account's comment gets OK false with the restricted: prefix,
// names no one, and reaches no subscriber.
func TestBlockedOverWebsocket(t *testing.T) {
	h := setup(t)
	blocker := h.user(t)
	blocked := h.user(t)
	exec(t, h.db, `INSERT INTO user_blocks (blocker_pubkey, blocked_pubkey) VALUES ($1, $2)`, blocker.pk.Hex(), blocked.pk.Hex())
	t.Cleanup(func() {
		exec(t, h.db, `DELETE FROM user_blocks WHERE blocker_pubkey = $1`, blocker.pk.Hex())
	})
	c := h.connect(t)
	post := blocker.sign(t, 20, "a hill", nil, time.Now())
	if err := publish(c, post); err != nil {
		t.Fatal(err)
	}
	watcher := h.connect(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sub, err := watcher.Subscribe(ctx, nostr.Filter{Kinds: []nostr.Kind{1111}, Authors: []nostr.PubKey{blocked.pk}}, nostr.SubscriptionOptions{})
	if err != nil {
		t.Fatal(err)
	}
	comment := blocked.sign(t, 1111, "hello", nostr.Tags{{"E", post.ID.Hex()}, {"K", "20"}, {"e", post.ID.Hex()}, {"k", "20"}}, time.Now())
	err = publish(c, comment)
	if err == nil || !strings.Contains(err.Error(), "restricted: ") || strings.Contains(err.Error(), blocker.pk.Hex()) {
		t.Errorf("publish: %v, want a restricted: refusal naming no one", err)
	}
	if e, ok := next(t, sub, 500*time.Millisecond); ok {
		t.Errorf("a subscriber got the refused comment %s", e.ID.Hex())
	}
	if n := scalar[int](t, h.db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, comment.ID.Hex()); n != 0 {
		t.Error("stored")
	}
}

// Over the websocket: the failed kind:5 gets no OK; resent, it is written whole.
func TestDeletionOverWebsocket(t *testing.T) {
	h := setup(t)
	member := h.user(t)
	c := h.connect(t)
	var tags nostr.Tags
	var ids []nostr.ID
	var events []nostr.Event
	for i := 0; i < 3; i++ {
		e := member.sign(t, 20, fmt.Sprint("post ", i), nil, time.Now())
		if err := publish(c, e); err != nil {
			t.Fatal(err)
		}
		tags, ids, events = append(tags, nostr.Tag{"e", e.ID.Hex()}), append(ids, e.ID), append(events, e)
	}
	k5 := member.sign(t, 5, "", tags, time.Now())
	fn := "relay_test_fail_ws_" + member.pk.Hex()[:10]
	exec(t, h.db, fmt.Sprintf(`CREATE FUNCTION %s() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$ LANGUAGE plpgsql`, fn))
	exec(t, h.db, fmt.Sprintf(`CREATE TRIGGER %s BEFORE INSERT ON relay_outbox FOR EACH ROW WHEN (NEW.event_id = '%s') EXECUTE FUNCTION %s()`, fn, k5.ID.Hex(), fn))
	if err := publish(c, k5); err == nil {
		t.Fatal("OK true for a failed write")
	}
	if n := scalar[int](t, h.db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, k5.ID.Hex()); n != 0 {
		t.Error("the kind:5 is stored after a failure")
	}
	exec(t, h.db, fmt.Sprintf(`DROP TRIGGER %s ON relay_outbox`, fn))
	exec(t, h.db, fmt.Sprintf(`DROP FUNCTION %s()`, fn))
	if err := publish(c, k5); err != nil {
		t.Fatalf("resend: %v", err)
	}
	if got, err := querySync(c, nostr.Filter{IDs: ids}); err != nil || len(got) != 0 {
		t.Errorf("deleted events still returned: %d %v", len(got), err)
	}
	// Published again, a deleted event is refused (NIP-09)
	if err := publish(c, events[0]); err == nil || !strings.Contains(err.Error(), "deleted") {
		t.Errorf("a deleted event published again: %v", err)
	}
	if n := scalar[int](t, h.db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = ANY($1) AND deleted_at IS NOT NULL`, idsHex(ids)); n != 3 {
		t.Errorf("%d targets marked deleted", n)
	}
}

func idsHex(ids []nostr.ID) []string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = id.Hex()
	}
	return out
}

// NIP-46 messages are forwarded to subscribers and never stored.
func TestNIP46Forwarding(t *testing.T) {
	h := setup(t)
	signer, app := h.user(t), h.user(t)
	a, b := h.connect(t), h.connect(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sub, err := b.Subscribe(ctx, nostr.Filter{Kinds: []nostr.Kind{24133}, Tags: nostr.TagMap{"p": {app.pk.Hex()}}}, nostr.SubscriptionOptions{})
	if err != nil {
		t.Fatal(err)
	}
	<-sub.EndOfStoredEvents
	msg := signer.sign(t, 24133, "nip44-ciphertext", nostr.Tags{{"p", app.pk.Hex()}}, time.Now())
	if err := publish(a, msg); err != nil {
		t.Fatalf("publish: %v", err)
	}
	if got, ok := next(t, sub, 3*time.Second); !ok || got.ID != msg.ID {
		t.Fatal("not forwarded")
	}
	if n := scalar[int](t, h.db, `SELECT count(*) FROM nostr_event_raw WHERE event_id = $1`, msg.ID.Hex()); n != 0 {
		t.Error("a kind 24133 was stored")
	}
	if n := scalar[int](t, h.db, `SELECT count(*) FROM relay_outbox WHERE event_id = $1`, msg.ID.Hex()); n != 0 {
		t.Error("a kind 24133 reached the outbox")
	}
}

func TestNIP11(t *testing.T) {
	h := setup(t)
	req, _ := http.NewRequest(http.MethodGet, "http"+strings.TrimPrefix(h.url, "ws"), nil)
	req.Header.Set("Accept", "application/nostr+json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var doc map[string]any
	if err := json.NewDecoder(res.Body).Decode(&doc); err != nil {
		t.Fatal(err)
	}
	if doc["terms_of_service"] != "https://relay.example.test/terms" {
		t.Errorf("terms_of_service %v", doc["terms_of_service"])
	}
	lim, _ := doc["limitation"].(map[string]any)
	if lim["max_limit"] != float64(policy.MaxQueryLimit) || lim["created_at_lower_limit"] != float64(900) {
		t.Errorf("limitation %v", lim)
	}
	health, err := http.Get("http" + strings.TrimPrefix(h.url, "ws") + "/healthz")
	if err != nil || health.StatusCode != http.StatusOK {
		t.Errorf("healthz: %v", err)
	}
}

// querySync collects one REQ's stored events (until EOSE).
func querySync(c *nostr.Relay, f nostr.Filter) ([]nostr.Event, error) {
	var out []nostr.Event
	for e := range c.QueryEvents(f) {
		out = append(out, e)
	}
	return out, nil
}
