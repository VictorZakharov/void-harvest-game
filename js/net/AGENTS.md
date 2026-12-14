# js/net: online co-op, agent notes

What to keep true when you change the online co-op code in `js/net/`: who decides what, the timing rules, the wire, and the rooms services.

## Read first

- [CASSETTE.md](../../CASSETTE.md), *How online play works* and *Known limits*, is the design: host-authoritative world, hits judged on the player's own screen, bandwidth, playout, steady steps, chat, level-up rounds. This file adds the rules and traps. It does not repeat the design.
- [ARCHITECTURE.md](../../ARCHITECTURE.md) maps each file. The relay and accounts are in [server/AGENTS.md](../../server/AGENTS.md), and the e2e harness is in [tests/AGENTS.md](../../tests/AGENTS.md).
- To play it by hand, see *Testing online co-op locally* in CASSETTE.md: `npm run dev`, 2 to 4 tabs, `&ping=200&jitter=60`.

## Who decides what

- `game.net` is the `NetSession` only while an online run is on screen, and `null` otherwise, so every online branch reads `if (game.net)`. Single player and local 2P must run exactly as before. `coop-bandwidth.e2e.mjs` checks this.
- **On a peer, `NetClient.update()` replaces `Game.update()`** (`js/game.js` calls one or the other). Gameplay you add to `Game.update()` therefore never runs on a peer. Choose one: add it to `NetClient.update()`, or make sure the host's snapshot or heartbeat carries the result.
- **What touches a player is judged on that player's screen.** A new way to hurt, slow or hit a player works like this: the peer's game judges it, shows it at once and queues an `EV_*` event (`js/net/protocol.js`) for its next report. The host applies the event in `NetHost._applyEvents`. The host skips its own checks for `netRemote` players (`PhysicsSystem`, `bullet-manager.js`). A new collision with players must skip them too, or a teammate gets hit twice, once by the host's late copy.
- **The judge rolls the dice.** A freeze chance is rolled in `NetClient` and sent as its own kind (`EV_HIT_FREEZE`). The host must not roll again, or the two screens disagree.
- Health, deaths, XP, kills and waves come only from the host. A peer shows its own sparks and sounds at once and shows a death when the host confirms it.
- **No player bullets go on the wire.** Every game fires every player's gun from that player's aim and trigger (the `f` field in a report, `PF_FIRING` in a snapshot). The host's firing flag must be exact, because peers fire from it.
- **Peers run the enemies' movement AI** (`EnemyManager` in mirror mode skips shooting). Enemy shots and pickups reach peers as spawn events. Enemy behaviour that depends on anything other than player positions will drift apart on peers. Send it, or derive it from synced data.

## Time and movement

- **Use `performance.now()` for every net time**, never `Date.now()`. The e2e harness replaces `performance.now()` with its fake clock, and `LocalRooms`' delayed links run on it. `Date.now()` slips past the fake clock and makes tests depend on machine speed.
- **`vx`/`vy` are the last step's movement**, which includes that step's `dtFactor`. Report them divided by it (`lastDtFactor`), as `NetClient` (own report) and `NetHost` (the host's own player in snapshots) both do. A new velocity on the wire needs the same division, or the teammate's copy saws back and forth at the report rate.
- **Teammates are read at their freshest report's time** (`timeline.advance(now) + timeline.behind`), not a little behind it as in Last Stand. Here every game runs the enemies' AI, and enemies chase player positions, so a teammate shown 100-150 ms late pulls nearby enemies 20-30 units apart between screens. Don't "smooth" this by reading behind. Fix the velocity instead (the header of `js/net/timeline.js`).
- **A snapshot is led by its own age** (`NetClient.snapshotAge`): half the quickest round trip (`minRtt`), plus how much later than the quickest snapshot it came, capped at 1000 ms. New enemies are led the same way (`_lead`). A smoothed half round trip under-leads every snapshot on a jittery link, and moving enemies settle 10-25 units behind the host's. The first 8 pings go every 250 ms, then every 2 s, so a run starts with a measured trip.
- **Steady steps** (`js/net/steadySteps.js`): while a run is online, a worker ticks every 33 ms, and when no frame has been drawn for 50 ms, `Game.steadyStep()` runs input, net and logic without drawing. Anything added to that path must not draw. The ticker starts and stops with the run (`NetSession._startRun` / `_endRun`). Never leave one running.

## The wire

- Snapshots (host to all) and state reports (peer to host) are binary (`js/net/protocol.js`, layout in its header). Everything else is small JSON (`{ t: ... }`, routed in `NetSession._onMessage`).
- **Changing a binary layout**: update the `*_BYTES` constant, the encoder and the decoder together, and `tests/unit/protocol.test.mjs`.
- **Raise `PROTOCOL_VERSION`** in `js/net/NetSession.js`, with a note on what changed beside it (as the comments there do), on any change an older game can't read: a binary layout, a JSON message or field the other side needs, or what `start` carries. A guest on another version leaves the lobby with a notice, and the host's Start waits for matching versions (`canStart`).
- **The byte budget**: the host's snapshots draw on a token bucket of 7 KiB/s with a 3 KiB burst, counting 96 bytes of overhead a message, as Cassette's relay counts. Cassette allows about 57 KB/s a player and drops a connection after 5 s over it. Known enemies compete for what's left as 7-byte corrections: just hit or (un)frozen first, then the stalest, with enemies within 1100 units of a player weighted 4x. New per-enemy or per-player bytes take room from corrections. Check `coop-bandwidth.e2e.mjs` (host under 10 KB/s, each peer under 3 KB/s, 400 enemies, everyone firing) and `relay.e2e.mjs`.
- Positions are quantized to 1/8 unit and angles to a byte, so never compare positions across games for exact equality.

## Rooms services

- `js/net/rooms.js` picks the service from build flags: Cassette's rooms (`npm run build:cassette`), `RelayRooms` (the site's production build) or `LocalRooms` (`npm run dev`). So `?ping=&jitter=&seed=` exist only in the dev build, and `?server=wss://host/rooms` only in the site's build.
- **`LocalRooms` implements only the part of Cassette's rooms API that `js/net` uses** (the list is in its header). `RelayRooms` extends it. Before calling a new room method or event, add it to `LocalRooms`, check it works over `RelayRooms`, and check Cassette's own docs. Otherwise the dev and site builds break while Cassette's works.
- Chat: Cassette's room has its own `room.chat()` (filtered, with block and report). Elsewhere a line is a room message `{ t: 'chat', text }`. `typeof room.chat === 'function'` decides which, so keep that test. Chat is allowed only in the lobby or at a level-up round (`chatAllowed`), never mid-fight.
- **`relayFrame.mjs` and `chatRules.mjs` are shared with the Node relay.** They import nothing, and the server's Docker image copies exactly these two files. A new shared file must be `.mjs` with no imports and must be added to the runtime `COPY` in `server/Dockerfile`.
- A new JSON message type passes the relay unchanged (it filters only chat). A new relay frame `kind` is dropped by `server/rooms.mjs` until that file handles it.
- A slow `LocalRooms` link delivers what is due in `NetSession.tick()` (`rooms.pump()`), on the game's clock.

## Lobby and run

- The host seats players and sends rosters. The relay only stamps senders. If the host leaves mid-run, the run ends for everyone (`_hostLost`): there is no host migration.
- Hello (`hi`) carries version, upgrades, nickname, colour and Ready. Resend it (`_hello()`) when any of these changes before a run.
- A teammate's torch casts no shadow, and the lobby compiles the run's shader programs for its player count (`prewarmTeammates` in `_changed()`). Adding a light mid-run recompiles every shader (CASSETTE.md, *Shared cursor lights*).
- Level-up rounds (`NetLevelUp.js`): its message set is in its header. Downed players skip their pick, and a player who leaves mid-round is not waited for.

## Tests

- Unit tests (`npm test`): `protocol`, `timeline`, `localRooms`, `chat`, `nickname` and `levelUpRound` in `tests/unit/`. The relay's tests are in `server/test/`.
- Browser tests: `coop-*.e2e.mjs` and `relay.e2e.mjs` (`npm run test:e2e -- coop relay`).
- Every networked change gets an e2e test with a canary: the same test with the fix taken away must fail. Read [tests/AGENTS.md](../../tests/AGENTS.md) before writing one, because the fake clock has traps.
