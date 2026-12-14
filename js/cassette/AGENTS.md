# js/cassette: trophies, leaderboards and sign-in

What to know before changing trophies, leaderboards, Cassette's runtime calls or the site's sign-in. The full record (what each trophy needs, how sign-in works, the store's history) is [CASSETTE.md](../../CASSETTE.md): read its *Leaderboards, trophies, events and sections* and *Signing in on the site* parts first.

## The files
- `progress.json`: every leaderboard and trophy, declared once. `webpack.config.js` copies it into the Cassette build's `cassette.json`, and the server reads it for the ids it stores (`server/relay.mjs`).
- `CassetteProgress.js`: the one object the game talks to (`game.cassette`). It earns trophies, posts scores, sends events and frame-rate sections, and keeps what Cassette didn't take (`vh_cassette_pending`) to send again.
- `results.js`: pure rules for a run's end (which trophies and scores a run earns) and the constants behind them. `tests/unit/cassetteResults.test.mjs`.
- `trophies.js`: the Trophies screen's model: tiers, shares of players, days. Pure. `tests/unit/trophies.test.mjs`.
- `localTrophies.js`: trophies kept in this browser off Cassette (`vh_trophies`).
- `siteAccount.js`: the site's sign-in (through the server and Dokci) and each account's copy of its trophies (`vh_trophies_accounts`).
- The screen itself is `js/ui/Trophies.js`; each trophy's icon is in `js/ui/trophyIcons.js`.

## Rules
- **Trophy and board ids are permanent once a build carrying them reaches Cassette.** Never rename or remove one; add new ones. A board's `order` can't change once it has scores. Check `progress.json` with Cassette's validator before a Cassette upload (see [docs/cassette-publishing.md](../../docs/cassette-publishing.md)).
- **A new trophy needs four things** (`tests/unit/trophies.test.mjs` fails without the tier or the icon; the docs are on you):
  - its line in `progress.json`;
  - its tier in `TIERS` (`trophies.js`), unless it is `hidden`;
  - its own icon in `js/ui/trophyIcons.js` (none missing or shared);
  - its words in CASSETTE.md's list and in USER_GUIDE.md.
- **Every trophy is one run's deed, or read from what is already held.** Cassette keeps no progress counts, so "kill 10,000 enemies over all runs" can't be built. Void Conqueror reads the biome wins already held.
- **Where a trophy is earned decides when it shows:**
  - during the run: `tick()`, `onSkillPicked`, `onRevive`; each once a run, with the card under the HUD;
  - at the run's end: `runResults` in `results.js`;
  - at the menu: `onUpgrades`, for the upgrade trophies.
  `tick()` runs from `gameLoop()` and acts only while `state === 'playing'`; never feed trophies from the render path.
- **Custom games and training earn nothing**, no trophies and no scores, because their skills and spawns are chosen by hand. Keep that check (`ranked`) on any new path.
- **Builds differ.** Only the Cassette build has Cassette's client (`__CASSETTE__`). Trophies are earned in every build: through Cassette there, elsewhere in this browser and, signed in on the site, on the game's server. Code that calls Cassette's SDK must do nothing outside its build.
- **A run from an automated browser** (`navigator.webdriver`, `js/automation.js`) reports its frame-rate section as `auto`, so tests and checks can be told apart from players in Cassette's numbers. Keep new sections going through `reportedSection`.

## Sign-in on the site
- Keep the browser's own trophies (`vh_trophies`) and each account's copy apart. Earned signed in, a trophy goes into that account's copy first, then to the server. It never goes into the browser's own store, so the next person on the browser doesn't get it.
- Every write and sign-out names its account, and the server refuses a mismatch (409). A tab left open from before must never write to whoever is signed in now.
- `call()` tells two failures apart:
  - `undefined`: this host has no accounts (dev, a plain host, `{signIn:false}`). The browser goes on alone.
  - `null`: no answer. A browser last signed in goes on "offline" as that account, but only while its address cookie is still there.
  Keep that difference.
- The page waits for one request at most (6 s). Sending runs on after it, so a slow server never holds the game.
- Tests: `tests/e2e/accounts-site.e2e.mjs` (the real server with a stand-in Dokci), `tests/e2e/trophies-site.e2e.mjs`, `tests/e2e/cassette-trophies.e2e.mjs` (a stand-in Cassette SDK, `tests/e2e/cassette-setup.mjs`). The server side is in [server/AGENTS.md](../../server/AGENTS.md).
