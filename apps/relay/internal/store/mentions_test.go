package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"imemory/relay/internal/canonical"
)

// The web app's rules wrote these vectors; the relay reads the same keys.
func TestContentPubkeysVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "test-vectors", "mentions", "vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		References []struct {
			Name    string   `json:"name"`
			Content string   `json:"content"`
			Pubkeys []string `json:"pubkeys"`
		} `json:"references"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.References) < 20 {
		t.Fatalf("only %d vectors", len(v.References))
	}
	for _, c := range v.References {
		if got, want := fmt.Sprint(ContentPubkeys(c.Content)), fmt.Sprint(c.Pubkeys); got != want {
			t.Errorf("%s: %s, want %s", c.Name, got, want)
		}
	}
}

func TestBlockTargetsReadMentions(t *testing.T) {
	hexOf := func(c byte) string { return fmt.Sprintf("%c%c%062d", c, c, 0) }
	self := hexOf('a')
	// npub of 64 × "b" (the vectors' second key)
	const npubB = "npub1hwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwasxw04hu"
	keyB := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	for _, kind := range []int64{20, 1111} {
		pubkeys, _ := BlockTargets(canonical.Event{PubKey: self, Kind: kind, Content: "thanks nostr:" + npubB})
		if fmt.Sprint(pubkeys) != fmt.Sprint([]string{keyB}) {
			t.Errorf("kind %d: %v, want the referenced key", kind, pubkeys)
		}
	}
	// NIP-68: a post's places on its images name the account, also without a `p` tag and with
	// coordinates the app would not draw; other kinds' imeta are not read
	keyC := hexOf('c')
	imeta := [][]string{{"imeta", "url https://example.com/a.webp", "annotate-user " + keyB + ":10:20", "annotate-user " + keyC + ":x", "annotate-user " + keyB + ":1:1", "annotate-user nothex:1:1", "alt annotate-user " + self}}
	if pubkeys, _ := BlockTargets(canonical.Event{PubKey: self, Kind: 20, Tags: imeta}); fmt.Sprint(pubkeys) != fmt.Sprint([]string{keyB, keyC}) {
		t.Errorf("annotate-user: %v, want the placed keys once each", pubkeys)
	}
	if pubkeys, _ := BlockTargets(canonical.Event{PubKey: self, Kind: 1111, Tags: imeta}); len(pubkeys) != 0 {
		t.Errorf("kind 1111 imeta: %v, want none", pubkeys)
	}
	if pubkeys, _ := BlockTargets(canonical.Event{PubKey: keyB, Kind: 20, Tags: imeta}); fmt.Sprint(pubkeys) != fmt.Sprint([]string{keyC}) {
		t.Errorf("author placed on own image: %v, want only the other key", pubkeys)
	}
	// Other kinds' content is not read for references; the author is never a target
	for _, c := range []canonical.Event{
		{PubKey: self, Kind: 7, Content: "nostr:" + npubB},
		{PubKey: keyB, Kind: 20, Content: "me nostr:" + npubB},
	} {
		if pubkeys, _ := BlockTargets(c); len(pubkeys) != 0 {
			t.Errorf("kind %d: %v, want none", c.Kind, pubkeys)
		}
	}
}
