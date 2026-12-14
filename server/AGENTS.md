# server: the game's own server, agent notes

What each file in `server/` does, how Dokci deploys it, and the rules for the relay, the static files and players' accounts.

## Read first

- [CASSETTE.md](../CASSETTE.md), *The game's own server on Dokci* and *Signing in on the site*, describes what the server does for players and the account flow end to end. This file adds the rules and traps. [js/net/AGENTS.md](../js/net/AGENTS.md) covers the game side of the rooms.
- Dokci builds `server/Dockerfile` and runs `server/compose.yaml` as `.dokci/project.yaml` says.

## Files

| File | What it does |
| :--- | :--- |
| `relay.mjs` | The process Dokci runs. It serves the built game (`PUBLIC_DIR`), answers `/health`, hands `/auth/*` and `/api/trophies` to accounts, and relays rooms over a WebSocket at `/rooms` |
| `rooms.mjs` | The room rules (`Relay`), with no sockets in them: each connection is a `send(bytes)` function, so tests drive it directly |
| `site.mjs` | `serveFile` (used by the relay) and a files-only CLI with `/health` and no rooms |
| `accounts.mjs` | Players' accounts and trophies in SQLite: sessions, merge, holder counts, the routes |
| `dokci-sign-in.mjs` | Checks the sign-in token Dokci sends back (ES256, keys fetched from Dokci) |
| `Dockerfile`, `compose.yaml` | The image (two stages) and the stack: one `game` service, the `vh-data` volume |
| `package.json` | The server's own dependencies: `ws` only (SQLite is Node's built-in `node:sqlite`) |
| `test/` | `node:test` files, run by `npm test` |

## Deploys

- **Production deploys on every push to `main`.** A merge ships to players, and there is no release step. Markdown-only pushes deploy nothing (`pathsIgnore: **/*.md`).
- **Each open PR gets a preview** at `pr-N.vh.wellscoped.dev`, with its own relay and its own volume, which is deleted with the preview. Only PRs by collaborators get one, never forks. A one-commit build without a PR (`c-<short>.`) is possible too.
- **Dokci reads the preview policy from `main`.** A PR that changes `.dokci/project.yaml` takes effect only after it merges.
- **Production deploys start-first**: the new server starts beside the old one, and the old one stops once the new one is healthy. For those seconds two servers share `vh-data`'s database (see *Accounts*), and a room made on one is unknown to the other. Previews deploy stop-first.
- **A deploy or restart ends every room on that server.** Rooms live only in memory.
- **The image copies each input one by one** (and `.dockerignore` keeps out `tests/`, builds and `node_modules`). A new file the webpack build reads goes into the build stage's `COPY`. A new file the server imports at run time (from `js/` too) goes into the runtime stage's `COPY`, as `js/net/relayFrame.mjs`, `js/net/chatRules.mjs` and `js/cassette/progress.json` do. Check with `docker build -f server/Dockerfile .`, because no local test catches a missing file: it fails the PR's preview, and production after the merge.
- **A run-time dependency goes in `server/package.json` and its lock.** The root's `ws` is a dev dependency for tests, and the image installs only the server's.
- **Small box**: 0.25 CPU and 128 MiB, one process for rooms and accounts alike. Keep each request's work small and never let one take the process down (see *Rules for the process*).
- **DNS trap**: a wildcard record above the game's domain answers any name. A name that resolves proves nothing about the record you added. Compare its address with a host you know Dokci serves.
- The compose healthcheck and Dokci's probe both read `/health`, and so does the game's Online button (`RelayRooms.probe`). Keep it cheap and always 200.

## The relay

- **It does not run the game.** The host's game seats players and sends rosters. The relay stamps every message with its sender's id. It lets only the room's host send rosters and refusals, uses the connection's own id for a join (whatever the request says), answers quick-match probes itself, and treats a dropped connection as a leave. When the host leaves, the room ends.
- Limits per connection: 120 frames a second with a burst of 240, 64 KiB a frame (`relay.mjs`), at most 2 rooms (`ROOMS_EACH` in `rooms.mjs`). A frame over the rate is dropped and counted (`dropped` on `/health`, which should stay 0), not closed. Text WebSocket frames are ignored, so every frame is binary (`relayFrame.mjs`). A connection that misses a 20 s heartbeat is dropped.
- Chat lines are checked again here (`chatRules.mjs`): whole room only, text only, the games' own burst. What fails is counted in `chatDropped`.
- **Only pages of the server's own host may open rooms** or read `/health` across origins. `ORIGINS` (comma-separated, `*` matches one host label) adds others, for example a site build served from another host using `?server=`.
- A new relay frame `kind` must be handled in `Relay.receive`. Anything unknown is dropped.

## Rules for the process

- **Never let a request throw out of the server.** A malformed path gets 400. An accounts error is logged and gets 500. A setting or database that won't open at start turns accounts off (`[relay] accounts off`), and the game and rooms still run. The daily session prune catches its own errors.
- `startRelay()` takes `port: 0`, `rate`, `burst` and `accounts` so tests can run it in-process. Keep new settings injectable the same way.

## Accounts

- **On only when `SIGN_IN_ORIGIN`, `DATA_DIR` and `HOSTS` are all set** (`server/compose.yaml` sets `SIGN_IN_ORIGIN` from `VH_DOKCI_ORIGIN` and `HOSTS`, production's host and its previews' wildcard; `server/Dockerfile`'s `ENV` sets `DATA_DIR=/data` and `TRUST_PROXY=1`: dropping either turns accounts off or breaks the origin check). Off, `/api/trophies` answers `{ signIn: false }`, `/auth/*` gives 404, and the game keeps trophies in the browser.
- **Every write of more than one statement, or one that reads before it writes, goes through `inTransaction()`** (`BEGIN IMMEDIATE`). During a start-first deploy the other server may write between a plain `BEGIN`'s read and its write, and that transaction then fails with `SQLITE_BUSY`, which `busy_timeout` does not wait out. `IMMEDIATE` takes the write lock first and waits its turn. WAL with a 5 s busy timeout covers single statements. `server/test/accounts.test.mjs` has the canary.
- **Schema changes are additive** (`CREATE ... IF NOT EXISTS`, new columns with defaults). The old server runs against the new database for those seconds, and old data on the volume must keep loading.
- **Never remove `vh-data` with the stack.** It holds every player's account.
- **Per-process memory isn't shared** between the two servers or across a restart: the write rate (30 a minute an account), the holder counts (cached a minute), the used-token list and Dokci's keys. Nothing that must hold everywhere may live there.
- **Store no personal data.** An account is Google's `sub` alone. The address the page shows lives in the player's own `__Host-vh_account` cookie, and the server never reads it. Sessions are stored as hashes. The page gets `accountId(sub)`, a hash that names no one.
- **Token checks** (`dokci-sign-in.mjs`): signature, issuer, `aud` equal to this site's exact origin (so a preview's token never signs in on production), `idp`, verified email, age, `nonce` equal to the state cookie, and `jti` used once. The origin comes from the `Host` header, which is why `HOSTS` must list every host the routes answer (421 otherwise). A new host goes into `HOSTS` in `compose.yaml`.
- The scheme comes from `X-Forwarded-Proto` only with `TRUST_PROXY=1` (the image sets it, and the last value counts), else from `PUBLIC_SCHEME`, default `http`. A local stand-in Dokci over http needs `SIGN_IN_ALLOW_HTTP=1`.
- Writes (`POST /api/trophies`, `/auth/signout`) need the page's own `Origin`. Sign-in starts only from the game's own page (`Sec-Fetch-Site`). Every write names its account, and a mismatch gets 409. Errors reach the page only as Dokci's codes from a fixed list, never as text from the address.

## Running and testing

- `npm run serve`: builds the site and runs the relay at `http://localhost:8787`, with accounts off. `node server/site.mjs --port <p> --public dist` serves files only (the PWA checks in the root AGENTS.md use it).
- `node --test server/test/*.test.mjs` (also part of `npm test`): `rooms` (who may say what), `relay` (real sockets, with the game's own `RelayRooms` as each player), `accounts` (a stand-in Dokci signs tokens, with a canary for each check), `site`.
- In the browser: `tests/e2e/relay.e2e.mjs` (the site's build over the real relay) and `accounts-site.e2e.mjs` (a stand-in Dokci, `DATA_DIR: ':memory:'`, `HOSTS: 'localhost'`). See [tests/AGENTS.md](../tests/AGENTS.md).
- `/health` returns `{ ok, rooms, players, chatDropped, dropped }`.
