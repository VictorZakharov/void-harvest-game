# Void Harvest - Project Architecture

This document provides a comprehensive technical guide to the Void Harvest codebase, detailing the project structure, file responsibilities, and core design patterns.

## Project Structure (JS)

```text
js/
├── audio/
│   ├── index.js                   - Shared `audio` instance; per-frame update, weather beds, UI sounds
│   ├── AudioEngine.js             - AudioContext, mix buses, reverb, autoplay unlock, volume
│   ├── MusicDirector.js           - Generative adaptive music (biome keys, intensity layers)
│   └── Sfx.js                     - Synthesized sound effects (in key with the music)
├── entities/
│   ├── bullet-manager.js          - Pooled management of all projectiles
│   ├── BulletInstancedRenderer.js - Every shot drawn by instanced pools, one per look (tracer + player-shot glow)
│   ├── Bullet.js                  - Individual projectile logic (drawn by BulletInstancedRenderer)
│   ├── enemy-spawner.js           - Difficulty scaling and wave-based spawning
│   ├── Enemy.js                   - Enemy logic/AI state (no rendering)
│   ├── EnemyFigure.js             - The enemies' jointed figures in one instanced draw, skinned in the vertex shader
│   ├── EnemyInstancedAnimation.js - Each enemy's pose this frame (walk, idle, kneel, aim, death) and its gun's muzzle
│   ├── EnemyInstancedRenderer.js  - Poses, fades and topples every enemy figure (2500+ entities)
│   ├── EnemyManager.js            - Logic manager for enemy updates/behavior
│   ├── Entity.js                  - Base class for all physical game objects
│   ├── FigureParts.js             - The jointed figure's pieces by bone (toy capsules, head, hands, feet, gun)
│   ├── FigureRig.js               - The figure's skeleton and poses: walk by foot paths and two-bone IK, idle, kneel, death (pure, unit-tested)
│   ├── ExplosionRing.js           - Explosion ring state (drawn by particle-manager's ring pool)
│   ├── item-manager.js            - Spawning and collection of XP/Health packs
│   ├── Item.js                    - Logical item representation and its pose/animation (no mesh)
│   ├── ItemInstancedRenderer.js   - Every pickup drawn by instanced pools per type (body, lit body, XP arcs and tips)
│   ├── particle-manager.js        - Sparks and explosion rings, each drawn by one instanced pool
│   ├── Player.js                  - Player movement, logic, and skill application
│   ├── PlayerMeshFactory.js       - The player's figure (FigureParts on joint groups), lights and effects
│   └── PlayerVisuals.js           - Three.js rendering component for the player
├── cassette/
│   ├── CassetteProgress.js        - Cassette's leaderboards, achievements, analytics events, frame-rate sections, bug-report state
│   ├── progress.json              - The boards and trophies (also copied into cassette.json by webpack.config.js)
│   ├── trophies.js                - The Trophies screen's tiers and rows from the declared trophies and what is held; unit-tested
│   ├── localTrophies.js           - Trophies kept in this browser where there is no Cassette (the site, dev)
│   ├── siteAccount.js             - The site's optional account for trophies (server/accounts.mjs): merge, send, counts
│   └── results.js                 - What a run earned on the boards and trophies, from its end state; unit-tested
├── net/                       - Online co-op (Cassette and production builds; see CASSETTE.md)
│   ├── rooms.js                   - Picks the rooms service: Cassette, RelayRooms (online), LocalRooms (dev) or none
│   ├── LocalRooms.js              - Dev stand-in for Cassette rooms (BroadcastChannel, ?ping=&jitter=)
│   ├── RelayRooms.js              - LocalRooms over a WebSocket to the game's own relay (server/, Dokci)
│   ├── relayFrame.mjs             - Relay frame: JSON header + raw payload (shared with server/)
│   ├── NetSession.js              - Room lifetime: lobby, run start/end, message routing, PROTOCOL_VERSION
│   ├── NetHost.js                 - Host: world snapshots under a byte budget, applies peers' judged events
│   ├── NetClient.js               - Peer: mirrors the world, runs enemy AI, judges its own hits/contacts/shots
│   ├── NetLevelUp.js              - Simultaneous level-up rounds (pause, live picks, 2 s summary, ramp)
│   ├── chatRules.mjs              - Chat rules (200 characters, 5 lines in 5 s, cleaning; shared with server/)
│   ├── chat.js                    - The party's chat lines (ChatLog): checked on send, cleaned and held again on receipt
│   ├── nickname.js                - Lobby nickname: cleaned, kept for the tab's session
│   ├── protocol.js                - Binary wire format (snapshots, peer reports + events)
│   ├── timeline.js                - Teammate playout: Timeline/Track/Smoother (from Last Stand)
│   ├── steadySteps.js             - Worker ticker: logic-only steps when frames are late or hidden
│   └── util.js                    - escapeHtml, seat colours
├── systems/
│   ├── CameraSystem.js            - Camera follow, smoothing, and shake logic
│   ├── DownedLevelUpDustSystem.js - A downed player's level-up: a consolation dust effect (2P shares XP)
│   ├── GameInputSystem.js         - Global state toggles (Pause, Freeze, Training)
│   ├── LevelUpEffectSystem.js     - The level-up sequence: time freezes, an energy ring, motes
│   ├── PhysicsSystem.js           - Centralized collision detection & resolution
│   ├── ResurrectionSystem.js      - Multiplayer revive mechanics and input handling
│   ├── SkillCardEffectSystem.js   - The skill-card pick: the other cards fade, the chosen one glides to the centre
│   ├── SpatialHash.js             - O(1) spatial partitioning for collision optimization
│   └── TargetingSystem.js         - Centralized enemy detection logic for autoshoot/AI
├── ui/
│   ├── AutoFullScreen.js    - Full screen at the first gesture, with a Back to window prompt (after Last Stand's)
│   ├── ChatPanel.js         - Online co-op chat on the page (its lines: net/chat.js)
│   ├── ColorPicker.js       - Player colour picker: preset swatches plus a custom colour
│   ├── FpsCounter.js        - The frame-rate overlay (Off / Mini / Full, set in the pause menu)
│   ├── SpotProfiler.js      - The pause menu's Profile this spot: takes each part of the frame out in turn (no shader compiled), its card and report
│   ├── GpuTimer.js          - The GPU's time a frame for the FPS overlay (WebGL timer query; n/a where missing)
│   ├── MinimapSystem.js     - The minimap: a radar face (grid, props, pools), players, enemies
│   ├── PartnerMarkers.js    - Co-op: an arrow on the screen's edge per teammate out of view (large with a cross when down), clear of the HUD; several the same way stack in order
│   ├── PlayerOverheadUI.js  - The thin health bar over each player, drawn into a texture
│   ├── Pwa.js               - The installable app: service worker, Install offer, new-version toast (site build only)
│   ├── ScreenFit.js         - Fits menus and the HUD to any screen (--hud scale)
│   ├── SegmentedControl.js  - A row of buttons, one lit (.seg-control)
│   ├── TouchControls.js     - Phone and tablet controls, driving the same InputHandler as keyboard and mouse
│   ├── UISkillDetail.js     - Logic for skill bonus/scaling calculations
│   ├── UIStatItem.js        - Component for interactive stat rows/tooltips
│   ├── WhatsNew.js          - The start screen's What's new: its button's count of unseen lines, and the list by day
│   ├── Trophies.js          - The start screen's Trophies: every trophy by tier, held, kept, and the share of players holding each
│   ├── trophyIcons.js       - Each trophy's own line icon (a unit test checks one each, none shared)
│   ├── UIUtils.js           - Shared UI formatting and helper functions
│   ├── UI3DRenderer.js      - 3D rendering context for UI elements (cards)
│   ├── HealthBarSystem.js   - Enemy health bars as two instanced pools (rounded back + lit coloured fill), billboarded
│   ├── GameoverWorldView.js - Death menu's View Scene button: hides the menu to show the frozen world; pill, Esc or a tap brings it back
│   ├── RunLoading.js        - The loading screen while a run gets ready: the biome's ground in the dark with a light wandering over it (drawn once, moved by transform), its name, a tip, and a bar that glides over the warm-up's time-weighted progress (speed-capped, no CSS animation) and the stage with its count; warmed in the menu so its first showing builds no GPU programs
│   └── canvasRect.js        - The game canvas's page rect, cached until resize/scroll (reading it each frame forced a layout)
├── world/
│   ├── EdgeArcs.js              - Culls an instanced mesh to the camera by groups of its instances (the edge's arcs, the props' and the grass's cells), packing those in view to the front
│   ├── GrassField.js            - Real grass blades on the plains, in a disc round the players' light, drawn only where the camera looks
│   ├── GroundMesh.js            - The ground: a right-triangulated network that is fine only where the plains' swells bend (2 triangles on flat ground), made again per run
│   ├── obstacles.js             - Biome obstacles: seeded layout (boulders and ruins, snowy pines and ice, mesas, rocks, cacti and quicksand) and the ObstacleField every mover asks (push-out, enemy steering, shots, ground zones); pure, unit-tested
│   ├── ObstacleView.js          - Draws a layout: one instanced low-poly mesh per prop kind, vertex-coloured, shadowed; props between the camera and a player are cut away in a fixed dither; props and the edge drawn only where the camera looks (EdgeArcs, and the edge's bands by draw range); the edge's front pines throw their shadows through lighter stand-ins
│   ├── terrain.js               - The plains' gentle swells, seeded per run, for the look only (movement stays flat)
│   └── upLit.js                 - A two-sided material for foliage whose normals point up (grass, reeds): both faces lit as the ground, each leaf made once
├── automation.js            - Whether a script drives the page (navigator.webdriver); unit-tested
├── balance.js               - Enemy scaling by wave and co-op party, Polar Vortex's shot hold, magnet reach; unit-tested
├── biomes.js                - Environment configuration (fog, ground, weather)
├── ShaderWarmup.js          - Readies a run before its first drawn frame, a slice (2 ms) a frame: compiles its shader programs, uploads its textures, reads each program's uniforms and draws each object once offscreen (no first-enemy/pickup stalls, a 5 ms first frame); in the menu it makes the warm-up's samples in idle time and plays the level badge's pop and the level-up dust unseen (no first level-up stall: the browser compiles its own GPU programs for CSS filters and 2D canvases on first draw); reports its stage, counts and time-weighted progress (WARMUP_STAGES, game.warmupStatus/warmupProgress/warmupTimings) for the loading screen; in the online lobby compiles the run's programs for its teammates' lights (prewarmTeammates)
├── visibility.js            - Fog of war: where enemies show (cursor light + teammates' lights)
├── DOMCache.js              - Every UI element looked up once and cached
├── constants.js             - Global game constants and balancing parameters
├── game.js                  - Main Orchestrator; manages the core loop
├── GameSessionManager.js    - Handles game lifecycle (start, reset, end)
├── icons.js                 - Consolidated SVG asset repository
├── input.js                 - Keyboard/Mouse handler with delta tracking
├── LightingManager.js       - Encapsulates Three.js lighting and glow logic
├── main.js                  - Entry point; initializes the Game instance
├── particles.js             - Individual particle logic and visuals
├── PersistenceManager.js    - Clean interface for save/load operations
├── PostChain.js             - The post chain: bloom levels, then one pass that adds them, vignettes, tone maps
├── Quality.js               - Render quality High/Low: the pause menu's Auto/High/Low; Auto turns Low on slow frames, before a run or in it (ratio 1, Lambert ground, no bloom, hard shadows)
├── framePace.js             - The world's step a frame: a late frame moves it at most twice the mean frame, never a dash
├── spotProfile.js           - Profile this spot's measuring: the steps, each step's mean frame, each part judged against the whole frame either side (marked when the frame switched pace around it), the report
├── RenderingManager.js      - Encapsulates Three.js scene/camera setup
├── skills.js                - Skill definitions, descriptions, and effects
├── skillOffer.js            - Which skills a level-up offers (slot 1 levels up an owned skill, also on reroll); unit-tested
├── sprites.js               - 2D Canvas sprite generation for UI/FX
├── stats.js                 - Lower-level statistics persistence logic
├── texture-generator.js     - Procedural ground and noise texture generation
├── ui.js                    - Main UI entry point and event delegation
├── ui-custom.js             - Custom game setup: enemies, starting skills, biome, spawn rate, 2P
├── ui-gameover.js           - Game Over screen and results summary
├── ui-hud.js                - In-game overlay (health, XP, wave, status effects, active skills)
├── ui-levelup.js            - Level-up choice modal logic
├── ui-meta.js               - Meta-progression and upgrade menu logic
├── ui-online.js             - Online lobby modal (create/join/quick match; the room: code, player cards with ready/host, chat column, Ready/Start/Leave)
├── ui-modals.js             - Shared modal system (e.g., In-game Guide)
├── ui-pause.js              - High-level orchestrator for the pause menu
├── ui-templates.js          - HTML template strings for UI components
├── WeatherManager.js        - Synchronizes weather states with visuals
├── whatsNew.js              - What's new: one line a player-visible PR ('YYYY-MM-DD PR text', sorted), and its grouping
└── weather-system.js        - Low-level particle and fog systems for biomes
```

---

Tests live in `tests/`: `unit/` (node:test, no browser), `e2e/` (headless Edge driving several real games in iframes on one fake clock; `harness.browser.js` is the in-page helper; `run.mjs` builds the game once and runs the files side by side, and `*-setup.mjs` hold what a group of files shares) and `build/` (the production builds); the relay's own tests are in `server/test/`. See CASSETTE.md → *Automated tests*.

`server/` is the game's online server for Dokci (`.dokci/project.yaml`): `relay.mjs` serves the site's build and relays rooms at `/rooms`, `rooms.mjs` holds the room rules, `accounts.mjs` keeps players' accounts and trophies (sign-in through Dokci, `dokci-sign-in.mjs`; SQLite on the `vh-data` volume), `site.mjs` serves the files and answers `/health` for the plain build, plus `Dockerfile` and `compose.yaml`. See CASSETTE.md → *The online build on Dokci*.

## Core Design Principles

### 1. Orchestration & Delegation
The `Game` class in `game.js` is the central hub. It does not implement complex logic directly; instead, it coordinates actions between specialized **Managers** (Rendering, Lighting, Weather) and **Entities**.

### 2. Logic vs. Visuals (Separation of Concerns)
Complex entities like `Player` and `Enemy` follow a component-like split:
- **`Entity.js`**: Core gameplay data (Position, HP, Stats).
- **`Visuals.js`**: Three.js code, mesh manipulation, and material effects.
This allows us to update the graphics engine without touching the gameplay math.

### 3. Manager Pattern
Subsystems are encapsulated in managers to keep the main loop clean:
- **`RenderingManager`**: Isolated Three.js boilerplate.
- **`bullet-manager`**: Performance-optimized projectile tracking.
- **`WeatherManager`**: High-level state management for environment effects.

### 4. Componentized UI
The UI is modularized into the `js/ui/` directory. Complex elements like stat-rows-with-tooltips are rendered via `UIStatItem.render()`, allowing for consistent styling and behavior across different modal screens.

Online co-op's chat: `js/ui/ChatPanel.js` (docked in the lobby; at a level-up round the corner above the HUD panel, measured from its box, fading when quiet; hidden mid-fight). Phones and tablets: `js/ui/TouchControls.js` (sticks and buttons that drive `InputHandler`), `js/ui/ScreenFit.js` (menus and HUD fitted to any screen) and `js/ui/Pwa.js` with `scripts/pwa-plugin.js` (installable app, offline play). See AGENTS.md.

### 5. Procedural Generation
To minimize asset load times and repository size, the game generates its own textures (`texture-generator.js`) and sprites (`sprites.js`) at runtime using HTML5 Canvas.

### 6. Centralized Configuration
Balanced game data is never hardcoded. It resides in:
- **`constants.js`**: Numerical values (speed, range, costs).
- **`skills.js`**: Content-rich skill definitions and descriptions.
- **`biomes.js`**: Environmental aesthetics and weather types.

### 7. Instanced Rendering
To support massive enemy counts (up to 2500 active entities) without dropping frames, we use **Three.js InstancedMesh**.
- **`EnemyInstancedRenderer`**: every enemy in one draw (`EnemyFigure`): one geometry holds all of a figure's parts, each vertex tagged with its bone, and the vertex shader turns each bone about its joint from five per-instance vec4s (shoulders, elbows, hips, knees, ankles, build, gun).
- **`EnemyInstancedAnimation`**: each enemy's pose from `FigureRig` (the walk's phase goes by the ground covered, so planted feet don't skate, up to a cap on steps a second), written straight into the instance buffers.
- **`FigureRig`** is shared by the enemies, the player (`PlayerMeshFactory`/`PlayerVisuals`: the same parts as meshes on joint groups, for shadows and per-part tints) and the menu portraits (`UI3DRenderer`). `tests/unit/figureRig.test.mjs` holds its poses to a body's rules (a foot on the ground and none under it, no planted foot sliding, joints within range, arms against legs), each with a canary; `npm run lab -- figures` pictures every figure and pose.
- This decoupling allows the `Enemy` logical class to remain lightweight.
- Pickups (`ItemInstancedRenderer`), shots (`BulletInstancedRenderer`), sparks and explosion rings (`particle-manager`) and enemy health bars (`HealthBarSystem`) follow the same rule: logic objects hold data only, and each kind is drawn by a pool whose draw count does not grow with how many there are. A pool is in the scene from the start (so ShaderWarmup compiles it), hidden while empty, and grows by doubling with the same geometry and material (no new program). Per-object meshes here once cost 500-3000 draws a frame late in a run.

### 8. Spatial Hashing & Physics
Collision detection is cached via a **Spatial Hash Grid** (`SpatialHash.js`).
- The world is divided into fixed-size cells.
- Entities register their cell occupancy each frame.
- **`PhysicsSystem`** queries only adjacent cells for collisions, reducing checks from O(N²) to near O(N).

### 9. Factory Pattern for Visuals
Mesh generation complexity is extracted into Factories:
- **`PlayerMeshFactory`**: isolates the player's procedural geometry. Enemies are built by the instanced renderer (`EnemyFigure`, `EnemyInstancedRenderer`); both from `FigureParts`.
- This separates the "recipe" for a 3D model from the class that controls it.

---

## Technical Gotchas & Development Tips

- **Skill scaling**: each skill's values are in `js/skills.js`. Increased Damage is +50% a level, additive within itself, applied as a ratio so it composes with the other damage multipliers (see AGENTS.md).
- **2D Logic, 3D World**: Game coordinates are strictly `(X, Y)`. When translating to Three.js, these map to `(X, 0, Y)`. Always check the `Y` (height) value in 3D if objects aren't visible—they might be under the ground plane.
- **GPU Memory Management**: When removing an entity (Player or Enemy), you **must** call `entity.dispose(scene)`. Removing the mesh from the scene is not enough; Three.js geometries and materials must be explicitly disposed to prevent memory leaks during long runs.
- **No Static Assets**: You will not find `.png` or `.jpg` files for textures. All world textures and UI sprites are generated at runtime via `texture-generator.js` and `sprites.js`. To change the "look" of the game, you must modify the canvas drawing logic.
- **Orchestrator Dependency**: Refrain from adding heavy logic to the main update loop in `game.js`. If you are adding a new feature (e.g., a new weapon system or weather effect), create a new Manager and hook it into the orchestrator.

---

## Project Size Analysis
- **Generated At**: 2026-12-08
- **Total JS Files**: 102
- **Total Project Size**: 1.1 MB
- **Total Raw LOC**: 26155
- **Total Logical LOC**: 18966

- **Generating:** `node scripts/analyze-project-size.js` will recurse through the directory, count LOC, and generate the markdown table below.
- **Why?** Keeping track of file bloat helps identify candidates for refactoring (like `js/world/ObstacleView.js`, the largest by far).

### Full File List (Sorted by Logic LOC)
| File | Size | Raw LOC | Logic LOC в–ј |
|---|---|---|---|
| `js/world/ObstacleView.js` | 100.2 KB | 1894 | 1556 |
| `js/ui.js` | 35.0 KB | 1003 | 743 |
| `js/audio/MusicDirector.js` | 28.8 KB | 712 | 561 |
| `js/net/NetClient.js` | 26.7 KB | 636 | 515 |
| `js/texture-generator.js` | 32.9 KB | 667 | 500 |
| `js/systems/LevelUpEffectSystem.js` | 28.0 KB | 653 | 479 |
| `js/game.js` | 32.7 KB | 807 | 474 |
| `js/net/NetSession.js` | 23.0 KB | 584 | 465 |
| `js/ui/MinimapSystem.js` | 26.4 KB | 572 | 434 |
| `js/net/NetHost.js` | 20.3 KB | 493 | 407 |
| `js/entities/PlayerVisuals.js` | 25.1 KB | 671 | 398 |
| `js/ShaderWarmup.js` | 28.6 KB | 605 | 396 |
| `js/systems/SkillCardEffectSystem.js` | 17.8 KB | 491 | 380 |
| `js/GameSessionManager.js` | 19.9 KB | 475 | 351 |
| `js/skills.js` | 11.7 KB | 360 | 336 |
| `js/world/obstacles.js` | 19.2 KB | 453 | 333 |
| `js/audio/Sfx.js` | 16.7 KB | 399 | 332 |
| `js/entities/bullet-manager.js` | 21.2 KB | 495 | 320 |
| `js/entities/Player.js` | 14.3 KB | 480 | 303 |
| `js/net/LocalRooms.js` | 13.6 KB | 363 | 292 |
| `js/ui-online.js` | 15.0 KB | 351 | 292 |
| `js/ui/FpsCounter.js` | 17.5 KB | 351 | 290 |
| `js/ui-gameover.js` | 17.5 KB | 354 | 289 |
| `js/entities/Enemy.js` | 13.8 KB | 402 | 269 |
| `js/ui/TouchControls.js` | 17.3 KB | 341 | 267 |
| `js/weather-system.js` | 14.2 KB | 398 | 260 |
| `js/net/protocol.js` | 12.6 KB | 320 | 249 |
| `js/audio/AudioEngine.js` | 12.8 KB | 325 | 244 |
| `js/net/NetLevelUp.js` | 10.2 KB | 282 | 230 |
| `js/ui-templates.js` | 13.8 KB | 253 | 229 |
| `js/ui/RunLoading.js` | 14.4 KB | 318 | 228 |
| `js/LightingManager.js` | 13.6 KB | 315 | 214 |
| `js/cassette/CassetteProgress.js` | 11.5 KB | 263 | 212 |
| `js/entities/Item.js` | 11.5 KB | 303 | 211 |
| `js/entities/enemy-spawner.js` | 11.4 KB | 312 | 206 |
| `js/entities/EnemyInstancedRenderer.js` | 13.6 KB | 329 | 205 |
| `js/net/timeline.js` | 11.3 KB | 290 | 200 |
| `js/net/RelayRooms.js` | 10.2 KB | 256 | 193 |
| `js/ui-levelup.js` | 12.3 KB | 292 | 192 |
| `js/systems/DownedLevelUpDustSystem.js` | 10.7 KB | 259 | 186 |
| `js/ui-pause.js` | 11.8 KB | 241 | 175 |
| `js/ui-custom.js` | 8.5 KB | 243 | 169 |
| `js/ui/ChatPanel.js` | 9.1 KB | 208 | 165 |
| `js/entities/ItemInstancedRenderer.js` | 8.4 KB | 200 | 163 |
| `js/PostChain.js` | 9.4 KB | 206 | 163 |
| `js/ui-hud.js` | 9.8 KB | 223 | 157 |
| `js/entities/EnemyInstancedAnimation.js` | 10.0 KB | 282 | 143 |
| `js/DOMCache.js` | 10.8 KB | 237 | 140 |
| `js/RenderingManager.js` | 9.3 KB | 230 | 139 |
| `js/systems/GameInputSystem.js` | 6.4 KB | 174 | 136 |
| `js/sprites.js` | 7.0 KB | 174 | 135 |
| `js/entities/PlayerMeshFactory.js` | 6.8 KB | 177 | 132 |
| `js/entities/particle-manager.js` | 7.2 KB | 189 | 126 |
| `js/ui/AutoFullScreen.js` | 7.0 KB | 182 | 124 |
| `js/ui/PlayerOverheadUI.js` | 7.1 KB | 197 | 118 |
| `js/world/GrassField.js` | 6.9 KB | 144 | 117 |
| `js/ui/ScreenFit.js` | 5.6 KB | 144 | 107 |
| `js/entities/item-manager.js` | 6.6 KB | 180 | 103 |
| `js/audio/index.js` | 4.8 KB | 135 | 102 |
| `js/input.js` | 6.1 KB | 153 | 99 |
| `js/ui/UI3DRenderer.js` | 6.0 KB | 148 | 97 |
| `js/WeatherManager.js` | 5.9 KB | 159 | 97 |
| `js/entities/BulletInstancedRenderer.js` | 5.1 KB | 125 | 92 |
| `js/ui/HealthBarSystem.js` | 6.2 KB | 146 | 88 |
| `js/ui/UIStatItem.js` | 5.0 KB | 118 | 86 |
| `js/constants.js` | 6.6 KB | 181 | 85 |
| `js/ui/UISkillDetail.js` | 4.5 KB | 99 | 85 |
| `js/entities/Bullet.js` | 4.4 KB | 109 | 82 |
| `js/ui/GameoverWorldView.js` | 4.8 KB | 106 | 80 |
| `js/ui/Pwa.js` | 4.1 KB | 95 | 77 |
| `js/ui-meta.js` | 3.9 KB | 112 | 77 |
| `js/systems/ResurrectionSystem.js` | 5.2 KB | 119 | 71 |
| `js/ui/ColorPicker.js` | 3.9 KB | 93 | 69 |
| `js/entities/EnemyManager.js` | 4.1 KB | 99 | 61 |
| `js/stats.js` | 2.0 KB | 68 | 59 |
| `js/world/terrain.js` | 3.6 KB | 78 | 55 |
| `js/systems/PhysicsSystem.js` | 2.7 KB | 77 | 54 |
| `js/net/chat.js` | 3.3 KB | 83 | 49 |
| `js/systems/CameraSystem.js` | 2.1 KB | 70 | 46 |
| `js/systems/SpatialHash.js` | 2.6 KB | 78 | 45 |
| `js/ui/GpuTimer.js` | 2.0 KB | 55 | 41 |
| `js/ui-modals.js` | 2.3 KB | 56 | 39 |
| `js/biomes.js` | 1.2 KB | 39 | 36 |
| `js/entities/Entity.js` | 1.2 KB | 45 | 36 |
| `js/systems/TargetingSystem.js` | 3.4 KB | 80 | 36 |
| `js/visibility.js` | 2.8 KB | 65 | 35 |
| `js/particles.js` | 1.2 KB | 48 | 33 |
| `js/net/steadySteps.js` | 2.0 KB | 52 | 31 |
| `js/cassette/results.js` | 2.7 KB | 53 | 29 |
| `js/entities/ExplosionRing.js` | 972 B | 32 | 23 |
| `js/PersistenceManager.js` | 1.5 KB | 54 | 23 |
| `js/icons.js` | 7.7 KB | 26 | 21 |
| `js/net/nickname.js` | 1.4 KB | 34 | 21 |
| `js/ui/SegmentedControl.js` | 1.2 KB | 32 | 21 |
| `js/ui/canvasRect.js` | 1.2 KB | 30 | 19 |
| `js/main.js` | 1.9 KB | 45 | 18 |
| `js/net/util.js` | 754 B | 20 | 12 |
| `js/net/rooms.js` | 988 B | 22 | 9 |
| `js/ui/UIUtils.js` | 443 B | 18 | 7 |
| `js/xp.js` | 758 B | 18 | 7 |
| `js/automation.js` | 482 B | 12 | 3 |

### How to Update This Report
Run the following command to regenerate the project size analysis:
```bash
node scripts/analyze-project-size.js
```
Then copy the output and replace this section.

