# Imemory (source snapshot)

[繁體中文](README.zh-TW.md)

Imemory is an image-first social app built on [Nostr](https://github.com/nostr-protocol/nips).
Users sign in with their own Nostr signer, and every post, comment, like and follow is an event
they sign themselves. The app keeps no private keys.

This repository is a **snapshot for reading**: the platform relay and part of the web UI. It is
not a complete application and is not maintained as a release.

## What is here

| Path | Contents |
|---|---|
| [`apps/relay`](apps/relay/README.md) | The platform relay: Go, [khatru](https://pkg.go.dev/fiatjaf.com/nostr/khatru) and PostgreSQL. Builds and tests on its own; [schema.sql](apps/relay/schema.sql) holds its tables. |
| `src/app` | Next.js pages: feed, explore, hashtags, search, post and profile pages, notifications, settings, sign-in and the first sign-in walkthrough. |
| `src/components` | The React components those pages use (posts, comments, composer, mentions and tagged people, mutes, blocks, profile, settings). |
| `src/hooks`, `src/stores`, `src/types`, `src/i18n`, `src/styles` | Client hooks, Zustand stores, shared types, locale routing, styles. |
| `messages` | Interface texts in English and Traditional Chinese (Taiwan). |
| `test-vectors` | Shared vectors for the canonical event JSON and for mentions, used by both the TypeScript and the Go code. |

## What is not here

The UI imports server code, API routes, database schemas and configuration from `src/lib` and
elsewhere that are not part of this snapshot, so the web app does not build or run from this
repository. The relay does; see its README for the commands.

## Stack

- Web: Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zustand 5, TanStack Query 5,
  next-intl 4, nostr-tools 2. Pages that should be found by search engines are rendered on the
  server.
- Relay: Go, khatru, pgx, PostgreSQL 16.
- Nostr: NIP-01, 05, 07, 09, 11, 18, 21, 22, 25, 36, 44, 46, 51, 62, 68, and Blossom for images.

## Contributing

Pull requests are not accepted for now. Issues are welcome: bug reports, questions and
suggestions.

For security problems, please follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Licence

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for attributions.
