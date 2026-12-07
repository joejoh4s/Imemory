package policy

import "testing"

// The relay URL a request to vanish names, compared in one normal form
func TestNormalizeRelayURL(t *testing.T) {
	for in, want := range map[string]string{
		"wss://relay.example.test":        "relay.example.test",
		"WSS://Relay.Example.TEST/":       "relay.example.test",
		"wss://relay.example.test:443":    "relay.example.test",
		"ws://relay.example.test:80/":     "relay.example.test",
		"ws://localhost:7777":             "localhost:7777",
		"wss://relay.example.test:7777/":  "relay.example.test:7777",
		"wss://relay.example.test/nostr/": "relay.example.test/nostr",
		" wss://relay.example.test ":      "relay.example.test",
		"https://relay.example.test":      "",
		"relay.example.test":              "",
		"wss://relay.example.test/?x=1":   "",
		"wss://relay.example.test/#a":     "",
		"wss://user@relay.example.test":   "",
		"wss://":                          "",
		"ALL_RELAYS":                      "",
	} {
		if got := NormalizeRelayURL(in); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
}

func TestVanishNamesRelay(t *testing.T) {
	own := []string{"wss://relay.example.test", "ws://localhost:7777"}
	for name, c := range map[string]struct {
		tags [][]string
		want bool
	}{
		"its URL":                   {[][]string{{"relay", "wss://relay.example.test/"}}, true},
		"its URL in another form":   {[][]string{{"relay", "WS://RELAY.example.test:443"}}, false},
		"ws and wss alike":          {[][]string{{"relay", "ws://relay.example.test"}}, true},
		"its development URL":       {[][]string{{"relay", "ws://localhost:7777/"}}, true},
		"among others":              {[][]string{{"relay", "wss://other.example.test"}, {"relay", "wss://relay.example.test"}}, true},
		"ALL_RELAYS":                {[][]string{{"relay", "ALL_RELAYS"}}, true},
		"all_relays in lower case":  {[][]string{{"relay", "all_relays"}}, false},
		"another relay only":        {[][]string{{"relay", "wss://other.example.test"}}, false},
		"no relay tag":              {[][]string{{"p", "wss://relay.example.test"}}, false},
		"no tags":                   {nil, false},
		"a relay tag with no value": {[][]string{{"relay"}}, false},
	} {
		if got := VanishNamesRelay(c.tags, own); got != c.want {
			t.Errorf("%s: %v, want %v", name, got, c.want)
		}
	}
	// Without its own URL only ALL_RELAYS names it
	if VanishNamesRelay([][]string{{"relay", "wss://relay.example.test"}}, nil) {
		t.Error("no own URL: a URL named it")
	}
	if !VanishNamesRelay([][]string{{"relay", "ALL_RELAYS"}}, nil) {
		t.Error("no own URL: ALL_RELAYS did not name it")
	}
}
