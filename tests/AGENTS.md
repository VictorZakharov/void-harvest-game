# tests: agent notes

How the tests are laid out, how the browser test runner schedules files, and the traps in the co-op harness's fake clock.

## Read first

- The commands and the CI rules are in the root [AGENTS.md](../AGENTS.md) (*Quick Start*, *Testing*). What each online test covers is in [CASSETTE.md](../CASSETTE.md), *Automated tests*. Frame rate and looks belong to the lab, [tools/lab/AGENTS.md](../tools/lab/AGENTS.md), not to these tests.

## Layout

| Folder | What | Run by |
| :--- | :--- | :--- |
| `unit/` | `node:test`, no browser: pure logic, wire format, rooms, CI scripts | `npm test` (with `server/test/`) |
| `build/` | Both production builds: what they load and ship | `npm run test:build` |
| `e2e/` | Real games in headless Edge (`playwright-core`) | `npm run test:e2e` |
| `lab/` | `startup-hitches.mjs`, a measuring lab, not a test | by hand, after `npm run build` |

- CI (`npm run test:ci`) runs unit and build tests only. **Run the browser tests yourself before a PR**, at least the files your change touches (`npm run test:e2e -- coop touch`).
- **Every fix gets a test with a canary**: an input the check must fail, or the same test with the fix taken away. Say "canary" in the test's name or message. A check nobody has seen fail can pass silently.
- **Headless only.** Never pass `--headed` to `startup-hitches.mjs` or open a browser the owner can see. `E2E_BROWSER=chrome` swaps Edge for Chrome.

## Unit tests

- A file in `tests/unit/` named `*.test.mjs` is picked up by the glob in `npm test`. Nothing to register.
- They import game modules straight from `js/`. A module that touches `document` or `performance` at import or call time needs a stub on `globalThis` first (see `levelUpRound.test.mjs`). Keep logic you want tested in modules that import nothing browser-only (`balance.js`, `skillOffer.js`, `js/net/protocol.js`).
- A CI check is a script in `scripts/` with its unit test here, including a canary (`checkAgentsMd.test.mjs`). The root AGENTS.md has the rule.

## The e2e runner (`e2e/run.mjs`)

- **It builds the game once**, into `out/e2e/`: `dev` (development, `--no-devtool`, co-op over `LocalRooms`), `cassette` (development, `--env cassette`) and `site` (production, as Dokci deploys it). It serves the first two itself, with `Cache-Control: no-store`, because frames loading one bundle at once into the browser's cache sometimes failed and that game never booted. It passes their addresses as `E2E_BASE`, `E2E_CASSETTE_BASE` and `E2E_SITE_DIR`.
- **Never run a file with a bare `node --test`.** It stops with "E2E_BASE is unset". Use `npm run test:e2e -- <words>`, which picks files whose names contain any word. Matching is by substring: `cassette` also picks `cassette-mastery` and `cassette-trophies`, and `cassette.` picks only `cassette.e2e.mjs`. Flags such as `--test-name-pattern="pinch"` pass through to `node --test`.
- **Each file runs in its own process with its own browser**, and its output prints whole when it ends. A table closes the run. `--test-force-exit` and `shutdown()` (`setup.mjs`) make sure a browser that won't close can't hang the run.
- **Scheduling**: files start one at a time, slowest first (the `SLOWEST` list; add a new slow file there, or the run ends waiting on it). Before each later start the runner waits until 2 s after the last start, then measures idle cores over 2 s, so starts come at least about 4 s apart. It starts the next file only if 3 cores per file plus 2 spare are idle and 1.5 GB of memory is free. So a busy PC runs fewer files at once and takes longer, which is not a failure. `E2E_JOBS` caps how many run at once.
- Shared setup lives in `*-setup.mjs`. `coop-setup.mjs`: one page of iframes, `party(names, query)`, `noErrors()`. `touch-setup.mjs`: a phone context with real CDP touches. `cassette-setup.mjs`: the Cassette build against a stand-in SDK. `relay.e2e.mjs` and `accounts-site.e2e.mjs` start the real server in-process on the site's build (accounts with a stand-in Dokci and an in-memory database).

## The co-op harness (`e2e/harness.browser.js`)

The test page loads it as `H`. Each player's game runs in an iframe, sandboxed like Cassette's frame (no `allow-forms`), and all games step together on one fake clock.

- **Time moves only when the test steps it.** `H.takeClock()` (called by `H.start`) replaces each game's `performance.now` and `requestAnimationFrame`. `gameLoop` and `steadyStep` then run only inside a harness step. Step with `H.step(n)` (frames of 1/60 s), `H.stepUntil(cond, what)`, or `H.stepEach(n, how)`, where each game draws a `'frame'`, takes a `'steady'` step, or does nothing (a hidden tab, a 2 fps game). `H.wait` uses real time and is only for boot and the lobby.
- **Each frame waits for every message in flight** (`H.settle`) and hands them over in the order they were sent, over `LocalRooms` and the real relay alike.
- **Drawing is skipped** (`rendering.render` is stubbed), so these tests check logic, never pictures.
- **Randomness is seeded only inside driven frames.** Each game's `Math.random` is seeded for the run, but outside a harness step it falls back to an unseeded stream. Gameplay that draws random numbers from a browser timer, or reads `Date.now()`, makes a run differ from the next.
- **A level-up pauses every world.** With `H.godMode()`, enemies that run into players die and drop XP, and the level-up freezes any measurement wherever it was. Call `H.noLevelUps()` in tests that measure over seconds, and assert every game's `state === 'playing'` at the end. **A value that stays identical across several step batches means the world is paused** (a level-up round, a menu), not that the netcode is stuck.
- **Waves and autoshoot spoil damage counts.** Call `await H.noWaves()` and set `autoshootEnabled = false` in every game before counting hits or damage.
- **Steady-step tests**: the worker ticker does nothing outside a harness step. A test that fires steady steps itself can also stop the real tickers (`game.net.stopTicker()`, as `coop-judged.e2e.mjs` does).
- **Judge drift over samples, not one instant.** Near a walking player the screens differ by design (each game's enemies chase that game's copy of the player). Take several samples and use their median, as `coop-world.e2e.mjs` does. For a slow link, use `party(names, 'ping=200&jitter=60')`.
- Helpers to reuse: `H.spawnEnemies`, `H.still` (a motionless enemy on every screen), `H.holdCopy` (drop the host's corrections for one enemy), `H.enemyDrift`, `H.measureBandwidth`, `H.players()`. End with `noErrors()`. `H.errors` collects every game's errors and `console.error` calls.

## Staging a game from a script

For a headless page (`launch()` in `tools/lab/node/browser.mjs`, or an e2e page), the game is `window.game`:

- `game.enemySpawner.createEnemy(x, y, type, wave)` puts an enemy anywhere. `game.onEnemyDeath(e)` kills one through the real death path (XP, souls, corpse). It skips `isDying` corpses.
- `player.armor = 1` takes no damage while health still shows real numbers. Armor is the share of each hit taken off, capped at 1.
- `game.timeDilation = 0` freezes the world mid-action, for a still picture.
- `game.itemManager.spawnXP(x, y, n)` tosses XP orbs. Pickups have no mesh of their own (`ItemInstancedRenderer` draws them), so never add items to the scene by hand.
- If `npm run dev` fails with `EADDRINUSE` on port 3000, a dev server is already running, maybe the owner's playtest. Use it or pick another port, and never stop it.
