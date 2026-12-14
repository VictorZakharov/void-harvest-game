# js/audio: agent guide

What this covers: the synthesized sound (Web Audio, no audio files): how to add a sound, keep the mix, and check it headless. File roles are in [ARCHITECTURE.md](../../ARCHITECTURE.md); the game loop is in [js/AGENTS.md](../AGENTS.md).

## Calling sounds
- Use the one shared instance: `import { audio } from './audio/index.js'`, then `audio.sfx.<name>(...)`. Positional sounds take world `x, y`; they pan and fade from the local player (`game.player`) and the camera's yaw.
- `game.gameLoop()` calls `audio.update(game, dt)` once a frame, before the world's update. It drives the music, the weather bed, the low-health heartbeat and the listener. It does nothing until the context runs.
- The music's mode comes from `MusicDirector._modeFor()`, which reads `game.state` and `game.gameOverPending`. A new game state falls into `muffled` unless you give it a case there.

## Adding a sound
- Add a method to `Sfx.js` and open it with `if (!e.gate(name, minGap, maxVoices, dur)) return;`. Hot paths (shots, hits, deaths, pickups) can fire dozens of times a frame, and the gate stops that becoming a wall of noise. `gate()` also returns false before the context runs, so the method is safe to call any time.
- Build it with the engine's helpers: `out(gain, pan, verb)` for the strip into `sfxBus`, `tone()`, `noise()`, `spatial(x, y)`.
- A musical sound takes its pitch from `this.music.note(degree, octave)` and `this.music.chordDegree`, so it stays in the biome's key and on the current chord.
- Keep frequent sounds quiet: a shot's strip is gain 0.2, because it plays most often. `duckMusic()` dips the music briefly (the player's hurt sound uses it).

## Mix and volume
- Buses (`AudioEngine.js`): `sfxBus` (0.9) to `sfxLevel`; `musicBus` (0.5, so music sits under the action) to `musicFilter`, `musicDuck`, `musicLevel`; both to `master`, then a compressor. Reverb returns into `master`.
- Two volumes, 0 to 1 each, squared on the way in so the steps sound even: `audio.setVolumes({ sfx, music, muted })`. Mute zeroes `master` and keeps both levels.
- The start screen and pause menu save them in meta progress as `sfxVolume`, `musicVolume` and `soundMuted` (`js/ui.js`). `game.js` still reads the old single `soundVolume` for both when the new keys are missing; keep that so old saves load.
- `setVolumes()` itself saves nothing, so a test can mute without touching the player's settings.

## Context and unlock
- The context and the mix are built in idle time from boot, suspended. The first `pointerdown`, `keydown` or `touchstart` resumes it; building it inside the gesture cost the first press a visible stall.
- `engine.ready` is true only once the mix is built and the context is running. A hidden tab suspends the context, so time and music stop.
- `el.click()` from a script is no gesture: it fires no `pointerdown` and grants no user activation. Use real input (Playwright's `page.mouse` or `page.keyboard`).
- The noise buffer and the reverb's impulse use their own seeded generator, not `Math.random`, because the lab seeds `Math.random` to make runs repeat. Keep new idle-time setup off `Math.random` for the same reason.

## Checking a sound headless
- Never judge by ear, and never open a browser the owner can see ([AGENTS.md](../../AGENTS.md) → Testing). Drive the game headless with the lab's `launch()` (`tools/lab/node/browser.mjs`); it runs with `--mute-audio`.
- Measure: wake the context with a real key or mouse press, connect an `AnalyserNode` to `game.audio.engine.sfxBus` (sounds) or `game.audio.engine.musicDuck` (music after the duck), trigger the sound, and read the peak and RMS from `getFloatTimeDomainData()`. Compare against a known sound, such as a shot, rather than guessing levels.
- To keep a run silent, `game.audio.setVolumes({ muted: true })`: it zeroes `master`, after the buses, so the taps still read the signal.
