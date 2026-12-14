# Void Harvest UI: agent guide

What this covers: the in-run HUD, menus and modals, the level-up flow, tooltips, overlay canvases, the minimap, the 3D enemy icons, and their SCSS in `styles/`. It covers both `js/ui/` and the top-level `js/ui*.js` files. The file map is in [ARCHITECTURE.md](../../ARCHITECTURE.md). Touch, screen fit and full screen are in the root [AGENTS.md](../../AGENTS.md). The game loop, rendering and GPU warm-ups are in [js/AGENTS.md](../AGENTS.md). Online level-up rounds and chat sync are in [js/net/AGENTS.md](../net/AGENTS.md). Tests are in [tests/AGENTS.md](../../tests/AGENTS.md).

## Look and feel (project rules)
- **The in-run HUD stays calm.** No glow, no flashing, no per-frame random flicker, because the player must read it mid-fight. Put the drama in the world, not on the HUD.
- **No glowing UI in the world either.** Things drawn into the 3D scene, like the overhead bars (`PlayerOverheadUI.js`, `HealthBarSystem.js`), keep their colours under the bloom threshold (0.85, `js/RenderingManager.js`). A pure bright colour there blooms.
- **Menus and modals do get playful micro-animations:** a twist on tooltips, a rise on entry, pops. When you fix a glitch in a menu, work out what is broken (say, clipping) and what is charm (say, the tilt). Keep the charm, because losing it reads as a regression.
- **A new menu action is a full-size button in the menu's own row**, the same size as its neighbours (see `#gameover-view-scene-btn` in `.go-actions`). Don't add a small icon next to the close ✕. Have its e2e test assert its size matches its neighbours'.

## Styles
- **Use the mixins in `styles/_hud-theme.scss` for any new screen:** `modal-chrome`, `modal-title`, `section-heading`, `section-label`, `panel`, `value-readout`, `pill-group` / `pill-segment`, `quiet-pill`, plus the `hud-modal-rise` keyframe. Copied styles drift from the rest. Import the file with `@use 'hud-theme' as hud;`.
- **A cut-corner panel puts its clip-path on a `::before` layer** (`z-index: -1`, with `isolation: isolate` on the panel), as `panel()` and `.go-panel` do. A clip-path on the element itself would clip its tooltips and glows.
  - `isolation` also traps a tooltip's z-index inside the panel. Lift the hovered cell instead (`z-index: 10`, as `_pause.scss` does).
  - A hover `background` paints over the clipped corners. Brighten the `::before` border instead.
- **`modal-chrome` is drawn with background layers only**, so it stays put when the panel scrolls and leaves `::before`/`::after` free. Keep it that way.
- **ID rules win over bare classes.** For example, `#guide-content h4`/`p` beat a new `.foo`. Scope new classes under the modal's ID.
- **The sticky close ✕ (`.modal-close-btn`) is a sibling of `.modal-content`** inside the overlay, never inside the scroll container, so it stays in the corner when the content scrolls (see `index.html`).
- **`.btn` sets `pointer-events: all` and a `translateZ(2px)` lift.**
  - To hide a pane of buttons, also set `visibility: hidden`. Otherwise the invisible buttons still take clicks.
  - The lift can lose clicks to the parent row. `#gameover-modal` flattens its buttons (`transform: none; transform-style: flat`) for that reason.
- **Per-player tint** comes from `--player-accent` (pause columns in `ui-pause.js`, level-up modal in `ui-levelup.js`, `ColorPicker`'s `accentOn`). Use it instead of hard-coded player colours.
- **Start-screen header (`.start-header`, `_modals.scss`) is a grid.** The buttons are on row 1 and the `h1` title spans row 2.
  - Pin every cell's `grid-row`/`grid-column` explicitly. The title sits between the buttons in the DOM, so auto-placement pushes later buttons below it.
  - Don't put the title on the buttons' row: it crowds them.

## Modals
- **`.hidden` is `display: none !important`** (`DOMCache.show`/`hide` toggle it). A CSS animation on `.modal-content` therefore replays on every show, including a return from a sub-screen such as Upgrades → Game Over.
  - For an entrance that should play only once, gate it on a class the show function adds and removes later. `ui-gameover.js` adds `animate-in` and removes it after 600 ms.
- **Help tooltips** (`.help-icon` / `.tooltip`, `_modals.scss`) twist from -4° to +10° on hover. They pivot at the arrow tip (`transform-origin: 50% calc(100% + 6px)`), so the pin stays on the (?).
  - Only the icon's `::before` glyph wiggles. Never transform `.help-icon` itself: the tooltip inside would inherit the transform.

## Text pinned to the world
- **Pin DOM text to a player the way `UIManager` does.** Project the feet (`Vector3(x + w/2, 0, y + h/2).project(camera3D)`), map them through the canvas rect, then offset.
  - The status toast `#status-message` sits 36 px below the feet, and only while its opacity is `'1'`.
  - The game-over banner sits 130 px above.
  - Downed calls sit 160 px above, which clears the overhead bar.
  - The game calls these every frame from `render3D` (`js/game.js`). Fixed screen positions collide with the HUD.
- **Read the canvas rect with `canvasRect()` (`js/ui/canvasRect.js`), never `getBoundingClientRect()` each frame.** The HUD writes text every frame, so each read forces a full layout. `canvasRect()` caches the rect until a resize or scroll.
- **Downed calls (`updateDownedBanner`)** show only in multiplayer while `state === 'playing'`, and only for players with `isDowned && canBeRevived`.
  - Solo has no revive, so any downed UI must check `canBeRevived`, not just `isDowned`.
  - `#downed-banner` is the first call; extra ones are pooled `.downed-banner` elements.
  - A teammate off screen gets an edge arrow from `PartnerMarkers.js`, and their call sits beside it, clear of the HUD panels and the other calls.
  - Calls sit at z-index 90, below modals.

## Game-over cinematic (solo death)
- **The flow:** the `#gameover-banner` slams in above the downed player and tracks them. Then `glideGameOverBanner()` moves it into the modal's `.go-title h2`. Inline left/top/font-size/letter-spacing/color transitions do the move, after the slam animation is set to `none`.
  - Meanwhile `#gameover-modal.scaffold-in` keeps `.modal-content` at `visibility: hidden`, so the target can be measured while it is invisible.
  - `scaffold-reveal` then cascades the panels in (`ui-gameover.js`).
  - Wins and multiplayer skip the banner and use the plain `animate-in`.
- **A fresh `pointerdown` during the wait zeroes `game.gameOverTimer`.** The click cuts only the wait, never the animation. It is `pointerdown`, not held state, so a fire button still held at death doesn't skip.
  - `GameSessionManager.reset()` removes the listener.
- **A new pre-modal cinematic should follow the same shape:** an element in the world, a FLIP hand-off into the modal, a staggered reveal, and click-to-skip on the wait only.

## HUD (`js/ui-hud.js`, `styles/_hud.scss`)
- **`updateHUD` runs every tick, but writes go through `dom.setHTML`, which skips equal HTML.** Active-skill badges rebuild only when their key (colour, skill, level) changes. Both rules keep a late run's frames fast: rebuilding a dozen blurred badges 144 times a second was slow.
  - Status and skill badges are still recreated whenever their content changes, which wipes any class or animation added to a badge by hand.
  - So draw an arrival flash on a badge on an overlay canvas at the badge's rect. The newest skill badge is the container's `lastElementChild` (`SkillCardEffectSystem._computeTarget`).
- **Bars grow by `transform: scaleX`, not `width`, where they animate.** The XP fill (`.xp-fill`) is full width on its own layer (`will-change: transform`), and empty is scale 0. A width transition repaints inside the HUD's multisampled tile and builds a GPU program mid-run. See [js/AGENTS.md](../AGENTS.md) for the warm-ups (`js/ShaderWarmup.js`).
- **The level badge pop** is `.lv-badge.level-pop`, added by `LevelUpEffectSystem`.
  - It animates `scale`, not `transform`, so P2's mirrored badge keeps its own turn.
  - `transform-origin: left center` makes it grow away from the screen edge.
  - Its glow is `filter: drop-shadow(...)`, so it hugs the plate's silhouette.
  - An animated CSS filter, a new 2D canvas or a new HUD fill builds GPU pipelines the first time it is drawn. Warm a new one in the menu: see js/AGENTS.md.
- **Corners:** the FPS counter is top-left, with `#weather-warning` below it. The minimap is top-right (`#minimap-container`). `_screen-fit.scss` scales these edge strips.

## Overlay canvases
- **A full-screen overlay canvas needs CSS `width: 100%; height: 100%`.** A replaced element with `position: fixed; inset: 0` does not stretch: it shows at its attribute size, which is scaled by dpr, so its drawing lands off target at 125% display scaling.
  - Size the backing store as `innerWidth * dpr`, with dpr capped at 2 (as `SkillCardEffectSystem`, `LevelUpEffectSystem` and `DownedLevelUpDustSystem` do).
- **To map from the world to the screen, use** `vec3.project(game.rendering.camera3D)` through the canvas rect.
- **Animate with smooth periodic motion.** Randomize parameters once at spawn, never every frame.

## Level-up flow
- **`UIManager.showLevelUpScreen` (`js/ui.js`) queues level-ups that arrive at the same time** (`levelUpQueue`, `isLevelUpActive`). `beginFor(player)` routes each turn:
  - A standing player gets the invigoration (`LevelUpEffectSystem`), then the pick modal (`ui-levelup.js`).
  - A downed player gets the dust turn (`DownedLevelUpDustSystem`): no modal, no heal.
  - A bled-out player returns early with nothing: the rollover in `addXP` is all they get.
  - `LevelUpEffectSystem` must never get a downed player.
- **When the queue advances, hide the level-up modal first.** Otherwise the last player's cards stay clickable during the next animation, and a stray click re-enters `onComplete` with an empty queue and unfreezes the game mid-animation.
- **The card cinematic (`SkillCardEffectSystem`) clones the picked card** into a `position: fixed` wrapper on `<body>`, so stylesheet classes still apply.
  - It strips the parallax `transform` and hides the original with `visibility: hidden`.
  - It fades the modal with one class: `#levelup-modal.card-picked` (`_skills.scss`).
  - One `isAnimating` flag in `ui-levelup.js` guards both reroll and pick against double clicks.
- **The slow-motion resume** ramps `game.timeDilation` from 0 to 1 while the card flies to the HUD. It runs only when the queue is empty and the game is not online (online, `js/net/NetLevelUp.js` ramps it).
  - Every cancel and reset sets `timeDilation` back to 1, so the game can't get stuck slow. Keep that in new paths.
- **`GameInputSystem`'s `levelUpAnimating` gate swallows Esc and Space** while `ui.isLevelUpActive` is set or any of the three effects is playing. Otherwise Esc reads the frozen pick screen as an ordinary pause and resumes play.
  - Add any new full-screen cinematic to that gate.
- Freeze-frame effects run from `render3D`, after the player mesh update. The details are in [js/AGENTS.md](../AGENTS.md).

## Minimap (`js/ui/MinimapSystem.js`)
- **Enemies show on it only where the 3D scene shows them.** It uses `lightSources` / `visibilityAt` / `visibilityRadius` from `js/visibility.js`, the same ones the renderer and the autoshoot targeting use.
  - Never write a separate "is it lit" test: the minimap would reveal enemies the scene hides.
  - It also drops faint dots (alpha < 0.3).
- **It hides itself unless `state` is `playing` or `paused`.** `GameSessionManager.reset()` calls `minimap.update()` so it hides on exit to the menu.
- The scope's size is `$mm-face` in `_hud.scss` and must match `MinimapSystem.size`.

## 3D enemy icons (`js/ui/UI3DRenderer.js`)
- **It renders the game's own enemy figure** (`EnemyFigure.js` with a `FigureRig.js` pose) on its own small `WebGLRenderer` to a data URL. The custom game cards (`ui-custom.js`, 128 px) and the guide (`ui-modals.js`, 192 px, cached per type) use it.
- **The icon pose spreads the limbs so the figure reads as a silhouette:** arm abduction π/4, elbows -0.35, legs π/10. Without the spread the limbs hide behind the torso and every enemy looks like a stick with a head.
  - Shooters keep `aimArm(pose, 'r')` and a 0.5 rad turn, so the gun reaches across the icon instead of pointing into the lens.
  - The tank gets its own camera distance and height.
- Pose changes belong in the rig's pose fields, not in mesh rotations: the figure is one instanced mesh whose vertex shader poses the bones.
