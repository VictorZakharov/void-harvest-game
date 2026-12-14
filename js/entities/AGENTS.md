# js/entities: agent guide

What this covers: players, enemies, bullets, pickups and the managers that run them, with the traps that bite when you change them. The file map is in [ARCHITECTURE.md](../../ARCHITECTURE.md), the project rules in [AGENTS.md](../../AGENTS.md). The game loop, timing and rendering are in [js/AGENTS.md](../AGENTS.md), the HUD and menus in [js/ui/AGENTS.md](../ui/AGENTS.md), online co-op in [js/net/AGENTS.md](../net/AGENTS.md).

## Enemy corpses
- `game.onEnemyDeath()` (`js/game.js`) calls `enemy.startDeath()`: `isDying = true`, `health = 0`, `deathTime = 0`. The corpse stays in `game.enemies`.
- `EnemyManager.update()` ticks `deathTime` by `effectiveScale` and splices the corpse at `ENEMY_DEATH_TOTAL_FRAMES` (fall + hold + fade, in `js/constants.js`). Do not remove a dying enemy anywhere else, or its topple is cut short.
- The topple and fade are drawn, not simulated: the pose is `EnemyInstancedAnimation._dying()`, the fall matrix `EnemyInstancedRenderer._computeToppleMatrix()`, and the fade is multiplied into the fog-of-war alpha.
- `onEnemyDeath()` returns early when `isDying` is already set, because pierce and splash can kill the same enemy twice in one frame. Keep that guard first.
- An enemy that hits a player expends itself (`PhysicsSystem`): it calls `startDeath()` directly, so it drops no loot and counts no kill. Route a death through `onEnemyDeath()` only when it should pay out.
- **Every new loop over `game.enemies` must decide whether corpses count**, because a forgotten check makes them shootable, collidable or counted again. Today's choices:
  - The spatial hash skips them (`game.js`, and the peer's copy in `js/net/NetClient.js`). That alone keeps them out of bullets, contact damage and targeting, which all query the hash.
  - The spawn cap counts only the living (`game.js`), as do the HUD counters, the minimap, the music's intensity and Cassette's stats.

## Enemy movement and freezing
- The walk cycle is driven by `enemy.vx` / `enemy.vy` (`EnemyInstancedAnimation`), so a halted enemy with stale velocity walks in place. Any new way to stop enemies must zero `vx` and `vy`, as `EnemyManager` does while `game.gameOverPending` is set.
- The freeze skill is the one exception: `enemy.freeze()` sets `frozen`, `Enemy.update()` returns early, and the animation keeps the pose it froze in without looking at velocity.
- Shooters and ice enemies stop at `SHOOTER_STOP_RANGE`, measured between top-left corners (`Enemy.update()`). Autoshoot (`js/systems/TargetingSystem.js`) fires when the bullets reach the target's nearest edge: the player's range (from `BULLET_BASE_RANGE`) plus `PLAYER_GUN_OFFSET`. If you change either range, keep a stopped shooter inside autoshoot's reach, or the player stops firing at the enemies firing at them. `tests/unit/targeting.test.mjs` holds this.

## Players: downed, revivable, bled out
- Three flags on `Player`:
  - `isDowned`: 0 HP, lying down, `downedTimer` counting down.
  - `canBeRevived`: true only when a teammate exists, set where the roster is made: local 2P in `GameSessionManager.reset()`, online in `NetSession` (any party size). Solo it stays false. The revive ring, the DOWNED badge, the minimap and the partner markers all check `isDowned && canBeRevived`, never `isDowned` alone.
  - `isBledOut`: the timer ran out. `canBeRevived` goes false; the body is an inert grey husk with no revive, no XP and no level-up turns. It is one-way for the run.
- **`Player.update()` returns early while downed, so nothing on the body ticks.** Rules that follow:
  - Clamp or expire anything a downed body needs inside the downed branch (the countdown is clamped there).
  - Shed debuffs when going down: `takeDamage()` clears `slowEffects` and `freezeDoTTimer`, or ice taken before the fall would freeze the body for good.
  - Any per-frame effect must check `!isDowned && health > 0` before applying, because a downed body never expires it. The storm's slow does this: `setStormSlow` (`js/WeatherManager.js`) sets `player.stormSlow` each frame, 0 on a downed body, for `game.player` and (game.js) every other local player.
- `maxDownedTime` is `30 * 60` and drops by `effectiveScale`: it runs on the HUD clock's seconds (60 game-time units each), so it follows game speed and slow motion. Don't "fix" it to `* 144`; see [js/AGENTS.md](../AGENTS.md) for the two clocks.
- One `reset()` path: `game.reset()` calls `GameSessionManager.reset()`, which makes the players. Set a new player flag there.

## Player visuals
- `PlayerMeshFactory` merges the figure's parts into one mesh per material: body (torso and arms), legs, head and neck, eyes, and the guns (one shared material). A tint can only follow those groups, not single limbs; for a sweep over the body, add a mesh of its own (ring, helix, particles).
- **The freeze pass in `PlayerVisuals` rewrites every mesh's `color` and `emissive` each frame** from `child.userData.originalColor`, `originalEmissive` and `originalEmissiveIntensity`. A lasting tint set only on the material is undone next frame. Rewrite those userData values too, as the bled-out grey does, and derive them from the originals, not the current colour, which may be freeze-tinted.
- The husk ignores freeze tint: the pass treats the slow as 0 once `_bledOutGrey` is set. Its lights go out by `intensity = 0`, not `visible = false`, because toggling a light's visibility recompiles every shader.

## Pickups
- Types: `xp` (essence), `health` (heart), `weapon` (pyramid). `Item` holds logic and a pose only; `ItemInstancedRenderer` draws all of them in a few pools (a dark and a lit pool per type, plus the essences' arcs and tips).
- `Item.toss(angle, speed, duration)` throws a drop out of the corpse. While `tossTimer > 0` it flies with decaying speed, is clamped inside the arena and pushed out of obstacles, and is never pulled by a magnet.
- Discovery (`isDiscovered`, the lit look) happens when a player comes within 0.6 of its light radius; `ItemManager` passes no cursor.
- **Pickup rules go in `ItemManager.update()`'s candidate filter**, not in `collect()`: by `collect()` the item is already taken. Health packs only consider players below `maxHealth`; with no eligible player the item still runs its toss and discovery (`attract = false`) but is neither pulled nor collected.
- With no player standing, `ItemManager.update()` returns before any item moves.
- An XP orb gives every player who is not bled out (standing or downed) `xpPerOrb()` (`js/xp.js`): the full value solo, a share of it in co-op. It is not split between collectors.

## Bullets
- Add and remove through `BulletManager._add()` / `_removeAt()` / `remove()`, and items through `ItemManager._spawn()`: their `onSpawn` / `onRemove` hooks feed online co-op (see [js/net/AGENTS.md](../net/AGENTS.md)).
- Shots skip downed and dead players. Player shots find enemies through the spatial hash and remember `hitEnemies`, so a piercing shot hits each enemy once.
- Ice shots deal no damage: they push `{ amount: ICE_SLOW_AMOUNT, timer: ICE_SLOW_TIME }` onto `slowEffects`; at a total of 1 the player is frozen and takes damage over time. Timers run down by the update's `timeScale` (game time), never by 1 a frame, so a stack lasts as long at any frame rate. `slowEffects` holds ice stacks only (the ❄ badge counts them, each adds freeze damage): a slow from elsewhere is a field of its own added into the speed (`netSlow`, `stormSlow`).
