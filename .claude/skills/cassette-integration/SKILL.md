---
name: cassette-integration
description: Maintaining Void Harvest's Cassette code in this repo without breaking the published game - the Cassette build (webpack CassettePlugin, cassette.json, the __CASSETTE__ flag), SDK start-up and cloud saves (js/main.js), Cassette's rooms for online co-op (js/net/rooms.js, PROTOCOL_VERSION), bundled fonts and the no-outside-hosts rule, the build tests that guard them, and the publishing scripts and playbook (scripts/cassette/, docs/cassette-publishing.md). Use when a change touches webpack.config.js, index.html, js/main.js, js/net/, fonts or anything loaded from a URL, when adding an asset or third-party library, when a Cassette build test fails, or when editing the Cassette scripts or docs.
---

# Void Harvest's Cassette code

The game is live on Cassette (https://cassette.gg/g/void-harvest; record in `CASSETTE.md`). Every change to `main`
can reach it at the next upload, so a change that breaks the Cassette build breaks a published game.

## Where it lives
| Piece | File | What it does |
|---|---|---|
| The Cassette build | `webpack.config.js` (`CassettePlugin`, `CASSETTE_MANIFEST`) | `npm run build:cassette` → `dist-cassette/`: the SDK `<script>` first in `<head>`, `cassette.json` with Cassette's controls tab at `top-left` (top-right covers the minimap) |
| Build flags | `webpack.config.js` `DefinePlugin` | `__CASSETTE__` (Cassette), `__RELAY_ROOMS__` (the site's build, Dokci), `__LOCAL_ROOMS__` (dev server) |
| SDK start-up, saves | `js/main.js` | waits for `Cassette.ready` before the game reads `localStorage` (the SDK turns it into cloud saves: reading earlier sees an empty save that then overwrites the real one), keeps `Cassette.init()`'s client as `window.__cassetteClient`, calls `Cassette.started()` once the game exists |
| Online rooms | `js/net/rooms.js`, `js/net/NetSession.js` | Cassette's rooms come from the SDK client; the same net code runs over the relay on Dokci and `LocalRooms` in dev |
| Fonts | `js/main.js` (`@fontsource` imports), `THIRD_PARTY_NOTICES.md` | bundled, never loaded from Google: Cassette's frame CSP allows only its own hosts |
| Guards | `tests/build/builds.test.mjs` | SDK first, the exact manifest, no LocalRooms in the Cassette bundle, no host but cassette.gg in its HTML, fonts bundled with relative paths |
| Publishing | `scripts/cassette/api.mjs`, `scripts/cassette/box-title.mjs`, `docs/cassette-publishing.md` | the API caller, the box-art lettering, the playbook (the machine-wide `cassette-publishing` skill points here) |

## Rules that keep the Cassette build working
- **Nothing from another host.** Bundle any new font, image, sound or library; never a CDN or `https://` URL in
  `index.html`, CSS or code (Cassette's CSP blocks it, silently in places: the fonts fell back to Courier). A new
  bundled third-party asset gets a line in `THIRD_PARTY_NOTICES.md`.
- **Relative paths only** (`fonts/x.woff2`, never `/fonts/x.woff2`), including `fetch`, `import()` and `new Worker`:
  each Cassette build is served under its own path.
- **No `window.open`, `target="_blank"` or outside sign-in.** The frame has no pop-ups.
- **Nothing reads `localStorage` before `Cassette.ready`** on the Cassette build. A new save or setting key works
  as is once it's read after start-up.
- **A wire-format change raises `PROTOCOL_VERSION`** (`js/net/NetSession.js`), so players on an old build see "a
  different version" instead of a broken run (Cassette players update at different times).
- **UI in the top-left corner** sits under Cassette's controls tab; move `player.handle` in `CASSETTE_MANIFEST` (and
  its test) if that corner gets busy.
- **The store page must stay true.** If a change alters what the store page claims (new enemy, biome, mode, player
  count, violence, chat, outside services), tell the owner: the metadata has to be updated with the release
  (`docs/cassette-publishing.md` §4-5), and content answers decide the age rating.

## When a change touches it
1. `npm run test:build` (the Cassette guards) and `npm test`; `npm run test:e2e` for anything in `js/net/`.
2. If it touches start-up, saves, fonts, assets or the HTML: `npm run build:cassette` and grep `dist-cassette` for
   `http` (only `https://cassette.gg/sdk/v2-shim.js` may appear) and for `src="/` / `url(/`.
3. Keep `CASSETTE.md` and `docs/cassette-publishing.md` true in the same PR; a new trap goes into the playbook's table.
4. The build test is the contract: change it deliberately, with a canary (the old behaviour must fail it).

## Shipping a change to Cassette
Merging doesn't upload anything. A release is `npm run build:cassette`, a zip of `dist-cassette` without `.map`
files, and an upload with `scripts/cassette/api.mjs`, then the live browser check: `docs/cassette-publishing.md` §5
"Updates". Only on the owner's ask.
