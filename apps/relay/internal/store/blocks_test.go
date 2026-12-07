package store

import (
	"fmt"
	"testing"

	"imemory/relay/internal/canonical"
)

func TestBlockTargets(t *testing.T) {
	hex := func(c byte) string { return fmt.Sprintf("%c%c%062d", c, c, 0) }
	self, p, bigP, addr, quoted, emb := hex('a'), hex('b'), hex('c'), hex('d'), hex('e'), hex('f')
	e1, e2, q1, embID, own := hex('1'), hex('2'), hex('3'), hex('4'), hex('5')
	ce := canonical.Event{ID: own, PubKey: self, Kind: 16, Tags: [][]string{
		{"p", p}, {"P", bigP}, {"p", p}, // duplicates once
		{"p", self},             // the author themself: never a target
		{"p", "NOT-HEX"}, {"p"}, // malformed, too short
		{"e", e1, "wss://relay.example", p}, {"E", e2}, {"e", own}, {"e", "short"},
		{"a", "30023:" + addr + ":some:d:tag"}, {"A", "bad"},
		{"q", q1}, {"q", "30023:" + quoted + ":d"},
		{"t", p}, // other tags are not interactions
	}, Content: `{"id":"` + embID + `","pubkey":"` + emb + `","kind":20}`}
	pubkeys, ids := BlockTargets(ce)
	if got, want := fmt.Sprint(pubkeys), fmt.Sprint([]string{p, bigP, addr, quoted, emb}); got != want {
		t.Errorf("pubkeys %s, want %s", got, want)
	}
	if got, want := fmt.Sprint(ids), fmt.Sprint([]string{e1, e2, q1, embID}); got != want {
		t.Errorf("ids %s, want %s", got, want)
	}

	// Content is read only for a kind 16, and only as an embedded event
	for _, c := range []canonical.Event{
		{Kind: 1111, Content: `{"id":"` + embID + `","pubkey":"` + emb + `"}`},
		{Kind: 16, Content: "not json"},
		{Kind: 16, Content: `{"id":"short","pubkey":"short"}`},
	} {
		pubkeys, ids := BlockTargets(c)
		if len(pubkeys) != 0 || len(ids) != 0 || pubkeys == nil || ids == nil {
			t.Errorf("kind %d %q: %v %v, want two empty lists", c.Kind, c.Content, pubkeys, ids)
		}
	}
}
