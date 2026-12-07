package canonical

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"fiatjaf.com/nostr"
)

// The vectors are shared with the web app's TypeScript code; the relay must produce the same
// bytes.
type vectors struct {
	PublicKey string `json:"publicKey"`
	Valid     []struct {
		Name             string          `json:"name"`
		Event            json.RawMessage `json:"event"`
		IDPreimageHex    string          `json:"idPreimageHex"`
		CanonicalJSONHex string          `json:"canonicalJsonHex"`
	} `json:"valid"`
	Invalid []struct {
		Name      string `json:"name"`
		Reason    string `json:"reason"`
		EventJSON string `json:"eventJson"`
	} `json:"invalid"`
}

func loadVectors(t *testing.T) vectors {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "test-vectors", "canonical-event", "vectors.json"))
	if err != nil {
		t.Fatalf("read vectors: %v", err)
	}
	var v vectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("parse vectors: %v", err)
	}
	if len(v.Valid) == 0 || len(v.Invalid) == 0 {
		t.Fatal("vectors are empty")
	}
	return v
}

func TestValidVectors(t *testing.T) {
	v := loadVectors(t)
	for _, vec := range v.Valid {
		t.Run(vec.Name, func(t *testing.T) {
			e, err := Parse(vec.Event)
			if err != nil {
				t.Fatalf("parse: %v", err)
			}
			pre, err := IDPreimage(e)
			if err != nil {
				t.Fatalf("preimage: %v", err)
			}
			if got := hex.EncodeToString(pre); got != vec.IDPreimageHex {
				t.Errorf("id preimage\n got %s\nwant %s", got, vec.IDPreimageHex)
			}
			js, err := JSON(e)
			if err != nil {
				t.Fatalf("canonical: %v", err)
			}
			if got := hex.EncodeToString(js); got != vec.CanonicalJSONHex {
				t.Errorf("canonical JSON\n got %s\nwant %s", got, vec.CanonicalJSONHex)
			}
			id, err := ComputeID(e)
			if err != nil || id != e.ID {
				t.Errorf("computed id %s (%v), want %s", id, err, e.ID)
			}

			// khatru decodes the same event and must agree on the id and the signature, and our
			// serialisation of its decoded event must be the same bytes. The library under khatru
			// writes \b, \f and the other controls raw, so it computes another id for those: the
			// relay refuses such events (HasDisallowedControl) instead of storing one that the
			// TypeScript verifier would reject.
			var ne nostr.Event
			if err := json.Unmarshal(vec.Event, &ne); err != nil {
				t.Fatalf("nostr decode: %v", err)
			}
			if HasDisallowedControl(e) {
				if ne.CheckID() {
					t.Errorf("khatru now agrees on an id with control characters: revisit HasDisallowedControl")
				}
				return
			}
			if !ne.CheckID() || !ne.VerifySignature() {
				t.Errorf("khatru rejects a valid vector (id ok %v, sig ok %v)", ne.CheckID(), ne.VerifySignature())
			}
			if ne.PubKey.Hex() != v.PublicKey {
				t.Errorf("pubkey %s, want %s", ne.PubKey.Hex(), v.PublicKey)
			}
			again, err := JSON(FromNostr(ne))
			if err != nil || hex.EncodeToString(again) != vec.CanonicalJSONHex {
				t.Errorf("canonical JSON of the khatru event differs (%v)", err)
			}
		})
	}
}

func TestInvalidVectors(t *testing.T) {
	v := loadVectors(t)
	for _, vec := range v.Invalid {
		t.Run(vec.Name, func(t *testing.T) {
			_, err := Parse([]byte(vec.EventJSON))
			if err == nil {
				t.Fatalf("accepted (%s)", vec.Reason)
			}
			if !errors.Is(err, ErrNoCanonicalForm) {
				t.Errorf("error does not wrap ErrNoCanonicalForm: %v", err)
			}
		})
	}
}

func TestEscapes(t *testing.T) {
	e := Event{ID: "a", PubKey: "b", CreatedAt: 1, Kind: 1, Tags: [][]string{{"t", "<&>"}}, Content: "\x00\x1f\x7f\u2028\"\\/\b\t\n\f\r😀", Sig: "c"}
	js, err := JSON(e)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"id":"a","pubkey":"b","created_at":1,"kind":1,"tags":[["t","<&>"]],"content":"\u0000\u001f` + "\x7f\u2028" + `\"\\/\b\t\n\f\r😀","sig":"c"}`
	if string(js) != want {
		t.Errorf("\n got %s\nwant %s", js, want)
	}
}

func TestDisallowedControl(t *testing.T) {
	ok := Event{Content: "line\nnext\ttab\rcr", Tags: [][]string{{"t", "a\nb"}}}
	if HasDisallowedControl(ok) {
		t.Error("tab, line feed and carriage return are allowed")
	}
	for _, s := range []string{"\b", "\f", "\x00", "\x1f", "\x0b"} {
		if !HasDisallowedControl(Event{Content: "x" + s}) || !HasDisallowedControl(Event{Tags: [][]string{{"t", s}}}) {
			t.Errorf("%q is not flagged", s)
		}
	}
	if HasDisallowedControl(Event{Content: "\x7f\u2028"}) {
		t.Error("DEL and U+2028 are not C0 controls")
	}
}

func TestRejects(t *testing.T) {
	cases := map[string]Event{
		"invalid UTF-8":     {Content: "\xff"},
		"negative number":   {CreatedAt: -1},
		"above 2^53-1":      {Kind: MaxSafeInteger + 1},
		"invalid UTF-8 tag": {Tags: [][]string{{"e", "\xc3"}}},
	}
	for name, e := range cases {
		if _, err := JSON(e); !errors.Is(err, ErrNoCanonicalForm) {
			t.Errorf("%s: got %v", name, err)
		}
	}
	for _, raw := range []string{`{"id":"a","pubkey":"b","created_at":1e3,"kind":1,"tags":[],"content":"","sig":"c"}`, `[]`, `null`} {
		if _, err := Parse([]byte(raw)); err == nil {
			t.Errorf("accepted %s", raw)
		}
	}
	// A surrogate pair is one character, not a lone surrogate
	e, err := Parse([]byte(`{"id":"a","pubkey":"b","created_at":1,"kind":1,"tags":[],"content":"😀","sig":"c"}`))
	if err != nil || e.Content != "😀" {
		t.Errorf("surrogate pair: %q %v", e.Content, err)
	}
}
