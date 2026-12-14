# Void Harvest: agent guide

A browser twin-stick roguelite: plain ES modules bundled by webpack 5, the world drawn in 3D with Three.js, the UI in HTML and SCSS, solo, local 2P or online co-op. Hosted at https://vh.wellscoped.dev (Dokci, every merge to main ships) and on Cassette. `CLAUDE.md` only imports this file.

## 🚀 Quick Start
- **File map and design:** [ARCHITECTURE.md](ARCHITECTURE.md). Player-facing rules: [USER_GUIDE.md](USER_GUIDE.md).
- **Folder guides:** read the one for the folder you change, before you change it. Each holds its rules and traps, checked against the code:
  - [js/AGENTS.md](js/AGENTS.md): the game loop and its timing, the run's start and reset, death, freeze frames, shaders and lights, the frame budget, bloom, fog of war.
  - [js/ui/AGENTS.md](js/ui/AGENTS.md): the HUD, menus and modals, the level-up flow, overlays, the minimap, the 3D icons, `styles/`.
  - [js/entities/AGENTS.md](js/entities/AGENTS.md): players and their down states, enemies and corpses, bullets, pickups.
  - [js/net/AGENTS.md](js/net/AGENTS.md): online co-op: who judges what, events, playout, the protocol.
  - [js/cassette/AGENTS.md](js/cassette/AGENTS.md): trophies, leaderboards, Cassette's runtime, the site's sign-in.
  - [js/audio/AGENTS.md](js/audio/AGENTS.md): the synthesized sound.
  - [server/AGENTS.md](server/AGENTS.md): the relay, accounts and sign-in, Dokci.
  - [tests/AGENTS.md](tests/AGENTS.md): unit and browser tests, the runner, the fake clock's traps.
  - [tools/lab/AGENTS.md](tools/lab/AGENTS.md): frame rate and looks.
- **Commands:** `npm run dev` (http://localhost:3000, hot reload), `npm run build` (the site, `dist/`), `npm run build:cassette` (`dist-cassette/`), `npm test` (unit), `npm run test:build`, `npm run test:e2e` (browser; `npm run test:e2e -- touch coop-lobby` for the files whose names hold those words), `npm run test:ci` (what CI runs), `npm run lab` (perf and looks, [tools/lab/AGENTS.md](tools/lab/AGENTS.md)).

**Publishing a game to Cassette** (this one or another): [docs/cassette-publishing.md](docs/cassette-publishing.md). Zip the build with PowerShell 7 (`pwsh`, the PowerShell tool), never Windows PowerShell 5 (`powershell`, as called from Git Bash): 5's `Compress-Archive` writes backslashes into the entries' paths and Cassette refuses the upload with `unsafe_path` (build 21's first try).

**Keep every AGENTS.md under 60,000 characters** (each agent's session loads it whole): a PR that changes one runs the `AGENTS.md size` check (`.github/workflows/agents-md-size.yml`), the only check a markdown-only PR runs. Move what doesn't fit into a note under `docs/` and link it in a line.

**Every code PR runs the smoke tests** (`.github/workflows/smoke-tests.yml`: `npm run test:ci`, the unit and build tests); the browser tests (`npm run test:e2e`) are still yours to run before a PR. Their runner (`tests/e2e/run.mjs`) builds the game once and runs the files side by side, starting each only while the machine has cores and memory to spare, so a busy PC runs fewer at once and takes longer.

**CI logic lives in scripts, never in workflow YAML.** A check is a script under `scripts/` that exports its functions and runs as `node scripts/<name>.mjs`, with a unit test in `tests/unit/` (so `npm test` covers it) that includes a canary: an input the check must fail. The workflow only checks out, sets up Node, runs the test, then the script; its `paths` include the script and its test, so a change to the check runs it. Example: `scripts/check-agents-md.mjs` and `tests/unit/checkAgentsMd.test.mjs`.

## 🧭 Conventions
- **Balance numbers live in `js/constants.js`** (skills' own values in `js/skills.js`); don't hardcode them in `game.js`.
- **Styles are SCSS partials** in `styles/`, imported by `styles/main.scss`; colours and sizes come from `_variables.scss`, and the menus' look from the mixins in `_hud-theme.scss`.
- **Gameplay logic runs only in `update()`**, never in `render3D()`: `update()` scales each frame's time to a 144-ticks-a-second baseline (`dtFactor`), so speeds and timers in game units hold at any frame rate, and logic in the render path would run at the frame rate instead.
- **A change players notice updates [USER_GUIDE.md](USER_GUIDE.md)** in the same PR, and adds its line to What's new (`js/whatsNew.js`, the start screen's list): one line of plain words in its sorted place, by day then PR number, the rules atop that file.
- **A dying enemy stays in `game.enemies`** with `isDying` set until its corpse is gone: every new loop over enemies must skip those.
- **Saved data** (`js/stats.js`): `arpg_meta_progress` (souls and upgrades) and `arpg_previous_run` in localStorage, plus Cassette's pending results (`vh_cassette_pending`), the trophies off Cassette (`vh_trophies`, `js/cassette/localTrophies.js`; each signed-in account's copy `vh_trophies_accounts`, `js/cassette/siteAccount.js`; signed in, also on the server's `vh-data` volume, `server/accounts.mjs`: never remove it with the stack) and the What's new lines seen (`vh_whats_new_seen`, `js/ui/WhatsNew.js`). Keep old saves loading when their shape changes.
- **One `reset()`**: `GameSessionManager.reset()`, for the menu, restarts and run starts alike (`game.reset()` calls it).
- Remove from arrays by iterating backwards.

## 🗺️ UI files
| Feature | Logic File | Style File | Notes |
| :--- | :--- | :--- | :--- |
| **HUD** | `js/ui-hud.js` | `styles/_hud.scss` | Real-time bars, active skills |
| **Pause** | `js/ui-pause.js` | `styles/_pause.scss` | Grid of stats; its tooltips compute the current values (base + bonus) |
| **Level Up** | `js/ui-levelup.js` | `styles/_skills.scss` | Skill selection cards |
| **Game Over** | `js/ui-gameover.js` | `styles/_modals.scss` | End stats |
| **Settings** | `js/ui-custom.js` | `styles/_custom-game.scss` | Custom run config |
| **Input** | `js/input.js` | N/A | Tracks manual freeze keys |

## ⏸️ Spawning and quick freeze
- **Spawning** (`js/entities/enemy-spawner.js`): enemies appear on a circle at 1.5x the player's light radius. The angles that would land outside the arena are subtracted from the circle first, and one is picked from what's left, so no retries; a point that still falls past the arena's edge (a lake, forest or cliff) tries other angles.
- **Quick Freeze**: Spacebar triggers `manualFreeze` mode.
  - **Inputs held during freeze** are ignored to prevent accidental unpausing.
  - **New inputs** (pressed after freeze) trigger instant resume.

## ⚖️ Critical Game Logic (DO NOT BREAK)

### 💀 Damage scaling
- **Increased Damage** (`js/skills.js`) is additive within itself, +50% a level (x1.5, x2, x2.5), applied as a ratio (`damage / oldMult * newMult`) so it composes with every other damage multiplier, such as the meta upgrade's `1 + 0.1 * level`. Keep that ratio form when changing it: setting `damage` outright would wipe the other bonuses.

### ❄️ Status Effects (Ice)
- **Logic**: `player.slowEffects`, an array of `{ amount, timer }` (ice stacks only, timers in game time); the slows add up, with the storm's `stormSlow` and online's `netSlow` added into the speed.
- **HUD**: `js/ui-hud.js` shows ❄ with the stack count, the total slow in its tooltip.

### 📱 Phones, tablets and the installable app
-   **Touch** (`js/ui/TouchControls.js`): a phone or tablet starts in touch mode (`body.touch`), and the mode follows the last input (a touch on; mouse movement or a key off, but typing in a text box stays touch). The left thumb moves (`input.stick`, analog in `Player.update`), the right thumb drags the light (the virtual mouse, `input.setPointerAt`) from where it is, kept relative to the way the player heads and centred on the player by default, and the game always fires by itself (with no enemy the player faces its heading: `input.touchAim`). Two fingers zoom and turn: on one half, or put down together anywhere. Local 2P is hidden on touch.
-   **Fit** (`js/ui/ScreenFit.js`): `--hud` zooms the in-run HUD (1 at 1280x720 and up, 0.55 on a phone), `--hud-top` (the width alone) the edge strips: top bar, vitals, frame rate; each menu zooms only as far as it must to fit; the guide and custom game (full-height menus that scroll inside) take the screen's scale. A desktop window is untouched: `tests/e2e/touch.e2e.mjs` checks it.
-   **Full screen** (`js/ui/AutoFullScreen.js`, after Last Stand's `autoFullScreen.ts`): asked at the first gesture (a mouse's press, a finger's lift, a key but Esc), desktop and phone alike, then a "Back to window" prompt for 10 s; Back is kept in the cookie `void-harvest-auto-full-screen` until the player goes full screen by hand (`[data-fullscreen]` controls: the pause menu's Fullscreen, the touch HUD's button). Never where the page can't (iPhone Safari, a frame without allowfullscreen), in fullscreen display mode, under `navigator.webdriver` or with `?fullscreen=0`; `?fullscreen=1` forces it for tests. In full screen Esc stays the game's: locked where the Keyboard Lock API exists, elsewhere leaving full screen unasked counts as Esc.
-   **Windowed phones**: a phone's browser bars leave 260-330 css px of height. The page uses `dvh` (100vh is the height with the bars hidden, which put the page's foot under them), the start screen has a short-screen layout (`max-height: 480px`), and the touch buttons sit under the minimap, in a row where a column won't fit above the screen's foot (`TouchControls.layoutButtons`). Check 844x320, 740x300, 667x320 and 568x260 too.
-   **Upright**: menus play upright; a run waits behind the turn notice until the phone turns (`game.turnHold`, off line only: online the run goes on).
-   **PWA** (`scripts/pwa-plugin.js`, `js/ui/Pwa.js`, `pwa/`): the site's build only (not dev, not Cassette). `sw.js` precaches every built file but source maps; the page is network-first, so a deploy reaches players on their next load, with a "new version" toast for open pages, shown only when the worker that took over says the page's bundle isn't its build (a load right after a deploy is already current: `tests/e2e/pwa.e2e.mjs`). Test with `npm run build` and `node server/site.mjs --port <p> --public dist` (the dev server has no worker). Dokci's image (`server/Dockerfile`) copies the build's inputs one by one: a new file or folder the webpack build reads goes there too, or the PR preview fails with `compose_apply_failed` (check with `docker build -f server/Dockerfile .`).
-   **Tests**: `tests/e2e/touch.e2e.mjs` (real CDP touches at 844x390 and 384x832, with a canary). Check layouts at 844x390, 360x740, 384x832, 1180x820, 820x1180 and a desktop size.

## ⚡ Quick Task Cheatsheet

### "Add a new Skill"
1.  **Define**: Add to `SKILLS` array in `js/skills.js`.
    -   Need an SVG icon in `ICONS` object.
    -   `apply(player)` function handles the stat change.
2.  **Mechanics**:
    -   **Simple Stat**: Just modify `player[stat]`.
    -   **Complex**: Logic usually lives in `js/entities/Player.js` or `js/entities/bullet-manager.js` (shots and hits).
3.  **Pause screen**: give the skill its line in the stats `js/ui-pause.js` computes.

## 🧪 Testing
-   **Never open a browser the owner can see** (no playwriter tab in their Chrome, no desktop app browser pane, no headed Playwright): they work at this PC meanwhile. Drive the game and take pictures headless, as the lab does: `launch()` in `tools/lab/node/browser.mjs` (playwright-core, headless Edge on the real GPU), against `npm run dev` or a build. The owner's own playtest at http://localhost:3000 is theirs to open.
-   **Custom Game Mode**: Use the "Custom Game" button on the start screen to test specific enemy interactions or skill builds immediately without playing 10 minutes.
-   **Frame rate and looks** (`npm run lab`, [tools/lab/AGENTS.md](tools/lab/AGENTS.md)): headless, on the real GPU, the lab's own clock. `lab perf --ab --canary` for ms per frame against main (late waves, hundreds of enemies); `lab look --canary` for pictures and the cut-away and shadow checks. Never measure in the desktop app's browser pane.

## 📸 Pull requests and screenshots
-   **Work done means a PR**: when a task is finished, commit, push and open a pull request ready for review (not a draft) without being asked, then watch its CI and fix every failing check until all pass.
-   **Before and after go side by side, one row per case**: a table with the columns Case | Before | After, each row a case (a screen size, a state, a feature) with a short description in its Case cell, the before taken from `main` (the lab's `buildMain` in `tools/lab/node/sides.mjs`) or the reported screenshot, and the after from the branch, cropped the same. Never before above after. A case with no before (a new state) says so in its Before cell.
-   **Attach PR screenshots with `gh pr create --attach` or `gh pr edit --attach`; never push them to a branch** (no `pr-N-screenshots` branches). Write the body with Markdown image references to the local files, for example `![Pause, after](./pause-after.png)`, and pass each file as `--attach ./pause-after.png`. gh uploads each file and points the reference at the upload.
-   gh rewrites Markdown `![alt](./file.png)` references only, not HTML `<img src>`. For a sized image, upload first, then put the uploaded `https://github.com/user-attachments/assets/...` URL into the `<img>`.
-   Keep attached files in the body file's own folder with flat names (`before-pause.png`, not `before/pause.png`): gh on Windows rejects paths in subfolders.
-   After uploading, count the `user-attachments` links against the files you sent: a file can be skipped without an error.

## ⏱️ Long-running jobs (Codex, lab runs, builds)
-   **Estimate the run time before starting** any job you leave running in the background (a `codex exec` review is about 5-15 minutes, a `lab perf --ab` about 1.5 minutes a biome, a `lab look` under 30 s), and say the estimate when you start it.
-   **Check on it periodically, and act as soon as it runs past the estimate**: look at its output file's last-modified time and tail, and whether its process is still alive. A job that finished but never reported, or one that hangs, is a bug of yours to fix, not something to wait out.
-   Run the job itself as the background command, so its exit is the notification. Never detach it (`( ... &)`) and then wait in a loop for a condition: a loop that checks the wrong thing (`tasklist | grep codex` also matches the CodexUsage tray app) never ends, and a finished Codex review once sat unread for 50 minutes.
