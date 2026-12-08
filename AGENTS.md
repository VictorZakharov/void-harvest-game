# Gemini Agent Onboarding & Context

## 🚀 Quick Start
**Read `CLAUDE.md` first.** It contains the complete architectural map, file responsibilities, and style guides.
This file serves as a **Speed Supplement** covering recent refactors, critical specific logic, and "gotchas".

**Publishing a game to Cassette** (this one or another): [docs/cassette-publishing.md](docs/cassette-publishing.md).

**Keep every AGENTS.md under 60,000 characters** (each agent's session loads it whole): a PR that changes one runs the `AGENTS.md size` check (`.github/workflows/agents-md-size.yml`), the only check a markdown-only PR runs. Move what doesn't fit into a note under `docs/` and link it in a line.

**Every code PR runs the smoke tests** (`.github/workflows/smoke-tests.yml`: `npm run test:ci`, the unit and build tests); the browser tests (`npm run test:e2e`) are still yours to run before a PR.

**CI logic lives in scripts, never in workflow YAML.** A check is a script under `scripts/` that exports its functions and runs as `node scripts/<name>.mjs`, with a unit test in `tests/unit/` (so `npm test` covers it) that includes a canary: an input the check must fail. The workflow only checks out, sets up Node, runs the test, then the script; its `paths` include the script and its test, so a change to the check runs it. Example: `scripts/check-agents-md.mjs` and `tests/unit/checkAgentsMd.test.mjs`.

## 🛠️ Recent Architecture Changes (Dec 2025)

### 1. Pause Screen Refactor
The Pause Screen logic has been extracted from the generic modals file to improve maintainability.
- **Logic**: `js/ui-pause.js` (Exports `showPauseScreen`, `resumeGame`)
- **Styles**: `styles/_pause.scss` (Imports into `main.scss`)
- **Entry**: `js/ui.js` imports these functions directly.

**Key Feature**: "Fancy Tooltips" in the pause screen calculate *exact* current stats (Base + Bonus) dynamically.

### 2. File Map Updates
| Feature | Logic File | Style File | Notes |
| :--- | :--- | :--- | :--- |
| **HUD** | `js/ui-hud.js` | `styles/_hud.scss` | Real-time bars, active skills |
| **Pause** | `js/ui-pause.js` | `styles/_pause.scss` | *New!* Grid stats, fancy tooltips |
| **Level Up** | `js/ui-levelup.js` | `styles/_skills.scss` | Skill selection cards |
| **Game Over** | `js/ui-gameover.js` | `styles/_modals.scss` | End stats |
| **Settings** | `js/ui-custom.js` | `styles/_custom-game.scss` | Custom run config |
| **Input** | `js/input.js` | N/A | Tracks manual freeze keys |

### 3. Smart Spawning & Pause Logic
- **Spawning**: `game.js` uses **geometric interval subtraction** (not retries) to guarantee valid spawn points.
  - Subtracts "dark" or "off-map" angles from the full circle.
  - GUARANTEES 100% valid spawns with O(1) cost.
- **Quick Freeze**: Spacebar triggers `manualFreeze` mode.
  - **Inputs held during freeze** are ignored to prevent accidental unpausing.
  - **New inputs** (pressed after freeze) trigger instant resume.

## ⚖️ Critical Game Logic (DO NOT BREAK)

### 💀 Damage Scaling (Compounding vs Additive)
**Rule**: Player damage MUST scale **multiplicatively (compounding)**.
- **Code**: `player.damage *= 1.2;` (in `js/skills.js`)
- **Math**:
    - **Enemy HP**: accelerate linearly (+10% -> +15% -> +25% per wave). Wave 30 ≈ **5.15x Base HP**.
    - **Additive Dmg**: `1 + (0.2 * 10)` = 3.0x (Player loses).
    - **Compounding Dmg**: `1.2 ^ 10` = 6.2x (Player keeps up).
- **Context**: If you change this to additive, the game becomes mathematically impossible past Wave 25.

### ❄️ Status Effects (Ice)
- **Stacking**: Ice slows stack exclusively.
- **Visuals**: `game.js/draw()` renders a blue vignette that grows with stacks.
- **Logic**: `player.slowEffects` array.

### 📱 Phones, tablets and the installable app
-   **Touch** (`js/ui/TouchControls.js`): a phone or tablet starts in touch mode (`body.touch`), and the mode follows the last input (a touch on; mouse movement or a key off, but typing in a text box stays touch). The left thumb moves (`input.stick`, analog in `Player.update`), the right thumb drags the light (the virtual mouse, `input.setPointerAt`) from where it is, kept relative to the way the player heads and centred on the player by default, and the game always fires by itself (with no enemy the player faces its heading: `input.touchAim`). Two fingers zoom and turn: on one half, or put down together anywhere. Local 2P is hidden on touch.
-   **Fit** (`js/ui/ScreenFit.js`): `--hud` zooms the in-run HUD (1 at 1280x720 and up, 0.55 on a phone); each menu zooms only as far as it must to fit; the guide and custom game (full-height menus that scroll inside) take the screen's scale. A desktop window is untouched: `tests/e2e/touch.e2e.mjs` checks it.
-   **Full screen** (`js/ui/AutoFullScreen.js`, after Last Stand's `autoFullScreen.ts`): asked at the first gesture (a mouse's press, a finger's lift, a key but Esc), desktop and phone alike, then a "Back to window" prompt for 10 s; Back is kept in the cookie `void-harvest-auto-full-screen` until the player goes full screen by hand (`[data-fullscreen]` controls: the pause menu's Fullscreen, the touch HUD's button). Never where the page can't (iPhone Safari, a frame without allowfullscreen), in fullscreen display mode, under `navigator.webdriver` or with `?fullscreen=0`; `?fullscreen=1` forces it for tests. In full screen Esc stays the game's: locked where the Keyboard Lock API exists, elsewhere leaving full screen unasked counts as Esc.
-   **Windowed phones**: a phone's browser bars leave 260-330 css px of height. The page uses `dvh` (100vh is the height with the bars hidden, which put the page's foot under them), the start screen has a short-screen layout (`max-height: 480px`), and the touch buttons sit under the minimap, in a row where a column won't fit above the XP bar (`TouchControls.layoutButtons`). Check 844x320, 740x300, 667x320 and 568x260 too.
-   **Upright**: menus play upright; a run waits behind the turn notice until the phone turns (`game.turnHold`, off line only: online the run goes on).
-   **PWA** (`scripts/pwa-plugin.js`, `js/ui/Pwa.js`, `pwa/`): the site's build only (not dev, not Cassette). `sw.js` precaches every built file but source maps; the page is network-first, so a deploy reaches players on their next load, with a "new version" toast for open pages. Test with `npm run build` and `node server/site.mjs --port <p> --public dist` (the dev server has no worker). Dokci's image (`server/Dockerfile`) copies the build's inputs one by one: a new file or folder the webpack build reads goes there too, or the PR preview fails with `compose_apply_failed` (check with `docker build -f server/Dockerfile .`).
-   **Tests**: `tests/e2e/touch.e2e.mjs` (real CDP touches at 844x390 and 384x832, with a canary). Check layouts at 844x390, 360x740, 384x832, 1180x820, 820x1180 and a desktop size.

## ⚡ Quick Task Cheatsheet

### "Add a new Skill"
1.  **Define**: Add to `SKILLS` array in `js/skills.js`.
    -   Need an SVG icon in `ICONS` object.
    -   `apply(player)` function handles the stat change.
2.  **Mechanics**:
    -   **Simple Stat**: Just modify `player[stat]`.
    -   **Complex**: Logic often lives in `js/entities.js` (Player class) or `js/game.js` (Bullet creation).
3.  **Tooltips**:
    -   Update `getSkillDetail` in `js/ui-pause.js` to show Fancy Stats for the new skill.

### "Adjust Balance"
-   **ALL** constants are in `js/constants.js`.
-   Do not hardcode numbers in `game.js`.

## 🧪 Testing
-   **Custom Game Mode**: Use the "Custom Game" button on the start screen to test specific enemy interactions or skill builds immediately without playing 10 minutes.
-   **Frame rate and looks** (`npm run lab`, [tools/lab/AGENTS.md](tools/lab/AGENTS.md)): headless, on the real GPU, the lab's own clock. `lab perf --ab --canary` for ms per frame against main (late waves, hundreds of enemies); `lab look --canary` for pictures and the cut-away and shadow checks. Never measure in the desktop app's browser pane.

## 📸 Pull requests and screenshots
-   **Attach PR screenshots with `gh pr create --attach` or `gh pr edit --attach`; never push them to a branch** (no `pr-N-screenshots` branches). Write the body with Markdown image references to the local files, for example `![Pause, after](./pause-after.png)`, and pass each file as `--attach ./pause-after.png`. gh uploads each file and points the reference at the upload.
-   gh rewrites Markdown `![alt](./file.png)` references only, not HTML `<img src>`. For a sized image, upload first, then put the uploaded `https://github.com/user-attachments/assets/...` URL into the `<img>`.
-   Keep attached files in the body file's own folder with flat names (`before-pause.png`, not `before/pause.png`): gh on Windows rejects paths in subfolders.
-   After uploading, count the `user-attachments` links against the files you sent: a file can be skipped without an error.

## ⏱️ Long-running jobs (Codex, lab runs, builds)
-   **Estimate the run time before starting** any job you leave running in the background (a `codex exec` review is about 5-15 minutes, a `lab perf --ab` about 1.5 minutes a biome, a `lab look` under 30 s), and say the estimate when you start it.
-   **Check on it periodically, and act as soon as it runs past the estimate**: look at its output file's last-modified time and tail, and whether its process is still alive. A job that finished but never reported, or one that hangs, is a bug of yours to fix, not something to wait out.
-   Run the job itself as the background command, so its exit is the notification. Never detach it (`( ... &)`) and then wait in a loop for a condition: a loop that checks the wrong thing (`tasklist | grep codex` also matches the CodexUsage tray app) never ends, and a finished Codex review once sat unread for 50 minutes.
