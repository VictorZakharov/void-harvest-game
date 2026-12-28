# js/: the core game files

What to know before changing the game's core: `game.js`, `GameSessionManager.js`, `RenderingManager.js`, `PostChain.js`, `Quality.js`, `LightingManager.js`, `ShaderWarmup.js`, `visibility.js`, `framePace.js`, `constants.js`, `js/systems/` and `js/world/`.

The file map is in [ARCHITECTURE.md](../ARCHITECTURE.md) and the project rules in [AGENTS.md](../AGENTS.md); this file does not repeat them. Other folders have their own notes: [ui/](ui/AGENTS.md) (menus, HUD, toasts, banners, modals), [entities/](entities/AGENTS.md) (player, enemies, shots, pickups), [audio/](audio/AGENTS.md), [net/](net/AGENTS.md) (online co-op), [cassette/](cassette/AGENTS.md), [server/](../server/AGENTS.md), [tests/](../tests/AGENTS.md), and the lab in [tools/lab/AGENTS.md](../tools/lab/AGENTS.md).

## Time and the loop

- `game.update(dt)` steps the world on a 144-ticks-a-second baseline: `dtFactor = min(dt, 100) / 6.944`, and `effectiveScale = timeScale * timeDilation * dtFactor`. Speeds and timers in game units move by `effectiveScale` a frame, so they hold at any frame rate.
- **Units:** at speed 1 game time grows 144 a real second, but the HUD clock is `gameTime / 60` (`ui-hud.js`, `GAME_DURATION * 60` in `game.js`). So "frames at 60fps" comments in `constants.js` (`WAVE_DURATION = 900`, `WEATHER_DURATION = 1200`) mean HUD-clock units: 60 is one second of the clock, not of real time. For a real-time length write `n * 144` and say so, as `GAMEOVER_DOWNED_DELAY` and `POLAR_VORTEX_HOLD_TIME` do.
- `timeScale` is the player's speed: 0.5, 0.75 or 0.85 (Fast, the default; `game.js` clamps older saves to 0.85). It is never above 1, so the clock runs slower than 144 a second.
- Pick the decrement by what the timer means: `effectiveScale` for game time (slows with the speed setting and the resume ramp), `dtFactor` for real time. A wait the player sits through (a UX wait) takes `Math.max(dtFactor, effectiveScale)`: a faster speed shortens it, a slower one never stretches it past real time. Plain `effectiveScale` on a wait made slow mode drag.
- **Logic only in `update()`**, visuals only in `render3D()` (root AGENTS.md says why). The trap: calling a dt-normalised system from `render3D()` too steps it once a drawn frame, so its speed follows the frame rate. Shots step once, in `update()`; `render3D()` only calls `updateMeshes()`. If gameplay "got faster" after a perf change, look for a second call.
- `render3D()` gets the frame's step: offline the paced step (`framePace.next(dt)`, capped at twice the recent mean frame, so a hitch doesn't jump effects), online the raw `dt`. Animation there uses `animDelta = timeScale * timeDilation * dt` while playing and 0 otherwise, so poses freeze with the game.
- `PhysicsSystem.update()` is passed ms (`dt * timeScale * timeDilation`), not ticks: convert before building a timer on it.
- **Frame pacing** (`framePace.js`, off line only): a late frame steps at most twice the recent mean frame, the rest of a stall is dropped (no dash). Online every game keeps real time, and `steadyStep()` keeps stepping logic while frames are missing (`js/net/steadySteps.js`, see [net/](net/AGENTS.md)).
- `update()` is skipped while `turnHold` (phone upright, off line) or `qualityHold` (a quality switch recompiling, mid-run or at a run's start, and the start's timed frames) is set; `render3D()` still runs.

## One reset, and the run's start

- `GameSessionManager.reset()` is the only reset (`game.reset()` forwards to it). Any new per-run flag, timer or effect state is reset there, or a stale value leaks into the next run. Examples it already clears: `timeDilation = 1`, `gameOverPending`, `gameOverTimer`, the skip-death listener, the three cinematic systems' `cancel()`.
- `start()` calls `reset(true)` (it commits the biome to history) and saves and restores the custom-game settings around it. A new custom setting goes into that save/restore list.
- `start()` order matters: `applyShading` (quality) → `applyBiomeVisuals` → `buildObstacles` → `game.warmUpRun` (`warmUpShaders`). `applyShading` makes a new ground material and puts the biome's maps on it (`applyGroundLook`), so it can also run later, mid-run. Everything a run draws must be in the scene before the warm-up gathers it.
- The ground's swells and the field's edge are made one a frame after the click (`game.runLookSteps`, `game.finishRunLook`), during the loading screen. A run look that must exist before drawing goes there too, not in the click.
- `clearObstacles()`'s comment says "both reset paths"; there is one now.

## Death and game over

- **One catch-all** in `update()`: solo, `player.isDowned` calls `gameOver()`; co-op, every player downed or at 0 health does. A new damage source needs no game-over code of its own (the freeze damage over time once left a solo player downed forever).
- `game.gameOver()` is safe to call every frame: it returns on `state === 'gameover'` or `gameOverPending`.
- **Solo death is a sequence**: `gameOver()` sets `gameOverPending` and `gameOverTimer = GAMEOVER_DOWNED_DELAY`, the world keeps running (state stays `'playing'`, no spawns, the run's clock stopped) while the fall plays, then `sessionManager.gameOver()` fires from `update()`. A fresh `pointerdown` zeroes the timer: a click skips the wait, never the animation. Co-op goes straight to `sessionManager.gameOver()`.
- Downed and revive need a teammate: `canBeRevived` is set for the local 2P roster in `GameSessionManager.reset()` and for every online seat in `NetSession.createPlayers`. A new revive-related player flag goes in both places. Gate new downed-state visuals on `canBeRevived`, not `isDowned`.

## Freeze frames and cinematics (`js/systems/`)

- A level-up sets `state = 'paused'`: `update()` stops, `render3D()` keeps running every frame (with the step above). So freeze-frame effects (`LevelUpEffectSystem`, `SkillCardEffectSystem`, `DownedLevelUpDustSystem`) are driven from `render3D()`.
- Update such an effect **after** `players.forEach(p => p.updateMesh(...))`: `PlayerVisuals` puts every body material back each frame, so an emissive set earlier is lost.
- Key all of an effect's motion off one `elapsed` clock scaled by `game.timeScale`, so slow speed slows it too.
- `GameInputSystem.update()` swallows Esc and Space while the level-up screen is up or any of the three `isPlaying()`; a new cinematic in a paused state must join that check, or Esc resumes mid-effect.
- `game.timeDilation` (0..1) ramps the world back in after a pick (`SkillCardEffectSystem`, `DownedLevelUpDustSystem`; online `js/net/NetLevelUp.js`), only once `ui.levelUpQueue` is empty (a queued 2P level-up keeps it frozen). Whatever ramps it must set it back to 1 in its `cancel()`, and `reset()` does too, or the game stays slow.

## Shaders, lights and the frame budget

- **Never toggle a three.js light's `visible` at runtime, never add or remove lights mid-run.** The light count is part of every program: a change recompiles every material (a visible hitch, worse in 2P). Keep the light in the scene and animate `intensity` (0 when idle), as `LevelUpEffectSystem` and `LightingManager.setTeammates` do. The known exception still in the code is `LightingManager`'s `p2Light` (local 2P Personal Light), which flips `visible`; don't copy it.
- **Anything a run draws must be in the scene, hidden, from the start** so `ShaderWarmup` compiles it (the instanced pools do this). Something new made mid-run compiles on its first draw. Check with the FPS overlay's "compiled mid-run" count (`game.lateShaders`); the lab's perf run fails on late compiles.
- Programs depend on the render target (`composer.readBuffer` on High, the screen on Low: `rendering.direct`), the shadow map type, fog and the lights. `ShaderWarmup` compiles against the real target and scene; keep it that way when adding a pass or a quality option.
- three's `compile(object, camera, scene)` with an object that is not the scene takes lights from both: a player group's own lights would be counted twice. Use the `drawablesOnly` proxy (`{traverse, traverseVisible(){}}`).
- The warm-up runs in 2 ms slices a frame (`WARMUP_SLICE_MS`), gives up after `WARMUP_MAX_MS`, and reports `WARMUP_STAGES` progress to the loading bar. A black screen while loading is not acceptable: show the loading bar.
- Shared samples in `ShaderWarmup` are never disposed: three frees a program with the last material using it, and it would compile again mid-run.
- Online, the teammate count changes the light count: `prewarmTeammates` compiles in the lobby with stand-in lights added only inside each `renderer.compile` call. Use plain `compile` there: `compileAsync`'s polling outlived the lobby.
- **Auto quality looks for slow frames twice** (`js/Quality.js`): `game.warmUpRun` times up to 5 whole frames under the loading screen (off line; one fast frame ends it), so a weak device's first run starts on Low; `SlowWatch` then judges the run's frames by time, not by count: 180 frames were 27 s at a weak phone's 150 ms.
- A quality switch mid-run (`applyQualityNow`) changes every program: off line the run holds behind the loading screen while they compile; online they compile on first draw.
- **The browser compiles its own GPU programs too** (Skia Graphite on Dawn in Edge and Chrome): a blurred CSS shadow, a 2D canvas, a gradient fill, each the first time it is drawn, invisible to three's program count. A warm copy must match the real draw: a live animation (not a paused one stepped), in the same layer, at a real opacity transition (a still 1 % opacity draws through another program), full from its first paint. `warmBadgePop`, `warmXpFill`, `warmStatusMessage`, `warmDustCanvas` and `RunLoading.warm` do this in the menu; read their comments before adding one. Find these with `tests/lab/startup-hitches.mjs --trace`.
- Canvases that only feed WebGL textures use `willReadFrequently` (CPU, no GPU programs); each redraw is a full upload, so keep them small and redraw only on a visible change.
- **Budget:** no frame over 10 ms on the owner's PC; at 144 Hz a missed refresh shows as 13.9 ms, so aim under 6.9 ms. Measure in the lab ([tools/lab/AGENTS.md](../tools/lab/AGENTS.md)), A/B against main, and repeat a run before blaming a change: the PC throws bursts of slow frames in any build.
- The FPS overlay's GPU row (`js/ui/GpuTimer.js`) at a vsynced 144 Hz reads several times the lab's uncapped figure: the GPU lowers its clock on a light frame and the timer measures wall time. Check the GPU's clock before chasing that number; the lab's is the one to compare.

## Bloom and the look

- Bloom (`RenderingManager`, `PostChain.js`): strength 0.55, radius 0.6, luminance threshold 0.85, taken before tone mapping (ACES, exposure 1.15, in the final pass). Low quality has no bloom.
- **Glows on purpose:** shots, sparks, explosion rings, the reticle, pickups' arcs: their materials set `toneMapped: false` to stay bright and feed bloom.
- **Must not glow:** anything informational in the 3D scene (health bars, overhead bars, props). Keep its luminance under 0.85; pure cyan (0.886) and yellow-greens pass it even though green and red alone don't. Bright snow once glowed, so `ObstacleView` dims it.
- Look rules: no film grain or noise overlay (the final pass is vignette only); no per-frame random flicker in effects (animate with smooth periodic motion, rebuild slowly); a cinematic world, a calm, dim, stable in-game HUD. Menus may be playful ([ui/](ui/AGENTS.md)).

## Fog of war (`visibility.js`)

- Enemies show only inside a light: `lightSources(players, local, cursor)` gives the cursor light plus each teammate's light; `visibilityAt` fades over the last `VIS_FADE` (150) units. Radius `visibilityRadius(player) = 300 * (1 + lightRadiusBonus) * 1.8`.
- **Every "can it be seen" check goes through `visibility.js`**: the enemy renderer, health bars, minimap and autoshoot (`TargetingSystem`) all do, so autoshoot fires at exactly what is drawn and the minimap leaks nothing. Never write a separate light test.
- Items use another radius: `player.getLightRadius()` (`PLAYER_BASE_LIGHT_RADIUS` 500 × the same multiplier) for discovery. Don't mix the two.
- The renderer and minimap pass an enemy's `x, y` (top-left), while targeting and health bars pass its centre; match the caller you sit beside.

## Coordinates and the world (`js/world/`)

- Game space is 2D `(x, y)` on a 4500 × 4500 field; three.js is `(x, height, y)`. Entities anchor top-left; `obstacles.js` takes centres.
- The camera orbits by `rendering.camYaw`. Screen from world: `sx = cos·wx − sin·wy`, `sy = sin·wx + cos·wy`; a world angle shows at `angle + yaw` (`MinimapSystem` and `Player.update` use this).
- `obstacles.js` and `terrain.js` are pure and seeded: the same seed gives every peer the same field. Use their `rng`, never `Math.random`, for anything that must match online. Movers ask `activeField()`; it is null outside a run.
- The plains' swells (`terrain.js`) are looks only: movement, collisions and shots stay flat. Anything drawn standing on the ground adds `groundH(x, y)`.
- Foliage with upward normals uses `upLit` (three's `DoubleSide` turns their backs black).
