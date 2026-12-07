-- The tables the relay reads and writes (PostgreSQL 16). The relay does not create or migrate its
-- schema: apply this file to an empty database first. Timestamps without a time zone hold UTC
-- (the relay's sessions use UTC).

-- Every stored event, as its canonical JSON (internal/canonical).
CREATE TABLE nostr_event_raw (
  event_id      text PRIMARY KEY,
  pubkey        text NOT NULL,
  kind          integer NOT NULL,
  -- NULL: a row without content; never served
  raw_json      text,
  created_at    timestamp(3) NOT NULL,
  -- set by the author's kind 5 (NIP-09); never served again
  deleted_at    timestamp(3),
  -- a replaceable event with a newer version; queries return only the latest
  superseded_at timestamp(3),
  inserted_at   timestamp(3) NOT NULL DEFAULT now()
);
CREATE INDEX nostr_event_raw_pubkey_kind_idx ON nostr_event_raw (pubkey, kind);
CREATE INDEX nostr_event_raw_kind_created_at_idx ON nostr_event_raw (kind, created_at);

-- The single-letter tags REQ filters use (store.IndexedTags).
CREATE TABLE nostr_event_tags (
  event_id text NOT NULL REFERENCES nostr_event_raw (event_id) ON DELETE CASCADE,
  name     text NOT NULL,
  value    text NOT NULL,
  PRIMARY KEY (event_id, name, value)
);
CREATE INDEX nostr_event_tags_name_value_idx ON nostr_event_tags (name, value);

-- One row per stored event, written in the event's transaction, for services that follow the
-- relay (a read index, for example). Read it in transaction-id windows (xact_id), not by id: ids
-- are assigned before commit, so a smaller id may commit later.
CREATE TABLE relay_outbox (
  id         bigserial PRIMARY KEY,
  xact_id    xid8 NOT NULL DEFAULT pg_current_xact_id(),
  event_id   text NOT NULL,
  pubkey     text NOT NULL,
  kind       integer NOT NULL,
  -- create | replace | delete | vanish
  op         text NOT NULL,
  -- op = 'delete': the events the kind 5 deleted
  target_ids text[],
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX idx_outbox_xact ON relay_outbox (xact_id, id);

-- Blocks between accounts. The relay only reads them (store.refusedByBlock); the app writes them.
-- An unblock sets removed_at.
CREATE TABLE user_blocks (
  blocker_pubkey text NOT NULL,
  blocked_pubkey text NOT NULL,
  created_at     timestamp(3) NOT NULL DEFAULT now(),
  removed_at     timestamp(3),
  xact_id        xid8 NOT NULL DEFAULT pg_current_xact_id(),
  PRIMARY KEY (blocker_pubkey, blocked_pubkey)
);
CREATE INDEX idx_user_blocks_blocked ON user_blocks (blocked_pubkey);

-- NIP-62 requests to vanish that name this relay (store/vanish.go).
CREATE TABLE account_deletions (
  -- the kind 62 event id
  request_id     text PRIMARY KEY,
  pubkey         text NOT NULL,
  -- the request's created_at
  cutoff         timestamp(3) NOT NULL,
  received_at    timestamptz(6) NOT NULL DEFAULT now(),
  -- every older row deleted
  events_done_at timestamptz(6),
  -- a batch that failed waits until retry_after, so it never holds up the others
  attempts       integer NOT NULL DEFAULT 0,
  last_error     text,
  retry_after    timestamptz(6)
);
CREATE INDEX account_deletions_pubkey_cutoff_idx ON account_deletions (pubkey, cutoff);
