package main

// NIP-01 filter rules as clarified in 2026 (nostr-protocol/nips #2460, #2504, #2511): `limit: 0`
// returns no stored events, sends EOSE and keeps the subscription for new events; a filter with
// an empty list (`ids`, `authors`, `kinds`, a tag) matches nothing, stored or live. khatru does
// the first and our store and the library's live matching the second; these tests hold both
// over a real websocket, so a khatru upgrade that changes either fails here. The Go client leaves
// empty lists out of the JSON it sends, so the REQs are written by hand.

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"fiatjaf.com/nostr"
)

type rawConn struct {
	t        *testing.T
	c        *websocket.Conn
	messages chan []json.RawMessage
}

func dialRaw(t *testing.T, url string) *rawConn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	r := &rawConn{t: t, c: c, messages: make(chan []json.RawMessage, 64)}
	go func() {
		defer close(r.messages)
		for {
			_, data, err := c.Read(context.Background())
			if err != nil {
				return
			}
			var msg []json.RawMessage
			if json.Unmarshal(data, &msg) == nil && len(msg) > 0 {
				r.messages <- msg
			}
		}
	}()
	t.Cleanup(func() { c.Close(websocket.StatusNormalClosure, "") })
	return r
}

func (r *rawConn) send(raw string) {
	r.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := r.c.Write(ctx, websocket.MessageText, []byte(raw)); err != nil {
		r.t.Fatal(err)
	}
}

// collect returns the messages received within `wait`, as label + subscription id + the rest
func (r *rawConn) collect(wait time.Duration) [][]string {
	var out [][]string
	deadline := time.After(wait)
	for {
		select {
		case msg, ok := <-r.messages:
			if !ok {
				return out
			}
			row := make([]string, len(msg))
			for i, part := range msg {
				var s string
				if json.Unmarshal(part, &s) == nil {
					row[i] = s
				} else {
					row[i] = string(part)
				}
			}
			out = append(out, row)
		case <-deadline:
			return out
		}
	}
}

func eventsFor(msgs [][]string, sub string) []string {
	var ids []string
	for _, m := range msgs {
		if len(m) == 3 && m[0] == "EVENT" && m[1] == sub {
			var e nostr.Event
			if json.Unmarshal([]byte(m[2]), &e) == nil {
				ids = append(ids, e.ID.Hex())
			}
		}
	}
	return ids
}

func gotEOSE(msgs [][]string, sub string) bool {
	for _, m := range msgs {
		if len(m) >= 2 && m[0] == "EOSE" && m[1] == sub {
			return true
		}
	}
	return false
}

func imagePost(t *testing.T, k key, content string) nostr.Event {
	return k.sign(t, 20, content, nostr.Tags{{"imeta", "url https://x", "x " + strings.Repeat("b", 64), "m image/webp"}, {"t", "sky"}}, time.Now())
}

func TestLimitZero(t *testing.T) {
	h := setup(t)
	member := h.user(t)
	writer := h.connect(t)
	stored := imagePost(t, member, "a quiet morning by the river")
	if err := publish(writer, stored); err != nil {
		t.Fatal(err)
	}

	c := dialRaw(t, h.url)
	pk := member.pk.Hex()
	c.send(`["REQ","zero",{"kinds":[20],"authors":["` + pk + `"],"limit":0}]`)
	c.send(`["REQ","all",{"kinds":[20],"authors":["` + pk + `"]}]`)
	before := c.collect(1500 * time.Millisecond)
	if !gotEOSE(before, "zero") || !gotEOSE(before, "all") {
		t.Fatalf("no EOSE for both subscriptions: %v", before)
	}
	if got := eventsFor(before, "zero"); len(got) != 0 {
		t.Errorf("limit 0 returned stored events: %v", got)
	}
	if got := eventsFor(before, "all"); len(got) != 1 || got[0] != stored.ID.Hex() {
		t.Errorf("the control subscription did not get the stored event: %v", got)
	}

	// The subscription stays open: a new matching event is delivered
	fresh := imagePost(t, member, "lanterns over the old harbour")
	if err := publish(writer, fresh); err != nil {
		t.Fatal(err)
	}
	after := c.collect(1500 * time.Millisecond)
	if got := eventsFor(after, "zero"); len(got) != 1 || got[0] != fresh.ID.Hex() {
		t.Errorf("limit 0 did not deliver the new event: %v", after)
	}
}

func TestEmptyListsMatchNothing(t *testing.T) {
	h := setup(t)
	member := h.user(t)
	writer := h.connect(t)
	stored := imagePost(t, member, "wind in the tall grass")
	if err := publish(writer, stored); err != nil {
		t.Fatal(err)
	}

	c := dialRaw(t, h.url)
	pk := `"` + member.pk.Hex() + `"`
	// Each filter would match the post if its empty list were taken as "no condition"
	filters := map[string]string{
		"ids":     `{"authors":[` + pk + `],"ids":[]}`,
		"authors": `{"kinds":[20],"authors":[]}`,
		"kinds":   `{"authors":[` + pk + `],"kinds":[]}`,
		"tag":     `{"authors":[` + pk + `],"#t":[]}`,
	}
	for sub, f := range filters {
		c.send(`["REQ","` + sub + `",` + f + `]`)
	}
	c.send(`["REQ","control",{"authors":[` + pk + `]}]`)
	before := c.collect(1500 * time.Millisecond)
	for sub := range filters {
		if got := eventsFor(before, sub); len(got) != 0 {
			t.Errorf("%s: an empty list matched stored events: %v", sub, got)
		}
	}
	if got := eventsFor(before, "control"); len(got) != 1 {
		t.Fatalf("the control subscription did not get the stored event: %v", before)
	}

	// Nor new events (the library's live matching)
	fresh := imagePost(t, member, "a kite above the dunes")
	if err := publish(writer, fresh); err != nil {
		t.Fatal(err)
	}
	after := c.collect(1500 * time.Millisecond)
	for sub := range filters {
		if got := eventsFor(after, sub); len(got) != 0 {
			t.Errorf("%s: an empty list matched a new event: %v", sub, got)
		}
	}
	if got := eventsFor(after, "control"); len(got) != 1 || got[0] != fresh.ID.Hex() {
		t.Errorf("the control subscription did not get the new event: %v", after)
	}
}
