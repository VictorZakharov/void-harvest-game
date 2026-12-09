# The lab (`npm run lab`)

Headless measurements and pictures of the game on this machine's real GPU, so frame rates and looks are
judged without anyone's browser. Modelled on Last Stand's `tools/lab`.

```
npm run lab -- perf [--biome neutral,snow,desert] [--enemies 150,300,600] [--wave 35] [--frames 600] [--rounds 2] [--canary] [--ab] [--screen 1920x1080@1] [--skills firerate:3,multishot:3] [--quality low|high]
npm run lab -- look [--biome ...] [--only overview,props,edge,cut,shadow,slopes] [--canary]
npm run lab -- parts [--biome neutral] [--scene stand,walk,horde600] [--rounds 3] [--parts a,b] [--canary] [--list] [--debug]
npm run lab -- figures [--only front,walk,back,kneel,downed,death,game,icons] [--screen 1600x900@1]
npm run lab -- --help
```

`--ab` also builds `origin/main` (cached per commit in `out/build-main-<sha>`) and runs both sides' rounds
interleaved in one browser. `--no-build` reuses `out/build-tree`. Problems print as `FAILED:` lines and the
command exits 1.

## Rules
- **Never measure in the desktop app's browser pane or the owner's browser.** The pane can't be muted, and
  anything else running on the machine (other agents, the owner's games) moves timings. The lab runs its
  own headless Edge (`LAB_BROWSER` to choose another), muted, below normal priority.
- **Render quality** (`js/Quality.js`): every command takes `--quality low|high` (as `?quality=`); unset, the page's
  setting (Auto, a fresh profile: High). Low draws the scene at ratio 1, so the drawn-size check expects that.
- **A real GPU only.** The lab boots ANGLE on D3D11 and refuses SwiftShader or any software renderer.
- **The lab owns the clock.** `requestAnimationFrame` is stubbed and `performance.now` is fixed; each frame
  is `game.gameLoop()` stepped by 1/144 s and timed whole, the GPU waited out by a 1-pixel `readPixels`, the
  GPU's own time from `EXT_disjoint_timer_query_webgl2`. The game's own `perfStats` read the fixed clock, so
  the lab times `update` and `render3D` itself (`page/lab.js` `step`).
- **Every measure has a canary**: the same check run broken on purpose, which it must catch. `perf`: the
  largest horde drawn twice with 2 ms added to the update. `look`: a phantom second player's cut-away, and
  back faces drawn into the shadow map (closed round shapes shadow alike either way, so the run as a whole
  must catch it once). A canary that passes unseen means the measure is blind: fix the measure first.
- `Math.random` is seeded (`--seed`, default 4242), so both sides of an A/B spawn the same.
- Counts (draws, triangles, late compiles) don't drift with machine load; prefer them, and compare frame
  times only side by side in one run. Late shader compiles while timed are a failure.

## What `perf` does
Per biome: `stand` (the player still at the centre), `walk` (a square on WASD past the props), `hordeN`
(N enemies of `--wave`'s own mix and strength, from the game's `getEnemyType`, in a ring coming in, autoshoot
on). The game is 40 waves of 15 s, so the default wave 35 is its last minutes. The player is held
(takes no damage, no level-ups) and the natural spawner stubbed out. `--skills id:level,...` starts the run
with those skills (Custom Game's `customSkills`), on both sides of an A/B: the heaviest shots are
`firerate:3,multishot:3,piercing:3,explosive:3` (unlimited pierce and 50% splash).

## What `figures` does
Close-ups of the player and one enemy of each kind, the same poses, cameras and light every time, into
`out/figures/<pose>-<figure>.png`: standing, four frames of a stride side on, walking away, kneeling to
shoot, the player downed, three frames of a death, the game's own camera (`game.png`), and the guide's
enemy portraits (`icon-<kind>.png`). Studio light is the game's own lights turned up (no program changes),
the fog of war off, on the snow biome's bare ground. A figure change is done only when a reviewer who hasn't
seen the code passes these pictures; the poses' rules themselves are unit tests
(`tests/unit/figureRig.test.mjs`).

## What `parts` does
**Read the frame's breakdown before choosing what to optimise.** For each scene and part, one timing leaves
the part out on half its frames, chosen by a hash of the frame's number; the part's share is the whole
frames' median less the others' (median over `--rounds`). Left out = moved to a layer no camera sees, the
shadow cameras included, so a share includes the part's shadows; the shadow maps, bloom and grade are
switched off as passes. `bare` leaves every part out; `rest` = all - bare - the shares, so the rows add up
to the frame (a large rest: parts overlap, one hidden behind another frees less alone). `(none)` leaves
nothing out and must read about 0. `--list` names every drawn object's part: give anything big in `other`
a part of its own in `parts.mjs`. `--parts a,b` times only those; `--debug` prints each timing's halves.
The edge's pieces each have a part, `prop:edge:<piece>` (`band`, `pine`, `pineFar`, `reeds`, `reflection`, a
shadow stand-in as `<piece>:shadow`), and `--list` counts only what is drawn (shown objects, culled instance
counts, draw ranges).
Canary: 8 lit ground layers must read 0.2 ms or more. Late compiles while timed fail the run.

Lessons from building it: timings of the same frame minutes apart differed by 20% (load, the GPU's clock at a
light load), so the halves share one timing; alternating odd and even frames read 0.15-0.5 ms with nothing
left out (work the game does every n-th frame lines up with parity), so the halves are hashed. WebGL's
timer measures the GPU's timeline from first command to last, gaps waiting on the CPU included, so a
CPU-heavy part shows some GPU share too; shares under about 0.1 ms are noise.
On the 4070 Ti at 1920x1080 the frame isn't GPU-bound (bare read the same as the whole), so GPU shares there
are the CPU's gaps; run `--screen 3840x2160@2` to make the GPU the limit, as a low-end GPU's fill is. The
game's box stops at 2400x1600 css px and its ratio at 2, so that is 4800x3200 (15.4 Mpx), the most it ever
draws; every command's boot line says the size drawn, and a size other than the cap allows fails the run.

## What `look` does
Pictures into `out/look/` (`<biome>-overview`, `<biome>-<kind>`, `<biome>-shadow-<kind>`) and checks:
- **cut**: with nothing between the camera and the player the cut-away takes 0 prop pixels; with a tall prop
  in the way it takes some. Its canary stands a phantom player in a prop in view, a standing one (tree, pine,
  cactus) where there is one (a low boulder showed nothing cut), at the second spot when the first has none.
- **slopes** (the plains): the ground's own triangles under a grid of points must sit within 1 unit of
  `groundH`, the height everything stands at, and the player on it.
- **shadow**: each solid kind alone on plain ground, lit from its left; read outward from its base, its
  shadow must start at the base (a `.` lit step before the first `#` shaded one fails). Ground the prop itself
  hides from the camera reads `?` and counts for neither.

Judge pictures with an adversarial reviewer before calling an art change done; the checks only catch the
defects they were written for.

## Files
`lab.mjs` (CLI), `node/browser.mjs` (launch, boot, GPU check), `node/sides.mjs` (builds, static server),
`node/stats.mjs` (sums; `tests/unit/labStats.test.mjs`), `node/commands/{perf,look,ground,parts,figures}.mjs`,
`page/lab.js` (`window.__lab`, injected before the game loads). Output in `out/` (git-ignored).
