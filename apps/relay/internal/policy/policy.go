// Package policy holds the relay's intake rules: the kind allowlist, the size limits, the
// created_at window, control characters and the rate limits. The numbers are provisional.
package policy

import (
	"fmt"
	"net/url"
	"strings"
	"time"

	"fiatjaf.com/nostr"

	"imemory/relay/internal/canonical"
)

// Kinds the relay stores: what an image-first social app needs (profiles, follows, image posts,
// comments, likes, reposts, relay and media server lists), the kind:5 deletions that refer to them
// and the user's personal lists.
var StoredKinds = map[nostr.Kind]bool{
	0:     true, // profile
	3:     true, // following
	5:     true, // deletion request (NIP-09)
	7:     true, // like (NIP-25)
	16:    true, // repost (NIP-18 generic repost)
	20:    true, // image post (NIP-68)
	1111:  true, // comment (NIP-22)
	10002: true, // relay list (NIP-65)
	10063: true, // Blossom server list
	10000: true, // mute list (NIP-51)
	10003: true, // bookmarks (NIP-51)
	62:    true, // request to vanish (NIP-62): kept for good, VanishNamesRelay decides
}

// NIP46Kind is forwarded to subscribers and never stored (remote signing, NIP-46).
const NIP46Kind nostr.Kind = 24133

// ReplaceableKinds keep only their latest version visible.
var ReplaceableKinds = map[nostr.Kind]bool{0: true, 3: true, 10002: true, 10063: true}

// PersonalListKinds are replaceable too, but only the latest version is kept: an older one is
// deleted when a newer one arrives. They are the user's own (mostly encrypted, NIP-51) lists, so
// they get no outbox row.
var PersonalListKinds = map[nostr.Kind]bool{10000: true, 10003: true}

const (
	// MaxCreatedAtSkew is the created_at tolerance for client writes.
	MaxCreatedAtSkew = 15 * time.Minute
	// MaxEventBytes is the largest canonical event JSON stored (a follow list of a few thousand
	// accounts fits).
	MaxEventBytes = 128 * 1024
	// MaxTags per event.
	MaxTags = 5000
	// MaxMessageBytes is the largest websocket message read.
	MaxMessageBytes = 256 * 1024
	// MaxQueryLimit caps every REQ filter; it is also the default when a filter has no limit.
	MaxQueryLimit = 500
)

// Check is the intake check of one event.
func Check(evt nostr.Event, now time.Time) (reject bool, msg string) {
	if evt.Kind == NIP46Kind {
		if len(evt.Content) > MaxEventBytes {
			return true, "invalid: event is too large"
		}
		return false, ""
	}
	if !StoredKinds[evt.Kind] {
		return true, fmt.Sprintf("blocked: kind %d is not accepted by this relay", evt.Kind)
	}
	if len(evt.Tags) > MaxTags {
		return true, "invalid: too many tags"
	}
	ce := canonical.FromNostr(evt)
	if canonical.HasDisallowedControl(ce) {
		return true, "invalid: control characters other than tab, line feed and carriage return are not accepted"
	}
	raw, err := canonical.JSON(ce)
	if err != nil {
		return true, "invalid: event has no canonical form"
	}
	if len(raw) > MaxEventBytes {
		return true, "invalid: event is too large"
	}
	// khatru checked the id with its own serialisation; ours must give the same id, or the web
	// app's TypeScript code (which computes ids the same way) would reject the stored event
	if id, err := canonical.ComputeID(ce); err != nil || id != ce.ID {
		return true, "invalid: id is computed incorrectly"
	}
	created := time.Unix(int64(evt.CreatedAt), 0)
	if created.Before(now.Add(-MaxCreatedAtSkew)) || created.After(now.Add(MaxCreatedAtSkew)) {
		return true, "invalid: created_at is more than 15 minutes from the relay's time"
	}
	return false, ""
}

// VanishKind is NIP-62's request to vanish.
const VanishKind nostr.Kind = 62

// AllRelays is the `relay` tag value of a request to every relay (NIP-62: upper case).
const AllRelays = "ALL_RELAYS"

// NormalizeRelayURL is the form two relay URLs are compared in: ws or wss only, the host in lower
// case without the scheme's default port, no trailing slash, no query or fragment. ws and wss name
// the same relay (behind TLS the relay is wss, in development ws). "" when it is no relay URL.
func NormalizeRelayURL(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return ""
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "ws" && scheme != "wss" {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if port := u.Port(); port != "" && !(scheme == "ws" && port == "80") && !(scheme == "wss" && port == "443") {
		host += ":" + port
	}
	return host + strings.TrimRight(u.EscapedPath(), "/")
}

// VanishNamesRelay: a request to vanish names this relay: a `relay` tag with ALL_RELAYS (exactly,
// upper case) or one of `own` (the relay's public URLs) once both are normalized. A request with no
// `relay` tag names nothing (NIP-62: at least one is required).
func VanishNamesRelay(tags [][]string, own []string) bool {
	mine := map[string]bool{}
	for _, o := range own {
		if n := NormalizeRelayURL(o); n != "" {
			mine[n] = true
		}
	}
	for _, t := range tags {
		if len(t) < 2 || t[0] != "relay" {
			continue
		}
		if t[1] == AllRelays {
			return true
		}
		if n := NormalizeRelayURL(t[1]); n != "" && mine[n] {
			return true
		}
	}
	return false
}
