package store

import (
	"reflect"
	"strings"
	"testing"

	"fiatjaf.com/nostr"
)

func TestIndexedTags(t *testing.T) {
	long := strings.Repeat("v", 513)
	names, values := IndexedTags([][]string{
		{"e", "aa"}, {"p", "bb", "wss://relay", "mention"}, {"e", "aa"}, // duplicate pair dropped
		{"imeta", "url x"}, {"t"}, {"", "x"}, {"1", "digit"}, {"é", "non-ASCII"},
		{"r", long}, {"r", "nul\x00"}, {"K", "20"},
	})
	if !reflect.DeepEqual(names, []string{"e", "p", "K"}) || !reflect.DeepEqual(values, []string{"aa", "bb", "20"}) {
		t.Errorf("got %v %v", names, values)
	}
	n, v := IndexedTags([][]string{{"r", strings.Repeat("v", 512)}})
	if len(n) != 1 || len(v[0]) != 512 {
		t.Error("a 512-byte value is indexed")
	}
}

func TestDeletionTargets(t *testing.T) {
	a := strings.Repeat("a", 64)
	b := strings.Repeat("b", 64)
	got := DeletionTargets([][]string{{"e", a}, {"a", "20:" + b + ":x"}, {"e", "short"}, {"e", strings.ToUpper(b)}, {"e", b}, {"e", a}, {"k", "20"}})
	if !reflect.DeepEqual(got, []string{a, b}) {
		t.Errorf("got %v", got)
	}
}

func TestBuildQuery(t *testing.T) {
	id := nostr.ID{1}
	pk := nostr.PubKey{2}
	q := BuildQuery(nostr.Filter{
		IDs: []nostr.ID{id}, Authors: []nostr.PubKey{pk}, Kinds: []nostr.Kind{20, 1111},
		Since: 100, Until: 200, Limit: 10, Tags: nostr.TagMap{"t": {"cat"}, "e": {"x", "y"}},
	}, 500)
	want := "SELECT r.raw_json FROM nostr_event_raw r WHERE r.deleted_at IS NULL AND r.superseded_at IS NULL AND r.raw_json IS NOT NULL" +
		" AND (r.kind = 62 OR NOT " + VanishedSQL + ")" +
		" AND r.event_id = ANY($1::text[]) AND r.pubkey = ANY($2::text[]) AND r.kind = ANY($3::int[])" +
		" AND r.created_at >= to_timestamp($4::double precision) AT TIME ZONE 'UTC'" +
		" AND r.created_at <= to_timestamp($5::double precision) AT TIME ZONE 'UTC'" +
		" AND EXISTS (SELECT 1 FROM nostr_event_tags t WHERE t.event_id = r.event_id AND t.name = $6 AND t.value = ANY($7::text[]))" +
		" AND EXISTS (SELECT 1 FROM nostr_event_tags t WHERE t.event_id = r.event_id AND t.name = $8 AND t.value = ANY($9::text[]))" +
		" ORDER BY r.created_at DESC, r.event_id ASC LIMIT $10"
	if q.SQL != want {
		t.Errorf("\n got %s\nwant %s", q.SQL, want)
	}
	if len(q.Args) != 10 || q.Args[0].([]string)[0] != id.Hex() || q.Args[5] != "e" || q.Args[7] != "t" || q.Args[9] != 10 {
		t.Errorf("args %v", q.Args)
	}

	if l := BuildQuery(nostr.Filter{Limit: 9999}, 500).Args; l[len(l)-1] != 500 {
		t.Error("limit not capped")
	}
	if l := BuildQuery(nostr.Filter{}, 500).Args; l[len(l)-1] != 500 {
		t.Error("no limit is not the cap")
	}
	for name, f := range map[string]nostr.Filter{
		"empty ids":        {IDs: []nostr.ID{}},
		"empty authors":    {Authors: []nostr.PubKey{}},
		"empty kinds":      {Kinds: []nostr.Kind{}},
		"multi-letter tag": {Tags: nostr.TagMap{"imeta": {"x"}}},
		"empty tag values": {Tags: nostr.TagMap{"e": {}}},
		"non-letter tag":   {Tags: nostr.TagMap{"1": {"x"}}},
	} {
		if !BuildQuery(f, 500).None {
			t.Errorf("%s matches something", name)
		}
	}
}
