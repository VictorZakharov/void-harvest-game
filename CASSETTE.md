# Void Harvest on Cassette (online co-op)

[Cassette](https://cassette.gg) hosts browser games and gives them rooms for online multiplayer. The Cassette build of Void Harvest adds **online co-op for up to 4 players**. The same online co-op also runs **without Cassette**, on the game's own server deployed by Dokci (see *The game's own server on Dokci*), at https://vh.wellscoped.dev/.

## Builds

| Command | Output | What it is |
| --- | --- | --- |
| `npm run build` | `dist/` | The site's build, which the game's own server (`server/`) serves on Dokci. No Cassette SDK. The **Online** button uses `RelayRooms`: rooms over a WebSocket to the page's own host at `/rooms`. `npm run serve` builds it and serves it with the relay at `http://localhost:8787`. |
| `npm run build:cassette` | `dist-cassette/` | Cassette build. The SDK script is the first script in `<head>`, `cassette.json` sits next to `index.html`, and the **Online** button uses Cassette rooms. |
| `npm run dev` | memory | Dev server. The **Online** button uses `LocalRooms`, which links browser tabs on the same machine, so online co-op can be tested without Cassette. |
| `npm run dev:cassette` | memory | Dev server with the Cassette build flags. Only useful inside Cassette's own player. |

The build flags are webpack `DefinePlugin` constants: `__CASSETTE__` (from `--env cassette`), `__RELAY_ROOMS__` (the site's production build) and `__LOCAL_ROOMS__` (dev server). `js/net/rooms.js` picks the rooms service from them.

Wherever rooms go over a relay, the **Online** button shows only while that relay is up. `RelayRooms.probe()` reads the relay's `/health`, which grants CORS to the same pages its rooms admit. The menu asks right away, then every 30 s while the relay is up, or after 10 s doubling to 60 s while it is down. It doesn't ask during a run or while the lobby is open.

## Testing online co-op locally

1. `npm run dev`
2. Open `http://localhost:3000/?name=Host` in one tab and `http://localhost:3000/?name=Guest` in another (up to 4 tabs). `?name=` sets the default player name; the lobby's **Your name** field changes it.
3. In one tab: **Online** (globe button on the start screen) → **Create Room**. In the others: type the 5-letter code → **Join**, or open the invite link (it carries `?room=`).
4. The host presses **Start Run**.

A hidden or slow tab keeps playing (see *Steady steps* below), but side-by-side windows are easier to watch.

To try a bad connection, add `&ping=200&jitter=60` to every tab's URL (`&seed=` makes the jitter repeatable). The local rooms then hold each message back by half the ping plus up to the jitter, in order, as a real relay would.

### Automated tests

- `npm test`: unit tests (wire format, local rooms and the slow link, level-up rounds, the playout timeline) and the relay's (`server/test/`: who may say what in a room, and `RelayRooms` against the real server over real sockets: four players, drops, quick match, origins, static files).
- `npm run test:e2e`: real games in headless Edge (`playwright-core`, `channel: 'msedge'`; set `E2E_BROWSER=chrome` for Chrome). Each player's game runs in an iframe (the development build, served by `tests/e2e/run.mjs`, which runs the files side by side); one fake clock steps them all, so runs are repeatable and never wait on real frames. A run is the same every time, number for number: the clock is taken before the host presses Start, each game's `Math.random` is seeded (a second, unseeded stream serves work on the browser's clock, such as the music's timer), each frame waits for every message in flight (local rooms and the relay) and hands them over in the order they were sent (`harness.browser.js`). Covers the lobby, version mismatch, movement, enemy agreement and drift at 200 ms ping (and a lone walking enemy sitting where the host has it, from its first frame), hits/dodges/contact/enemy shots judged on each player's screen, hidden and 2 fps tabs, level-up rounds, ESC, revive, game over and a second run, leaving, bandwidth, and single player / local 2P unchanged. Most checks have a canary: the same test with the fix taken away must fail.
- Chat: `tests/unit/chat.test.mjs` (cleaning, the burst, `ChatLog`), `server/test/rooms.test.mjs` (what the relay passes and drops), and in `coop-lobby.e2e.mjs` games talking in the lobby (cleaned, text not markup, cut to 200, a flood held to 5 on every screen, keys kept from the game), over a Cassette-style `room.chat`, at a level-up round (Enter, send, Esc), and none mid-fight; `relay.e2e.mjs` chats over the real relay, which drops a flood itself.
- `npm run test:e2e` also runs `relay.e2e.mjs`: the site's production build served by the real relay, four games over real WebSockets (lobby, start, movement, bytes on the wire with the relay's headers, the host's connection dropping).
- `node tests/lab/startup-hitches.mjs [--players 2] [--solo] [--seconds 20] [--menu 4]` (after `npm run build`): a lab, not a test. It plays the site's build on the real GPU, two or more players as pages of one browser, and prints every frame over 50 ms in the run's first seconds, with what it coincided with: shader programs compiled (and for which material), textures and geometries made, level-ups. It ends with the GPU's counts, which show leaks. `--menu S` waits in the menu first, as a player would: the menu readies the run (every biome's ground maps, the warm-up's samples, the level badge's pop, the level-up dust), and pressing Start at once skips that. `--dist DIR` plays another build (e.g. one of `origin/main`, for an A/B). Use `--bar 10` to see every missed frame at 144 Hz (13.9 ms is one), and run it more than once: other load on the PC brings bursts of 20 ms frames lasting seconds, in any build.
- `npm run test:build`: the two production builds (Cassette's loads the SDK first, ships its manifest and its fonts, and asks no other host for anything; the site's has no SDK and uses the relay at its own host).
- `npm run test:all`: all three.

## The game's own server on Dokci

Dokci (the owner's deploy service, as for Last Stand) builds `server/Dockerfile` and runs `server/compose.yaml` (`.dokci/project.yaml`):

- **Production**: `https://vh.wellscoped.dev/` on every push to `main`.
- **PR previews**: `https://pr-N.vh.wellscoped.dev/` for each open PR, with a relay of their own. Dokci reads the preview policy from `main`.

One container (`node:24-alpine`, about 20 MiB of memory) serves the site's build and relays its rooms at `/rooms` (`server/relay.mjs`; the room rules are `server/rooms.mjs`, and files are served by `server/site.mjs`). The relay doesn't run the game: the host's game seats players and sends rosters, exactly as over `LocalRooms`. The relay stamps who each message is from, lets only the host send rosters, answers quick-match probes, and leaves a dropped connection's rooms for it. Frames are a small JSON header plus the message's raw bytes (`js/net/relayFrame.mjs`), so the relay adds about 1 KB/s to the host's 7 KB/s. Only pages of its own host (or `ORIGINS`) may open rooms. Each connection is held to 120 frames a second and 64 KiB a frame; a game sends 14-22 a second in a heavy fight, and `/health` counts any frame dropped over the rate (`dropped`, which should stay 0).

A deploy restarts the relay, and every room on it ends ("the host left"). The page can use another relay with `?server=wss://host/rooms`.

Run it locally like this: `npm run serve` and open `http://localhost:8787/?name=A` in 2-4 tabs. Or use the image: `docker build -f server/Dockerfile -t vh-online .` then `docker run -p 8788:8080 vh-online`.

## Deploying to Cassette

You need a Cassette developer account. Publishing goes through Cassette's publishing API: the MCP server at `https://cassette.gg/mcp/publish` (an agent can drive it), or plain HTTPS at `https://cassette.gg/v1`.

**Publishing this or another game:** follow [docs/cassette-publishing.md](docs/cassette-publishing.md), the playbook from Void Harvest's first release: what the human decides, making a build run in Cassette's frame, pairing, store pictures (Codex box art and `scripts/cassette/box-title.mjs` lettering), metadata, the browser check and its expected Cassette-side errors. `scripts/cassette/api.mjs` makes the authorised API calls.

**Published** (2026-12-05): slug `void-harvest`, studio `victorzakharov`, free, rated 7+. Store page: https://cassette.gg/g/void-harvest. The listing passed review the same day (about 2 h 15 min after it was submitted with its store media). Builds 2-10 followed on 2026-12-06, each live once its scan passed, with no review. Build 11 went live on 2026-12-07, and build 12 the same day from main `9427c8b` (the minimap that paints each biome's ground). Build 13 (2026-12-07) is the same code with new store screenshots: the five gameplay pictures retaken in the current biomes (Wasteland, Plains co-op, Tundra, the level-up choice and touch play in a sandstorm), sent under `media/` at the same paths as the live ones. Uploading a build that holds every page picture at its path sends the changed ones to page review by itself (`GET /games/void-harvest/moderation` shows an open `metadata` entry); the approved pictures stay up until a reviewer passes them. Build 14 (2026-12-08, main `4b6b8c2`) cut the run-start stall (PR #43): live once its checks passed, with no review. Build 15 (2026-12-08, main `c27735b`) spread the rest of the run's start over the loading screen and made the bloom's targets there (PR #44). Build 24 (2026-12-10, main `3a57465`) brought new store pictures in place of ones that still showed the old stick figures: Plains co-op (`gameplay-coop-plains.png`), touch play in a sandstorm (`touch-sandstorm.png`), the guide's enemies (`guide-enemies.png`), custom game (`custom-game.png`) and the co-op lobby with its Upgrades button (`coop-lobby.png`); the other three and the box and icon went unchanged at their paths. The build went live once its checks passed, and the pictures went to page review. Build 25 (2026-12-10, main `616bb81`) stacks the partner arrows on a shared edge and gives each downed teammate a call in their colour (PR #72); its zip carries build 24's `media/` unchanged, so the page saw no new review. Build 26 (2026-12-12, main `7145290`) ends the stall at the run's first XP (PR #74), with build 25's `media/` unchanged. Build 27 (2026-12-12, main `14e4585`) adds the start screen's What's new list (PR #76), with build 26's `media/` unchanged. A change to the store page after approval (copy, pictures, content answers) waits in review while the approved page stays live.

What Cassette's frame needs from the build, and where the build provides it:
- **No outside hosts.** The frame's CSP allows only Cassette's, so the fonts (Orbitron, Rajdhani) are bundled from `@fontsource` (`js/main.js`) instead of loaded from Google Fonts. `tests/build/builds.test.mjs` fails if the Cassette build asks any other host for anything.
- **Cassette's controls tab** goes top-left (`player.handle` in the manifest, `webpack.config.js`); its default, top-right, covers the minimap.
- When you check `https://cassette.gg/play/void-harvest` with Cassette's build-check script, expect errors from Cassette's own page that aren't the game's: its Cloudflare analytics beacon (`static.cloudflareinsights.com`, `/cdn-cgi/rum`) is blocked by its own CSP and CORS, and the CSP report that follows answers 415. Errors from inside the game frame are the game's.

### First release

1. **Build and zip.**
   ```powershell
   npm run build:cassette
   Compress-Archive -Path dist-cassette\* -DestinationPath void-harvest-cassette.zip -Force
   ```
   The zip must have `index.html` and `cassette.json` at its root (zip the folder's contents, not the folder). Source maps can be left out to save space. Run it in PowerShell 7 (`pwsh`), not Windows PowerShell 5 (`powershell`): 5 writes backslashes into the entries' paths and the upload is refused with `unsafe_path`.

2. **Pair and get a token.** Pair an agent link from your Cassette developer dashboard, then exchange it for an API token (`POST /v1/auth/token`). Keep the token out of the repo.

3. **Write the game metadata** and validate it against `https://cassette.gg/v1/schema/game.json`. The important fields:
   - title `Void Harvest`, a short description, genre/tags (twin-stick shooter, roguelite)
   - players: 1-4, and `players.modes` must include **`online-coop`** (this is what turns on rooms for the game)
   - controls: keyboard and mouse
   - content rating answers

4. **Create the game:** `POST /v1/games` with the metadata. The response gives the game's slug.

5. **Upload the build:** `POST /v1/games/{slug}/builds` with the zip. Cassette runs a malware scan first; poll the build until the scan passes.

6. **Check it in the browser** at `https://cassette.gg/play/{slug}`:
   - the game loads with no console errors
   - **Online** → **Create Room** works, and a second account (or a friend) can join with the code or invite link
   - a run starts for both, level-up picks show for everyone, and game over returns to the room

7. **Add store media.** The pictures are files inside the build's zip, under `media/`, named by their paths in the metadata's `media` block; then `PUT /v1/games/{slug}/metadata` with that block sends the page to review:
   - box art, 2:3, at least 600×900, with the title as drawn lettering (capitals at least a tenth of the height, so it reads at 150 px wide)
   - icon, square, at least 512×512
   - at least 3 screenshots, at least 1280×720, from the real game

8. **Share** the `shareUrl` from the game record (`https://cassette.gg/g/{slug}`).

### Updates

Run `npm run build:cassette`, zip again, and upload a new build (step 5). It goes live once its scan passes; on an approved game an update needs no review, and the store page keeps its media from the build it was approved with, so an update's zip doesn't need `media/`. To roll back, promote an earlier build: `POST /v1/games/{slug}/builds/{n}/promote`.

**The store page's content answers must follow the build.** An update that changes what players can do with each other (chat, player-made content, a new outside host, purchases) also changes `contentRating` in the metadata, and uploading a build doesn't touch it: the page said "no chat" for a day after party chat shipped (PR #30). `GET /games/void-harvest/metadata`, change the fields, check with `POST /v1/schema/game/validate`, `PUT` it back (see *Checking how the game is doing* in [docs/cassette-publishing.md](docs/cassette-publishing.md)). Chat is declared as `interaction.chat: true`, with a `moderation` statement that names Cassette's own filter, block and report.

When the snapshot format or message set changes in a way old clients can't read (4: the lobby's Ready and chat), raise `PROTOCOL_VERSION` in `js/net/NetSession.js`. Players on different versions then see "That room runs a different version of the game" instead of a broken run.

## Leaderboards, trophies, events and sections

`js/cassette/CassetteProgress.js` uses the rest of Cassette's runtime ([runtime-sdk.md §4](https://cassette.gg/agents/runtime-sdk.md)); outside the Cassette build it does nothing.

- **Declared once** in `js/cassette/progress.json`, which `webpack.config.js` copies into `cassette.json`. Check a change with `POST https://cassette.gg/v1/schema/cassette/validate` before uploading. Ids are permanent and a board's `order` can't change once it has scores.
- **Boards**: `kills-solo` and `kills-coop` (kills in a run, 0-1000: one enemy spawns per spawn tick, about 890 at most in 10 minutes) and `survival` (`time-ms`, up to the full 10 minutes). Each run posts its board's kills and its time, with the biome and how it ended as `meta`. The bounds are the only check Cassette makes, so keep them tight; `js/cassette/results.js` holds the same bounds and a unit test keeps them equal.
- **Trophies** (28, easy to very hard, so a new player earns some in the first runs and a veteran has goals left):
  - *Easy:* a first run started (*Into the Void*, the base of each trophy's share), wave 3, 100 kills, level 10, a souls upgrade bought (*Soul Trader*), a storm lived through (*Weathered*).
  - *Medium:* wave 10 and 25, 500 kills, a skill at its top level, all 10 minutes, a win per biome, a revive, a co-op win, *Close Call* (under 10% health, alive at the next wave).
  - *Hard:* 800 kills (*Grim Reaper*; about 890 is a run's most), three skills at their top in one run (*Grandmaster*), a win in every biome (*Void Conqueror*, read from `achievements.list()` and the kept ones), every upgrade at its top (*Fully Awakened*), 5 revives in a run (*Field Medic*), a win online with four (*Full Squad*).
  - *Hidden:* *Untouchable* (wave 5 with no hit), *Ghost* (wave 10 with no hit), *Glass Cannon* (a win with no Health, Armor, Regeneration or Shield picked), *Self-Made* (a win with no upgrades bought), *Deep Freeze* (held still by ice, its slows adding up to 100%, for 2 seconds, then alive at the next wave or a win).
  - Earned during the run (`tick()`, `onSkillPicked`, `onRevive`): each once a run, with a short card under the HUD; at the end (`runResults` in `js/cassette/results.js`): the wave, kill and win trophies; at the menu (`onUpgrades`, at load and after each purchase): the two upgrade trophies. The game-over panel lists the run's new ones. Cassette has no progress counts, so every trophy is one run's deed or read from what is held.
- **Trophies screen** (`js/ui/Trophies.js`, `js/cassette/trophies.js`, icons in `js/ui/trophyIcons.js`): the start screen's Trophies button lists every trophy by tier (`TIERS`) from `achievements.list()`: held ones in gold with the day earned, kept ones as *Sign in to send*, each with the share of players who hold it ("12% of players", as Steam shows it); hidden ones stay a lock until earned. Cassette gives each trophy's count of holders but no total, so the share is of Into the Void's holders (`first-run`, earned by starting a run), or of the largest count when that is higher (`playerBase`). `tests/e2e/cassette-trophies.e2e.mjs`.
- **Trophies off Cassette** (the site, dev): the same trophies, earned the same way, kept in this browser (`vh_trophies`, `js/cassette/localTrophies.js`); the screen shows them with no shares, and the game-over panel lists the run's new ones with no board. `tests/e2e/trophies-site.e2e.mjs`.
- **Custom games and training** earn nothing (their skills and spawns are picked by hand); they are still counted in analytics.
- **Signed out or refused**: what Cassette didn't take is kept in storage (`vh_cassette_pending`, a board's best and each trophy once) and sent when the player signs in (the panel's *Sign in to post it*) or after the next run.
- **Game-over panel** (`fillCassettePanel` in `js/ui-gameover.js`): the run's board, top three, the player's rank and best. A player without a `@username` shows as "player" and the last four characters of their id.
- **Analytics events** (no player names or ids):
  - `run_start` (biome, mode, custom, training) and `skill_pick` (skill, level);
  - `wave_2` to `wave_40`, each once as a run reaches that wave (biome, mode, custom): one name a wave, so a Cassette funnel (`@play`, `run_start`, `wave_2`, `wave_5`, …) shows how far runs get;
  - `run_end` for a death or a win, and `run_quit` for a run left before either, with `reason` `menu` or `restart` (the pause menu), `closed` (the tab closed or hidden for good: `pagehide`) or `other` (a new run begun while one was on). Both carry the run so far: wave, kills, level, seconds, biome, mode, custom; `run_end` adds victory and cause.
  - A script's browser adds `auto: true` to every event, so the owner's own checks can be set apart in an event's per-property breakdown (`GET /dev/games/void-harvest/events/<name>`).
  - Cassette lists an event only once 5 different players have sent it (`fewPlayers` in `/dev/games/void-harvest/events` counts the ones held back), and a funnel step under 5 players shows no number.
- **Sections**: `menu`, then `solo.wave-N` or `coop.wave-N`, so Cassette's frame rates can be read by wave. A browser driven by a script (`navigator.webdriver`: Playwright, Puppeteer, the live checks after an upload) reports the one name `auto` for its whole session instead, so the owner's own headless runs can be told from players' in Cassette's health reports (`isAutomated` in `js/automation.js`, `reportedSection` in `js/cassette/results.js`). It is one fixed name and never a prefix or suffix on the wave names, because Cassette keeps 50 section names a day and 30 a play. Only the section name changes: the run, its scores and its trophies are the same, and a player's browser reports exactly what it did before. `tests/e2e/cassette.e2e.mjs` pages play as a person's browser (webdriver forced to false) unless a test asks to be `automated`.
- **Bug reports**: Cassette's bug key adds the run's state (mode, biome, weather, wave, time, kills, live enemies, level, health, skills, speed, touch, fps).

The real SDK answers `null` outside Cassette's frame, so `tests/e2e/cassette.e2e.mjs` runs the Cassette build against a stand-in SDK. Live, only an uploaded build exercises the boards. Scores sent while testing an unlisted build are real entries.

## How online play works

Code: `js/net/`, the lobby in `js/ui-online.js`, styles in `styles/_online.scss`.

- **Host-authoritative world.** The room's host simulates everything, exactly as in single player: enemies, bullets, damage, XP, pickups, waves. Each other player (a peer) moves and aims only their own character and reports it 15 times a second.
- **What touches you is judged on your screen** (ported from Last Stand). Your game decides which of your shots hit which enemy (and whether they froze it), which enemy ran into you, and which enemy shot struck you or was deflected. It shows them at once and sends them to the host on your next report (`EV_*` in `js/net/protocol.js`); the host applies them. So a hit that landed on your screen always counts, and a dodge that worked on your screen never hurts, at any ping. The host fires teammates' guns only as pictures and skips its own collision checks for them.
- **Bandwidth.** The host sends about 7.5 KB/s even with hundreds of enemies, and each peer about 2.5 KB/s while firing (Cassette's relay allows ~57 KB/s per player and drops a connection after 5 seconds over it). To get there (`js/net/protocol.js`):
  - Peers run the enemies' movement AI themselves; it only depends on player positions. The host sends each enemy once when it spawns, then small corrections (7 bytes each) as its byte budget allows: enemies just hit or frozen first, then the stalest, with enemies near a player refreshed 4 times as often.
  - Nobody sends player bullets. Every game fires each player's gun from their aim and trigger state; only the shooter's own game judges its hits.
  - A peer's report is 19 bytes plus 3 per event (a hit, a contact, a shot taken).
  - Snapshots go out 10 times a second, with positions quantized to 1/8 unit. A 2 Hz JSON heartbeat carries the clock, wave, kills and weather.
- **Peers** replay enemy shots and pickups from spawn events and blend enemy corrections in smoothly. Each snapshot is led on by its own age: the quickest trip measured (half the quickest round trip; the first 8 pings go out every 250 ms, then every 2 s) plus how much later than the quickest snapshot it came, from the host clock it carries. A new enemy is led on the same way, toward the player it chases. Leading by a smoothed half round trip, as at first, left every moving enemy a steady 10-25 units behind the host's. Deaths and health come from the host.
- **Teammates move smoothly** (`js/net/timeline.js`, from Last Stand). Every report carries its sender's clock; each teammate's reports form a track read between them along their velocities, carried on briefly past the last one, and eased (never jumped) onto a late report. Unlike Last Stand, the copy is read at the freshest report's time rather than a little behind it, because here the enemies' AI chases player positions on every screen: a teammate shown 100-150 ms late pulled nearby enemies 20-30 units apart between screens.
- **Steady steps** (`js/net/steadySteps.js`, from Last Stand). While a run is online a worker timer ticks 30 times a second; when no frame has been drawn for 50 ms (a hidden tab, a very slow machine), the game steps its logic without drawing. So a hidden host keeps the world going, and a peer drawing at 2 fps still reports 15 times a second. (A worker, because browsers slow a hidden page's own timers to once a second.)
- **Teammates' torches** light your world but cast no shadows: four shadow-mapped spot lights would be four extra scene passes every frame.
- **Shared cursor lights** (`LightingManager.updateTeammates`). Every report and snapshot row carries the player's cursor light as an offset from them (two 16-bit numbers), and each screen draws every teammate's cursor light where it shines on their screen, scaled by their own Light Radius and tinted toward their colour (`LIGHT_TINT`, yours too). The pool of teammate spot lights is built at run start, before the shader warm-up, since adding a light mid-run recompiles every shader; an absent teammate's light is dimmed to 0, never removed. Since each teammate's lights change every program, the lobby compiles the run's programs for its current player count in the background (`prewarmTeammates`): without it the run started with ~1 s of black screen (more on a cold shader cache) instead of solo's ~0.4 s.
- **Shared sight** (`js/visibility.js`). Enemies, their health bars and their minimap dots show inside your cursor light or any teammate's cursor light. Each player keeps their own radius: Light Radius picks are not pooled.
- **Colours.** The swatch beside **Your name** picks your colour (kept in `metaProgress.onlineColor`); it rides on the lobby hello (`hi.color`, only `#rrggbb` accepted) and shows on the roster. Unset, a player gets their seat's colour.
- **The lobby** (`#online-room`, `js/ui-online.js`, `styles/_online.scss`). Your name and colour on top; then the three ways in (Create Room, Quick Match, a friend's code); in a room, the code bar (Copy, Invite, players n/4), a card a seat (seat badge and edge in the player's colour, You, Host / Ready / Not ready / Reconnecting) beside the party chat, and Ready (guests) / Start Run (host) / Leave Room. The host can start once every guest has pressed Ready (`hi.ready`); the line under the buttons says who it waits for. On touch the controls line names the thumbs, not the mouse. Below 720 css px wide it is one column; below 500 tall it tightens so `ScreenFit` zooms it less.
- **Chat** (after Last Stand's `src/net/chat.ts`): `js/net/chatRules.mjs` (the rules, shared with the relay), `js/net/chat.js` (`ChatLog`), `js/ui/ChatPanel.js` (`styles/_chat.scss`). In the lobby it is a column of its own, always open; at a level-up round (the world paused for everyone) it sits in the bottom left corner, the newest 4 lines, Enter opening the box (on touch, a Chat button: Last Stand's, no button with a keyboard), Enter sending, Esc shutting it without pausing; mid-fight it is hidden, shut and blurred, and `NetSession.say` refuses (`chatAllowed`). The field keeps every key to itself (and `InputHandler` ignores keys typed in text fields), and the keys held as it takes the focus are let go. Rules: a line is cleaned (no control or format characters, spaces one, at most 200 whole characters), never markup, and each player is held to 5 lines in 5 s by the game that sends it and again by every game that hears it (a teammate's game is someone else's code); the newest 50 are kept; "X joined / left the room" notes; leaving clears it. Transport: on Cassette, Cassette's own chat (`room.chat(text)` and the room's `chat` event, which Cassette filters, with block and report in its own menus; it takes one a second, so the game holds its own lines a second apart, and its `bad_chat` / `rate` errors become notes); over `RelayRooms` and `LocalRooms`, a room message `{ t: 'chat', text }`. The relay passes a chat line only to the whole room, as text no longer than 1600 characters, within 5 in 5 s a connection, and forwards nothing but its text (`/health` counts the rest in `chatDropped`).
- **Nicknames.** The lobby's **Your name** field (up to 16 characters) sets the name the others see, on the roster and in the run. It is kept for the tab's session (`sessionStorage`), rides on the lobby hello (`hi.name`), and can change until the run starts. Unset, the rooms service's name is used (Cassette's username, `?name=`, or `Guest XXXXX`).
- **Level-ups.** XP is shared, so everyone levels together. The host opens a round: the world pauses for everyone, everyone picks at the same time, and a panel shows who picked what and who is still choosing. When the last pick is in, all picks show for 2 seconds and the game eases back to full speed. Downed players skip their pick (as in local 2P).
- **Skills** are the same for every online player: the local-2P-only skills (P2's personal light) are not offered, and everyone can pick Light Radius.
- **Pause.** ESC opens the menu for you only; the world keeps running.
- **Revive.** Stand by a downed teammate and hold **E**.
- **Leaving.** A peer who leaves mid-run leaves a body that can't be revived. If the host leaves, the run ends for everyone (the world lived in the host's browser), with "The host left the room" on the game over screen.
- **Souls** are banked by every player from the run's kills, as in single player. Each player's permanent upgrades apply to their own character.

## Known limits

- **No host migration.** Cassette can hand the host role to another player, but the world state is only in the old host's browser, so the run ends.
- **Latency.** Hit sparks and sounds show at once on your screen; the enemy's death and the numbers (health, XP) come back from the host one round trip later. At 200 ms ping with ±60 ms jitter, each screen's enemies sit a median of about 2 units (95th percentile about 8) from the host's. They differ most near a walking player (95th percentile 10-17, up to ~40 mid-turn): every game's enemies chase where it shows that player, a trip behind on the others' screens. That is only how the screens compare: hits, contact and shots are judged on the screen of the player involved.
- **One shot, one victim.** An enemy shot that struck you on your screen may already have struck a teammate standing behind you on the host's (it sees you a little late). Then it counts for them, not you.
- **A busy main thread** (not a slow GPU) still delays reports: steady steps run on the page's own thread.
- **Untested on real Cassette rooms before the first publish.** Locally, `LocalRooms` follows the same API, but the first deploy should be checked by hand (step 6).
