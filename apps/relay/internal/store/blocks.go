package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"

	"imemory/relay/internal/canonical"
)

// ErrBlocked: the event's author is blocked by an account the event interacts with. The words
// name no one: the sender learns only that this interaction is not taken here.
var ErrBlocked = errors.New("restricted: this interaction is not accepted by this relay")

// BlockCheckedKinds are the kinds a block refuses: comments, likes and reposts of a blocker's content, and posts that tag a blocker.
var BlockCheckedKinds = map[int64]bool{1111: true, 7: true, 16: true, 20: true}

// BlockTargets are the accounts an event interacts with, as far as the event says: the pubkeys of
// its p and P tags, the authors in its a, A and q addresses (kind:pubkey:d), the accounts a post's
// or comment's content references (mentions.go), and the ids its e, E and q tags point to,
// with the event a kind 16 embeds and that event's author. Other clients may
// leave out the p tag, so the referenced ids are looked up in the event table as well (the root
// post of a comment thread is its E tag). Malformed values are ignored; the event's own author is
// left out.
func BlockTargets(ce canonical.Event) (pubkeys, ids []string) {
	seenPk, seenID := map[string]bool{}, map[string]bool{}
	addPk := func(v string) {
		if pubkeyHex.MatchString(v) && v != ce.PubKey && !seenPk[v] {
			seenPk[v] = true
			pubkeys = append(pubkeys, v)
		}
	}
	addID := func(v string) {
		if eventID.MatchString(v) && v != ce.ID && !seenID[v] {
			seenID[v] = true
			ids = append(ids, v)
		}
	}
	addAddress := func(v string) {
		// kind:pubkey:d-tag (NIP-01); the d tag may itself contain colons
		if parts := strings.SplitN(v, ":", 3); len(parts) == 3 {
			addPk(parts[1])
		}
	}
	for _, t := range ce.Tags {
		if len(t) < 2 {
			continue
		}
		switch t[0] {
		case "p", "P":
			addPk(t[1])
		case "e", "E":
			addID(t[1])
		case "a", "A":
			addAddress(t[1])
		case "q":
			// NIP-18: an event id or an address
			if strings.Contains(t[1], ":") {
				addAddress(t[1])
			} else {
				addID(t[1])
			}
		}
	}
	// A post or comment names accounts in its content too (NIP-21 references, mentions.go)
	if MentionKinds[ce.Kind] {
		for _, pk := range ContentPubkeys(ce.Content) {
			addPk(pk)
		}
	}
	// And a post the people it places on its images (NIP-68 annotate-user), also without a `p` tag
	if ce.Kind == 20 {
		for _, pk := range ImagePubkeys(ce.Tags) {
			addPk(pk)
		}
	}
	if ce.Kind == 16 && strings.TrimSpace(ce.Content) != "" {
		var embedded struct {
			ID     string `json:"id"`
			PubKey string `json:"pubkey"`
		}
		if json.Unmarshal([]byte(ce.Content), &embedded) == nil {
			addID(embedded.ID)
			addPk(embedded.PubKey)
		}
	}
	if pubkeys == nil {
		pubkeys = []string{}
	}
	if ids == nil {
		ids = []string{}
	}
	return pubkeys, ids
}

// refusedByBlock: ErrBlocked when the author of a comment, like, repost or post is blocked by an
// account the event names or whose event it points to (user_blocks, written by the app's block
// API, not by the relay). An event stored before the block is not refused when sent again: the
// client gets the usual duplicate answer for what the relay already serves.
func refusedByBlock(ctx context.Context, tx pgx.Tx, ce canonical.Event) error {
	if !BlockCheckedKinds[ce.Kind] {
		return nil
	}
	pubkeys, ids := BlockTargets(ce)
	if len(pubkeys) == 0 && len(ids) == 0 {
		return nil
	}
	var blocked bool
	err := tx.QueryRow(ctx, `
		SELECT NOT EXISTS (SELECT 1 FROM nostr_event_raw WHERE event_id = $4)
		   AND EXISTS (
		  SELECT 1 FROM user_blocks b
		   WHERE b.blocked_pubkey = $1 AND b.removed_at IS NULL
		     AND (b.blocker_pubkey = ANY($2::text[])
		          OR b.blocker_pubkey IN (SELECT r.pubkey FROM nostr_event_raw r WHERE r.event_id = ANY($3::text[]))))`,
		ce.PubKey, pubkeys, ids, ce.ID).Scan(&blocked)
	switch {
	case err != nil:
		return err
	case blocked:
		return ErrBlocked
	}
	return nil
}
