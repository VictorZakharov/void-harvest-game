# Publishing a browser game to Cassette: the playbook

How Void Harvest went from a repo to a store page on [Cassette](https://cassette.gg) on 2026-12-05, written so an agent
can do the same for another game. The game-specific record (slug, studio, what its build needs) is in
[CASSETTE.md](../CASSETTE.md); this page is the method and the traps.

**Cassette's own pages are the authority, and they change.** Each says to fetch it again right before acting on it.
Read them from the source, not from this summary:

| Page | For |
|---|---|
| https://cassette.gg/agents/guide.md | pairing an agent with a studio |
| https://cassette.gg/agents/publish-game.md | the whole flow: create, upload, the browser check, review, updates |
| https://cassette.gg/agents/metadata.md and `GET https://cassette.gg/v1/schema/game.json` | the store page and the content questions |
| https://cassette.gg/agents/box-art.md | what the box art must be |
| https://cassette.gg/agents/runtime-sdk.md | the SDK, saves, sign-in |
| https://cassette.gg/agents/multiplayer.md | rooms |

## What only the human decides

Ask, never guess. Each was asked of Victor for Void Harvest:

1. **The studio's name and @handle** (on the pairing page: the handle is public and permanent). Suggest one he
   already uses (`victorzakharov` was chosen).
2. **The price** (free or paid, and how much).
3. **What was made with AI**, per area: code, art, audio, music, voice, text, each `none`, `assisted` (a person made
   it with AI tools) or `generated`. Codex-painted box art is `generated` art.
4. **Content answers you can't settle from the code.** Answer the rest from the code and show them; when unsure
   between two answers, Cassette says to pick the stronger.
5. **Stage and self-score** (`released` / `early-access`…, 1-10 by the schema's rubric).
6. **Keep the box art?** Show it, at full size and at 150 px wide.

Before the first publish, tell the human, in these words: "By publishing you agree to the Developer Distribution
Agreement: https://cassette.gg/developers/terms". Show the age rating and the price that validation derives before
creating the game. The human approves the pairing, accepts terms and handles payouts; never sign in as them.

## 1. Make the build run in Cassette's frame

Games run in a sandboxed iframe (`allow-scripts allow-pointer-lock allow-modals`, no same-origin) under a strict
Content Security Policy. For Void Harvest (`npm run build:cassette`, `CassettePlugin` in `webpack.config.js`):

- **The SDK first:** `<script src="https://cassette.gg/sdk/v2-shim.js">` as the first script in `<head>`; start the
  game after `Cassette.ready` and call `Cassette.started()` once it is on screen (else players see 6 s of loading).
  The shim also carries `localStorage`, so saves become cloud saves (`progress: "cloud"`).
- **Nothing from another host.** The CSP blocks it. Void Harvest loaded Orbitron and Rajdhani from Google Fonts, which
  would have fallen back to Courier in the frame: the fonts are now bundled from `@fontsource` (OFL 1.1, latin
  subsets, `js/main.js`), with their licences in `THIRD_PARTY_NOTICES.md`. `tests/build/builds.test.mjs` fails if the
  Cassette build names any host but cassette.gg. Grep a new game's built `index.html`, CSS and JS for `http`.
- **Relative paths everywhere** (`game.js`, never `/game.js`), in code too (`fetch`, `import()`, `new Worker`).
- **No `window.open`, no `target="_blank"`, no outside sign-in buttons, no API keys in the files.**
- **Cassette's controls tab** sits top-right by default. Move it off the game's own UI with `cassette.json`:
  `{ "entry": "index.html", "player": { "handle": "top-left" } }` (Void Harvest's minimap is top-right).
- **Online play** comes from `players.modes` including `online-coop` (or `online-versus`) in the metadata; the game
  then gets Cassette's rooms from the SDK's client (`js/net/rooms.js`).

## 2. Pair with the studio

`POST https://cassette.gg/v1/agent-links` returns a short code, an approve URL and a `pollToken`. The human opens
Cassette's "Publish a game" page, enters the code, names the studio and clicks Connect. Poll
`POST /v1/agent-links/{code}/token` with `{"pollToken"}` every 3 s **in the background** while it answers `pending`
(the code lasts 30 minutes). The one answer with `agentKey` comes once: save the whole body to
`~/.cassette/studios/<handle>.json` (mode 600, outside the repo), print only the studio handle and id, and never print,
commit or log the key. Any other answer is final: show it and ask for a new code.

`scripts/cassette/api.mjs --studio <handle> …` then makes every authorised call: it trades the key for an hour's
access token on each run and never prints either.

## 3. Store pictures

Cassette lists a game only with: a **box** (2:3, at least 600×900, title as drawn lettering), an **icon** (square, at
least 512), and **at least 3 screenshots** (at least 1280×720, from the real game). They are files inside the build's
zip under `media/`, named by their paths in the metadata.

**Screenshots:** drive the real build with Playwright in headless Edge on the GPU
(`--enable-gpu --ignore-gpu-blocklist --use-angle=d3d11`) at 1920×1080. Stage a moment rather than wait for one:
start a run, ring the player with enemies through `window.game`, make the player unkillable (`armor = 1`: no damage, not fake health),
fire, then freeze with `game.timeDilation = 0` and capture. Hide only debug overlays (the FPS counter); everything
else on screen must be the real game. Void Harvest used a 2-player fight, a solo fight and the level-up choice.

**Box art:** a screenshot is refused, and a tall render of the game came out cluttered and letterboxed. What worked:

1. **Paint the scene with Codex** (`codex exec` image generation), with no text, from 3 real screenshots as
   references. Ask for two different designs and wait for the run to finish (a few minutes). Brief that worked:
   ```
   Generate 2 candidate pieces of box art for a browser game, using your image generation tool. Do not edit any file
   in this repository other than the 2 images below.
   The game is "<Title>", <one-line genre and premise>. The attached pictures are real screenshots of the game. Match
   their look, characters and colours: <the hero, its colour and shape>; <the enemies, their shapes and colours>;
   <the ground and light>. Stylised clean 3D look, soft cinematic lighting.
   Composition, for both: portrait 2:3, readable at 150 px wide; ONE strong subject, big, centred in the lower
   middle; around it a few enemies, smaller, no clutter; the top fifth a calm, dark, nearly empty band for a title;
   absolutely NO text, letters, numbers, logos, UI, frames or watermarks.
   1. `<dir>/box-a.png`: <design A>   2. `<dir>/box-b.png`: <a different design>
   Save each as PNG with the file name given. Look at each, also shrunk to 150 px wide: if it has any text, the hero
   is small, the scene is crowded or the top fifth is busy, make it again. Leave the image as the tool made it.
   ```
   Run it in the background, references attached with `-i` (at most 5), with TEMP/TMP pointed inside the workspace:
   `codex exec -c daybreak=false -C <repo> -s workspace-write -i shot1.png -i shot2.png -i shot3.png < brief.md`.
   (`-c daybreak=false`: the user's config turns on a feature the configured model refuses; the run fails at once
   without it.) Images come out about 1024×1536.
2. **Letter the title** with `scripts/cassette/box-title.mjs` in the game's own fonts: heavy weight, gradient face,
   thick outline, shadow, glow. Cassette wants the title in the top or bottom fifth, about four fifths of the width,
   capitals at least a tenth of the height. The tool prints `capShare` (must be at least 0.10). Wide display fonts
   can't reach a tenth on a long word: Void Harvest set VOID in Orbitron (its menu's font) and HARVEST in the narrower
   Rajdhani, at one capital height.
3. **Look at it twice**, full size and at 150 px wide: spelled right, every letter whole, nothing touching or cut
   off, the subject whole. Keep the background's own size; never upscale.

**Icon:** a square crop of the box background around the subject (Void Harvest: 720×720), with no text. Check it at
128, 64 and 32 px and move the crop until no stray limbs are cut at its edges.

## 4. The metadata

Fetch the schema, write `game.json` and validate it until `ok: true`:
`POST https://cassette.gg/v1/schema/game/validate` with `{"metadata": <document>}` (no key needed). It answers the
derived age rating and what the listing still lacks.

- **Every claim from the code, not from memory.** Void Harvest's first draft said "biomes: desert, snow and ice, and
  more"; `js/biomes.js` has exactly three. Upgrade names came from `js/skills.js`. Don't name tools or AI in the copy:
  that goes in `aiDisclosure`.
- **Content questions:** check the code for what each asks (death effects for `bloodGore`, chat for
  `interaction.chat`, outside hosts for `onlineServices`). Online co-op means `interaction.interacts: true` with
  `chat`, `multiplayer`, `playerContent` and a 20-500 character `moderation` statement.
- **Players, controls, devices:** from the code (`MAX_ONLINE_PLAYERS`, input handling). Don't claim phone or gamepad
  without testing them.

## 5. Create, upload, check, list

All through `scripts/cassette/api.mjs` (in Git Bash prefix `MSYS_NO_PATHCONV=1`):

1. **Create the game without media** (the pictures aren't in a build yet):
   `POST /games game.json --create --no-media`. The slug is permanent. The answer gives `shareUrl` and `dashboardUrl`.
2. **Zip** the build's files without source maps, plus `media/`, with `index.html` and `cassette.json` at the root.
   On Windows zip with PowerShell 7 (`pwsh`): Windows PowerShell 5's `Compress-Archive` (`powershell`, what Git Bash finds) writes the entries' paths with backslashes, and the upload is refused with `unsafe_path`. Elsewhere, any zip with forward slashes.
   Check the manifest first: `POST /v1/schema/cassette/validate` with the file as the body.
3. **Upload:** `POST /games/<slug>/builds @game.zip`. A small build is scanned before the answer: look for
   `"live": true` and the malware check `allow`.
4. **Check the live build in a browser** before going on (Cassette requires it): save Cassette's
   `cassette-check-build.mjs` from publish-game.md §4 into a scratch folder and run it against
   `https://cassette.gg/play/<slug>`. With only `playwright-core`, change its `import('playwright')` to
   `import('playwright-core')` and add `channel: 'msedge'` to its launch; print its error list before
   `browser.close()` and race the close against a 3 s timeout, because headless Edge can hang there and the result
   is lost. Look at its screenshot too.
   **Expect 4 errors that are Cassette's, not the game's:** its page loads a Cloudflare analytics beacon
   (`static.cloudflareinsights.com`) that its own CSP blocks, the CSP report it then posts to `/v1/csp-reports`
   answers 415, and `/cdn-cgi/rum` on the play host fails CORS. Errors from inside the game frame are the game's and
   must be zero.
5. **Name the pictures:** `PUT /games/<slug>/metadata game.json` with the `media` block. `listing.ready: true` sends
   it to review. `GET /games/<slug>/moderation` answering `held` with an open `inReview` entry is the normal queue.
   Until approval, the game plays only by its link.
6. **Tell the human** the store link (`https://cassette.gg/g/<slug>`, the only one to share), the dashboard link,
   and what wasn't tested: online rooms between two real Cassette accounts, and cloud saves, need a person signed in.

**Updates:** build, zip (no `media/` needed once approved), upload. **New store pictures:** put every page picture in the zip's `media/` at its live path, changed ones replaced; the upload sends the changed pictures to page review by itself (Void Harvest's build 13), while the approved ones stay up. An approved game's update goes live after the
scan with no review; a changed store page waits for review. Roll back with `POST /games/<slug>/builds/<n>/promote`.

**Keep the content answers true.** A build upload never touches the store page's copy or content answers, so an update that adds chat, player
content, an outside host or purchases leaves the page claiming the old answers. Change `contentRating` in the same
change: `GET /games/<slug>/metadata?view=both`, edit only those fields, `POST /v1/schema/game/validate` (it shows the
derived age rating), then `PUT /games/<slug>/metadata`. The answer says `pendingReview`; the approved page stays live
until a reviewer passes the change, and `view=both` shows `live` beside `pending`.

## Checking how the game is doing

All reads, through `scripts/cassette/api.mjs --studio <handle> GET <path>` (nothing here changes the game):

| Path | Gives |
|---|---|
| `/games/<slug>/moderation` | `moderation`, `visibility`, `liveBuildId`, `inReview` (open store-page reviews), `actionRequired` |
| `/games/<slug>/builds`, `/games/<slug>/history` | every build with its scan checks and which is live; what changed the page, when, and what is `held` for review |
| `/dev/games/<slug>/analytics?range=30d` | plays, players, views, session length, retention, breakdowns by day, device, country, source |
| `/dev/games/<slug>/events?range=30d` | the game's own `Cassette.track` events |
| `/dev/games/<slug>/bug-reports?status=all` | what players reported with the bug key (the `read`, `fix` and `dismiss` moves change state; the list doesn't) |
| `/dev/games/<slug>/health?range=30d`, `/health/issues`, `/health/sessions` | crash-free rate, frame times per build, inferred crash issues, single sessions |
| `/studios/<handle>/overview`, `/studios/<handle>/earnings` | money, and payout setup |

Public, no key: `https://cassette.gg/v1/games/<slug>/leaderboards`, `/achievements` (with unlock counts),
`https://cassette.gg/v1/player-reviews?subject=g:<gameId>` (reviews), and the store page's Markdown twin
`https://cassette.gg/g/<slug>.md`.

Read the numbers with these in mind:
- **A row needs 5 players.** Countries, sources, retention and custom events stay hidden until 5 different players are
  behind them, so a new game shows almost nothing.
- **Your own checks are in the numbers.** Every live browser check (§5, step 4) and test play is a play, a player and a
  health session, and a headless browser closed by a script ends as a "vanished" crash. Void Harvest's first two days:
  27 of 33 health sessions were headless Edge at 800×600 on one PC, and the whole 72.7% crash-free rate and both open
  issues came from them. Before believing a crash rate, group `/health/sessions` by `browser`, `screen` and `gpu`.
  From the first build that has the marker (`js/automation.js`), a session from an automated browser
  (`navigator.webdriver` is true: headless Playwright, the live checks, test plays driven by a script) carries the frame-rate
  section `auto`, so `/dev/games/<slug>/health/perf?by=section` and `/dev/games/<slug>/health/sessions?section=auto`
  set those sessions apart. They are only marked, not left out: the totals, the crash-free rate and the issues still
  include them. Earlier builds, and the owner's own playtests in a normal browser, carry the wave names (`menu`,
  `solo.wave-N`, `coop.wave-N`; after build 29 `high.solo.wave-1-3`, `low.levelup` and so on), unmarked.
- **Not available from the API:** wishlist, library and follower counts, who the players are, room activity.

## Traps hit on the way

| Trap | Fix |
|---|---|
| Git Bash rewrote `/games` into `C:/Program Files/Git/games`, and the call answered Cassette's HTML 404 | `MSYS_NO_PATHCONV=1` |
| Git Bash heredocs halve backslashes, breaking regexes and `\'` in scripts written through them | write scripts with a file-writing tool, not a heredoc |
| The title was measured before its font loaded, so it ran off both edges | `document.fonts.load()` each font before measuring (box-title.mjs does) |
| Headless Edge hung on `browser.close()`, losing the result | print first, race the close against a timeout |
| Codex failed at once: "Daybreak is unavailable for model …" | `codex exec -c daybreak=false` |
