# apps/relay

The Nostr relay of an image-first social app: [khatru](https://pkg.go.dev/fiatjaf.com/nostr/khatru)
with the event table in PostgreSQL, a separate Go module and container.

This is a snapshot for reading, not a supported release. It builds and its tests pass, but it is
not packaged for deployment.

- **Versions**: Go 1.27.3 (`go.mod`, the Dockerfile's `golang:1.27.3-alpine3.24`), pgx v5.11.0,
  `fiatjaf.com/nostr v0.0.0-20261029141847-6cc50f1a5b58`. khatru has no tagged releases, so the
  module is pinned to one commit in `go.mod` (`go.sum` committed).
- **Where khatru lives**: `github.com/fiatjaf/khatru` was archived on 2026-01-24; khatru is
  developed in the `fiatjaf.com/nostr` module (`fiatjaf.com/nostr/khatru`), which this module uses.
- **Upgrading khatru**: read the commits since the pinned one, update `go.mod`, then run every test
  below with a database. `TestValidVectors` fails if the library's id serialisation changes (see
  "Control characters").
- **Schema**: [schema.sql](schema.sql). The relay checks the tables at start and refuses to run
  without them; it never creates or migrates them.

## What it does

| Behaviour | Where | Tests |
|---|---|---|
| Event table in PostgreSQL; `raw_json` is the canonical JSON, byte for byte what the web app's TypeScript code computes | `StoreEvent` / `ReplaceEvent` → `store.Save` (`internal/store/store.go`); `internal/canonical` (its own serialiser, not `encoding/json`) | `TestSaveRegular`, `TestValidVectors`, `TestInvalidVectors` on `test-vectors/canonical-event/` |
| One transaction per event: the row, its tags and its `relay_outbox` row; `OK true` only after the commit | `store.Save` runs everything in one `pgx.BeginFunc`; an error fails the hook and khatru answers `OK false` | `TestDeletionIsAtomic`, `TestReplaceable` (injected failures), `TestDeletionOverWebsocket` |
| Intake checks: id and signature, kind allowlist, size, `created_at` within ±15 minutes, control characters, rate limits per pubkey and IP; kind 24133 (NIP-46) forwarded only, with its own rate limit | khatru checks the id and signature; `OnEvent` → `policy.Check` + `policy.Limits` (`internal/policy`); 24133 is ephemeral (broadcast, never stored) | `TestCheck`, `TestLimiter`, `TestRejections`, `TestNIP46Forwarding` |
| Deletion (NIP-09): the kind:5's write marks the author's targets deleted (`deleted_at`) and lists them in its outbox row; a deleted event is never taken again, also when the kind:5 arrived first | `store.Save` → `saveDeletion`; `DeleteEvent` is a no-op and the per-target pass khatru runs afterwards finds nothing (`QueryStored` answers internal calls with nothing); `AllowDeleting` only the same author | `TestDeletion`, `TestDeletionIsAtomic`, `TestDeletionOverWebsocket` |
| Replaceable events (0, 3, 10002, 10063): older versions marked superseded, not deleted; the higher `created_at` wins, then the lower id (NIP-01) | `ReplaceEvent` → `saveReplaceable` (an advisory lock per pubkey and kind) | `TestReplaceable` |
| Personal lists (NIP-51 mute list 10000, bookmarks 10003): only the latest version is kept; an older one arriving later is refused (`blocked: a newer version of this list is stored`); no outbox row; a kind:5 deletes a list outright | `savePersonalList` (`internal/store/lists.go`, the same lock) | `TestPersonalLists` |
| Queries leave out deleted and superseded events and rows without content; search is refused | `QueryStored` → `store.QueryEvents` (`internal/store/query.go`); `OnRequest` | `TestBuildQuery`, `TestQuery` |
| NIP-01 filters as clarified in 2026 (nips #2460, #2504, #2511): `limit: 0` returns no stored events, sends EOSE and keeps the subscription; an empty list (`ids`, `authors`, `kinds`, a tag) matches nothing, stored or live | khatru skips the query for `LimitZero`; `BuildQuery` returns `None` for an empty list; live events go through the library's `Filter.Matches` | `TestLimitZero`, `TestEmptyListsMatchNothing` (raw REQs: the Go client drops empty lists) |
| Blocks: a comment, like, repost or post (1111, 7, 16, 20) whose author is blocked by an account it interacts with is refused with `restricted: this interaction is not accepted by this relay` (naming no one) and nothing is written. The accounts are the `p` / `P` pubkeys, the authors in `a` / `A` / `q` addresses, the stored authors of the `e` / `E` / `q` ids and of the event a kind 16 embeds (a comment thread's root is its `E`, so the blocker's whole thread is covered; other clients may leave out `p`), the accounts a post's or comment's content references (NIP-21 `nostr:npub1…` / `nprofile1…`) and the people a post places on its images (NIP-68 `annotate-user`). One way only. `user_blocks` is written by the app, read here in the write transaction | `refusedByBlock` / `BlockTargets` (`internal/store/blocks.go`; content references in `mentions.go`, shared rules in `test-vectors/mentions/`) | `TestBlockTargets`, `TestBlockTargetsReadMentions`, `TestContentPubkeysVectors`, `TestBlocks`, `TestBlockedOverWebsocket` |
| Requests to vanish (NIP-62, kind 62): taken only when a `relay` tag names `RELAY_PUBLIC_URL` (normalized: ws and wss alike, host in lower case, no default port or trailing slash) or `ALL_RELAYS`; stored for good with an `account_deletions` row and the outbox row `vanish`, under the account's advisory lock (every other write takes it shared). From then on the account's events created at or before the request are left out of every REQ (the request itself is served) and refused; newer ones are taken. A kind 5 naming a kind 62 has no effect. A background loop (`vanishLoop`, woken after each request, else every 30 s) deletes the old rows 500 per transaction | `saveVanish`, `refusedByVanish`, `VanishedSQL`, `VanishBatch` (`internal/store/vanish.go`); `policy.VanishNamesRelay` | `TestVanish`, `TestVanishMany`, `TestVanishWaits`, `TestNormalizeRelayURL`, `TestVanishNamesRelay` |
| NIP-11, with `terms_of_service` and the limits `policy.Check` enforces | `nip11.go`; `Info.Malformed` (written out as an extra key) | `TestNIP11` |

## Intake rules (provisional)

- Stored kinds 0, 3, 5, 7, 16, 20, 62, 1111, 10002, 10063, and the personal lists 10000 (mute) and
  10003 (bookmarks); kind 24133 forwarded. Everything else is refused (text notes, kind 6,
  encrypted DMs, …).
- Canonical JSON at most 128 KiB, 5,000 tags, websocket messages 256 KiB; REQ limit 500 (also the
  default).
- Rate limits per process (token buckets): 120 events/min per IP, 30 per pubkey, 300 kind 24133
  messages/min per IP, 600 REQs/min per IP. Several instances each count alone.
- Client address: with `TRUSTED_PROXY_HOPS` = n, the entry n places from the right of
  `X-Forwarded-For` (a client can write anything at the left); with 0, the socket's peer.

## Control characters

The library under khatru computes event ids escaping only `"` `\` `\n` `\r` `\t`; nostr-tools (and
the shared vectors) also escape `\b`, `\f` and write the other U+0000–U+001F as `\u00xx`. An event
with any of those characters would therefore get one id here and another in the browser. The relay
accepts only events whose id both agree on: it refuses control characters other than tab, line feed
and carriage return (`canonical.HasDisallowedControl`).

## Configuration

| Variable | |
|---|---|
| `RELAY_DATABASE_URL` | the relay database (PostgreSQL 16), with [schema.sql](schema.sql) applied |
| `RELAY_LISTEN` | public websocket address (default `:7777`) |
| `RELAY_PUBLIC_URL` | the relay's public websocket URL(s), comma-separated; a request to vanish must name one (or `ALL_RELAYS`). Unset: only `ALL_RELAYS` |
| `TRUSTED_PROXY_HOPS` | proxies in front of the relay that append `X-Forwarded-For` (0–10, default 0) |
| `RELAY_TERMS_URL` | NIP-11 `terms_of_service` |

## Commands

```bash
cd apps/relay
go build ./... && go vet ./...
go test ./...                                    # unit tests and the shared vectors
RELAY_TEST_DATABASE_URL=postgresql://user:password@localhost:5432/relay_test go test ./... -count=1   # + database and websocket tests (schema.sql applied)
docker build -t relay .
```

## Known limits

- Rate limits are per process.
- Deleted events stay in the table, marked deleted and no longer served.
