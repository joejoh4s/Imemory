package policy

import (
	"net/http"
	"testing"
	"time"

	"fiatjaf.com/nostr"
)

var secret = nostr.Generate()

func signed(t *testing.T, kind nostr.Kind, created time.Time, content string, tags nostr.Tags) nostr.Event {
	t.Helper()
	e := nostr.Event{Kind: kind, CreatedAt: nostr.Timestamp(created.Unix()), Content: content, Tags: tags}
	if err := e.Sign(secret); err != nil {
		t.Fatal(err)
	}
	return e
}

func TestCheck(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	ok := func(name string, e nostr.Event) {
		t.Helper()
		if reject, msg := Check(e, now); reject {
			t.Errorf("%s: rejected (%s)", name, msg)
		}
	}
	bad := func(name string, e nostr.Event) {
		t.Helper()
		if reject, _ := Check(e, now); !reject {
			t.Errorf("%s: accepted", name)
		}
	}
	for kind := range StoredKinds {
		ok("stored kind", signed(t, kind, now, "x", nil))
	}
	bad("kind 1 (text notes are deferred)", signed(t, 1, now, "x", nil))
	bad("kind 6 (no quote/kind 6 reposts)", signed(t, 6, now, "x", nil))
	bad("kind 30023", signed(t, 30023, now, "x", nil))

	// created_at: ±15 minutes
	ok("14 min early", signed(t, 20, now.Add(-14*time.Minute), "x", nil))
	ok("14 min late", signed(t, 20, now.Add(14*time.Minute), "x", nil))
	bad("16 min early", signed(t, 20, now.Add(-16*time.Minute), "x", nil))
	bad("16 min late", signed(t, 20, now.Add(16*time.Minute), "x", nil))

	// NIP-46 is forwarded, never stored
	ok("kind 24133", signed(t, NIP46Kind, now, "ciphertext", nil))

	// Size and tags
	big := make([]byte, MaxEventBytes)
	for i := range big {
		big[i] = 'a'
	}
	bad("too large", signed(t, 20, now, string(big), nil))
	many := make(nostr.Tags, MaxTags+1)
	for i := range many {
		many[i] = nostr.Tag{"t", "x"}
	}
	bad("too many tags", signed(t, 3, now, "", many))

	// Control characters the serialisers disagree on
	ok("tab, LF, CR", signed(t, 1111, now, "a\tb\nc\rd", nostr.Tags{{"t", "x\ny"}}))
	bad("form feed in content", signed(t, 1111, now, "a\fb", nil))
	bad("NUL in a tag", signed(t, 1111, now, "a", nostr.Tags{{"t", "x\x00"}}))

	// A tampered id never gets here through khatru, but Check refuses it too
	e := signed(t, 20, now, "x", nil)
	e.Content = "y"
	bad("id does not match", e)
}

func TestLimiter(t *testing.T) {
	l := NewLimiter(60, 3) // one per second, three at once
	at := time.Unix(1000, 0)
	for i := 0; i < 3; i++ {
		if !l.Allow("a", at) {
			t.Fatalf("burst %d refused", i)
		}
	}
	if l.Allow("a", at) {
		t.Fatal("fourth at once allowed")
	}
	if !l.Allow("b", at) {
		t.Fatal("another key shares the bucket")
	}
	if !l.Allow("a", at.Add(1100*time.Millisecond)) {
		t.Fatal("not refilled after a second")
	}
	if l.Allow("a", at.Add(1200*time.Millisecond)) {
		t.Fatal("refilled too fast")
	}
	// Idle keys are dropped once their bucket is full again
	l.Allow("c", at.Add(2*time.Minute))
	if l.Size() != 1 {
		t.Fatalf("idle keys kept: %d", l.Size())
	}
}

func TestClientIP(t *testing.T) {
	req := func(remote string, xff ...string) *http.Request {
		r := &http.Request{RemoteAddr: remote, Header: http.Header{}}
		for _, v := range xff {
			r.Header.Add("X-Forwarded-For", v)
		}
		return r
	}
	cases := []struct {
		name string
		r    *http.Request
		hops int
		want string
	}{
		{"socket peer without proxies", req("203.0.113.9:5555", "198.51.100.1"), 0, "203.0.113.9"},
		{"IPv6 socket peer", req("[2001:DB8::1]:5555"), 0, "2001:db8::1"},
		{"one proxy: the rightmost entry", req("10.0.0.2:1", "1.1.1.1, 198.51.100.7"), 1, "198.51.100.7"},
		{"two proxies", req("10.0.0.2:1", "6.6.6.6, 198.51.100.7, 10.0.0.9"), 2, "198.51.100.7"},
		{"several headers", req("10.0.0.2:1", "6.6.6.6", "198.51.100.7"), 1, "198.51.100.7"},
		{"fewer entries than hops", req("10.0.0.2:1", "198.51.100.7"), 2, ""},
		{"no header behind a proxy", req("10.0.0.2:1"), 1, ""},
		{"IPv4 with a port", req("10.0.0.2:1", "198.51.100.7:4444"), 1, "198.51.100.7"},
		{"IPv4-mapped IPv6", req("[::ffff:198.51.100.7]:1"), 0, "198.51.100.7"},
		{"garbage", req("10.0.0.2:1", "not-an-ip"), 1, ""},
	}
	for _, c := range cases {
		if got := ClientIP(c.r, c.hops); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
	for _, v := range []string{"-1", "11", "x"} {
		if _, err := TrustedProxyHops(v); err == nil {
			t.Errorf("TRUSTED_PROXY_HOPS=%s accepted", v)
		}
	}
	if n, err := TrustedProxyHops(""); n != 0 || err != nil {
		t.Errorf("empty: %d %v", n, err)
	}
}
