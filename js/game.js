// ==================== GAME CLASS ====================
import { SlowWatch } from './Quality.js';
import { FramePace } from './framePace.js';
import { LATE_MS as LATE_FRAME_MS } from './net/steadySteps.js';
import { lightSources } from './visibility.js';
import {
  CANVAS_WIDTH, CANVAS_HEIGHT, GAME_DURATION, BASE_CAMERA_HEIGHT,
  WAVE_DURATION, MIN_SPAWN_RATE, SPAWN_RATE_DECREASE,
  PARTICLE_COUNT_HIT, PARTICLE_COUNT_DEATH,
  WEATHER_DURATION, WEATHER_FADE_TIME, WEATHER_WARNING_TIME,
  WEATHER_SLOW_AMOUNT,
  HEALTH_DROP_BASE_RATE,
  POLAR_VORTEX_RADIUS, GAMEOVER_DOWNED_DELAY
} from './constants.js';
import { WEATHER_TYPES, DEFAULT_FOG_DENSITY } from './biomes.js';
import { groundGeometry } from './world/GroundMesh.js';
import { Enemy } from './entities/Enemy.js';
import { standingPlayers } from './balance.js';
import { EnemySpawner } from './entities/enemy-spawner.js';
import { BulletManager } from './entities/bullet-manager.js';
import { ItemManager } from './entities/item-manager.js';
import { ParticleManager } from './entities/particle-manager.js';
import { Item } from './entities/Item.js';
import { Particle } from './particles.js';
import { TextureGenerator } from './texture-generator.js';
import { WeatherSystem } from './weather-system.js';
import { InputHandler } from './input.js';
import { META_UPGRADES, SKILLS } from './skills.js';
import { UIManager } from './ui.js';
import { StatsManager } from './stats.js';
import { CassetteProgress } from './cassette/CassetteProgress.js';
import * as THREE from 'three';

import { RenderingManager } from './RenderingManager.js';
import { EnemyInstancedRenderer } from './entities/EnemyInstancedRenderer.js';
import { HealthBarSystem } from './ui/HealthBarSystem.js';
import { MinimapSystem } from './ui/MinimapSystem.js';
import { PlayerOverheadUI } from './ui/PlayerOverheadUI.js';
import { LightingManager } from './LightingManager.js';
import { PersistenceManager } from './PersistenceManager.js';
import { WeatherManager, setStormSlow } from './WeatherManager.js';
import { PhysicsSystem } from './systems/PhysicsSystem.js';
import { SpatialHash } from './systems/SpatialHash.js';
import { TargetingSystem } from './systems/TargetingSystem.js';
import { ResurrectionSystem } from './systems/ResurrectionSystem.js';
import { CameraSystem } from './systems/CameraSystem.js';
import { GameInputSystem } from './systems/GameInputSystem.js';
import { LevelUpEffectSystem } from './systems/LevelUpEffectSystem.js';
import { SkillCardEffectSystem } from './systems/SkillCardEffectSystem.js';
import { DownedLevelUpDustSystem } from './systems/DownedLevelUpDustSystem.js';
import { GameSessionManager } from './GameSessionManager.js';
import { RunLoading } from './ui/RunLoading.js';
import { warmStatusMessage, warmUpShaders, warmXpFill } from './ShaderWarmup.js';
import { SpotProfiler } from './ui/SpotProfiler.js';
import { GpuTimer } from './ui/GpuTimer.js';
import { TouchControls } from './ui/TouchControls.js';
import { ScreenFit } from './ui/ScreenFit.js';
import { EnemyManager } from './entities/EnemyManager.js';
import { audio } from './audio/index.js';
import { groundH, hasTerrain } from './world/terrain.js';

export class Game {
  constructor() {
    this.persistence = new PersistenceManager();
    this.metaProgress = this.persistence.loadMetaProgress();


    // Robust Initialization of Souls
    let loadedSouls = Number(this.metaProgress.souls);
    if (isNaN(loadedSouls)) loadedSouls = 0;
    this.totalSouls = loadedSouls;

    // Load Game Speed (Default 0.85 = Fast). Clamp legacy saves — Fast
    // used to be 1.0; snap them onto the current Fast button.
    const savedSpeed = this.metaProgress.gameSpeed !== undefined ? this.metaProgress.gameSpeed : 0.85;
    this.timeScale = Math.min(savedSpeed, 0.85);
    // Transient multiplier on top of timeScale (0..1), used by the skill
    // card cinematic to ramp gameplay speed back up after a level-up freeze
    this.timeDilation = 1.0;

    // SP death sequence: downed animation plays before the game over screen
    this.gameOverPending = false;
    this.gameOverTimer = 0;

    // Sound: everything is synthesized; starts on the first user gesture
    // (soundVolume was the single setting before music and SFX were split)
    const mp = this.metaProgress;
    const legacyVolume = mp.soundVolume !== undefined ? mp.soundVolume : 0.6;
    audio.setVolumes({
      sfx: mp.sfxVolume !== undefined ? mp.sfxVolume : legacyVolume,
      music: mp.musicVolume !== undefined ? mp.musicVolume : legacyVolume,
      muted: !!mp.soundMuted
    });
    audio.bindUi();
    this.audio = audio; // console access: game.audio.sfx.levelUp()

    // Online co-op session while a run is on screen (js/net), else null
    this.net = null;

    this.ui = new UIManager(this);
    this.canvas = this.ui.dom.gameCanvas;
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;

    this.input = new InputHandler(this.ui.dom.gameCanvas);
    this.state = 'start'; // start, playing, paused, gameover
    this.gameLoopRunning = false;

    // Initialize stats early for managers
    this.stats = this.persistence.stats;

    // Initialize Managers
    this.rendering = new RenderingManager(this.canvas, CANVAS_WIDTH, CANVAS_HEIGHT);
    if (this.ui && this.ui.setupQualitySetting) this.ui.setupQualitySetting();
    this.spotProfiler = new SpotProfiler(this); // the pause menu's Profile this spot
    this.scene = this.rendering.scene; // Helper reference

    this.lighting = new LightingManager(this.scene, this.rendering.quality);
    // Initialize Instanced Renderer
    // Capacity 15000 to handle high spawn rate stress tests without buffer overflow
    this.spatialHash = new SpatialHash(150); // Cell size approx max enemy size + speed buffer
    this.physicsSystem = new PhysicsSystem(this); // Physics & Collision

    // Phase 3 Managers
    this.sessionManager = new GameSessionManager(this);
    this.enemyManager = new EnemyManager(this);

    this.init3D();

    this.sessionManager.reset();
    this.sessionManager.prepareRunAssets();
  }

  /** Shapes the ground mesh to this run's swells (flat off the plains). */
  applyTerrain() {
    const g = this.groundMesh && this.groundMesh.geometry;
    if (!g) return;
    // Off the plains the ground is flat: leave it as it is when it already is.
    const flat = !hasTerrain();
    if (flat && this.groundFlat) return;
    this.groundFlat = flat;
    // The ground is made again for these swells (GroundMesh.js: small triangles only where they bend)
    this.groundMesh.geometry = groundGeometry();
    g.dispose();
  }

  /**
   * One of the run's look steps left from its start (GameSessionManager.buildObstacles), or all of them with
   * `all`. True while one was made.
   */
  finishRunLook(all = false) {
    const steps = this.runLookSteps;
    let made = false;
    while (steps && steps.length) {
      steps.shift()();
      made = true;
      if (!all) break;
    }
    return made;
  }

  /** The ground's height at field point (x, y): the plains' swells, 0 elsewhere (the lab's look checks read it). */
  groundHeight(x, y) {
    return groundH(x, y);
  }

  init3D() {
    // Create Ground
    // (segments so the plains' swells can shape it: js/world/terrain.js, applyTerrain)
    const groundGeo = groundGeometry(); // a grid where the swells reach, flat quads round it (js/world/GroundMesh.js)
    // Low quality (js/Quality.js): Lambert, its colour map only. The ground's pixels lit by every light were
    // half of a GPU-bound frame with the PBR maps
    this.groundMaterial = this.rendering.quality === 'low'
      ? new THREE.MeshLambertMaterial({ color: 0x224422 })
      : new THREE.MeshStandardMaterial({
        color: 0x224422,
        roughness: 0.8,
        metalness: 0.1
      });
    const ground = new THREE.Mesh(groundGeo, this.groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.groundMesh = ground;
    this.groundFlat = true; // a plane as made: applyTerrain leaves it until a run has swells

    // Initialize Weather System
    this.weatherSystem = new WeatherSystem(this.scene);
    this.weather = new WeatherManager(this.weatherSystem, this.ui.dom);

    // Cassette's boards, trophies, events, sections and bug-report state (none outside Cassette)
    this.cassette = new CassetteProgress(this);
    if (this.ui && this.ui.trophies) this.ui.trophies.attach(this.cassette);

    // (The field's edge is a natural one per run: a lake, a forest, a canyon's cliffs: ObstacleView)

    // Initialize lists
    this.enemies = [];

    // MANAGERS
    this.particleManager = new ParticleManager(this.scene);
    this.instancedRenderer = new EnemyInstancedRenderer(this.scene, 15000); // Support up to 3000 enemies
    this.healthBarSystem = new HealthBarSystem(this.scene);
    this.overheadUI = new PlayerOverheadUI(this.scene);
    this.runLoading = new RunLoading();
    // The run-start hint's shadowed text, the XP fill and the loading screen, drawn once
    // while the menu shows (the browser builds their GPU programs then)
    setTimeout(() => {
      if (this.state !== 'start') return;
      warmStatusMessage(this.ui.dom.statusMessage);
      warmXpFill(document, () => this.state === 'start');
      this.runLoading.warm();
    }, 1500);
    this.minimap = new MinimapSystem(this, this.ui.dom.minimapContainer, this.ui.dom.minimapCanvas);

    this.enemySpawner = new EnemySpawner(this.scene, this.enemies, this.healthBarSystem);
    // Autoshoot fires at what this screen shows: the lights enemies are drawn in
    this.targetingSystem = new TargetingSystem(this.spatialHash,
      () => lightSources(this.players, this.player, this.lighting.getCursorTarget()));
    this.resurrectionSystem = new ResurrectionSystem(this.particleManager);
    this.resurrectionSystem.onRevive = () => { if (this.cassette) this.cassette.onRevive(); };
    this.cameraSystem = new CameraSystem(this.rendering, this.input);
    this.gameInputSystem = new GameInputSystem(this);
    // Phones and tablets: sticks and buttons that drive this.input (js/ui/TouchControls.js)
    this.touchControls = new TouchControls(this);
    // Menus and HUD fitted to the screen, phones and tablets included (js/ui/ScreenFit.js)
    this.screenFit = new ScreenFit();
    this.levelUpEffect = new LevelUpEffectSystem(this, this.scene);
    this.skillCardEffect = new SkillCardEffectSystem(this);
    this.downedLevelUpDust = new DownedLevelUpDustSystem(this);

    this.bulletManager = new BulletManager(this.scene, this.stats, this.spatialHash, {
      createParticles: (x, y, c, count) => this.particleManager.create(x, y, c, count),
      createExplosion: (x, y, c, r) => this.particleManager.createExplosion(x, y, c, r),
      onGameOver: () => {
        if (this.isMultiplayer && this.players) {
          // Check if ALL players are dead/downed
          const allDead = this.players.every(p => p.isDowned || p.health <= 0);
          if (allDead) this.gameOver();
        } else {
          this.gameOver();
        }
      },
      onCameraShake: (amount) => {
        this.cameraSystem.addShake(amount);
      },
      onEnemyDeath: (enemy) => this.onEnemyDeath(enemy),
      onEnemyHit: (enemy, damage) => { /* Optional hook */
      }
    });

    this.itemManager = new ItemManager(this.scene, this.player, this.metaProgress, {
      // All level-ups go through the UIManager queue so 2P turns stay
      // sequential; downed players get the dust tribute turn instead of
      // the invigoration + pick (decided in showLevelUpScreen's beginFor)
      onLevelUp: (player) => {
        // Online: the host opens a level-up round for everyone instead
        if (this.net) this.net.levelUp.hostOnLevelUp(player);
        else this.ui.showLevelUpScreen(player);
      }
    });
  }

  // One reset for every path (the menu, restarts and run starts): GameSessionManager.reset.
  reset(commitHistory = false) {
    this.sessionManager.reset(commitHistory);
  }

  applyMetaUpgrades() {
    this.sessionManager.applyMetaUpgrades();
  }

  applyCustomSkills() {
    this.sessionManager.applyCustomSkills();
  }

  applyBiomeVisuals() {
    this.sessionManager.applyBiomeVisuals();
  }

  start() {
    this.sessionManager.start();
  }

  /**
   * A run started from a menu button: the menu closes in this frame, and the run is set up in a task of its
   * own once that frame is painted. Done in the click, the menu's teardown, the run's setup (the field's
   * props, the ground) and the loading screen's first paint all fell in one frame: 400-700 ms on a 4-core
   * laptop, a stall Cassette counts (over 250 ms). Apart, each is a frame of its own.
   */
  startSoon() {
    const token = this.startToken = {};
    requestAnimationFrame(() => setTimeout(() => {
      if (this.startToken !== token) return; // a later start replaced this one
      this.start();
    }, 0));
  }

  /**
   * One frame. `stamp` is requestAnimationFrame's: the frame's own time, on the screen's refresh. Stepping by it
   * (not by performance.now() when the callback happens to run) moves the world by exactly the time each frame
   * stays on screen, so movement looks as smooth at 39 fps as at 144: a frame held for two refreshes moves two
   * refreshes' worth. Callers without one (the lab, tests) get performance.now().
   */
  gameLoop(stamp) {
    const now = Number.isFinite(stamp) ? stamp : performance.now();
    // never backwards: lastTime may come from performance.now() (a resume, a run's start), later than the stamp
    const dt = Math.max(0, now - this.lastTime);
    this.lastTime = Math.max(now, this.lastTime);
    // the world's step: a late frame moves it at most twice a usual frame's time, never a dash (js/framePace.js);
    // online every game keeps real time
    if (!this.framePace) this.framePace = new FramePace();
    const step = this.net ? dt : this.framePace.next(dt);
    this.lastFrameAt = now;

    audio.update(this, dt);

    // Frame rate (the pause menu's Show FPS readout; game.fps for the debug dump)
    if (this.ui && this.ui.fpsCounter) {
      this.ui.fpsCounter.frame(now);
      this.fps = this.ui.fpsCounter.fps;
    }
    if (this.cassette) this.cassette.tick();



    // --- Input System Update ---
    if (this.touchControls) this.touchControls.update();
    if (this.gameInputSystem) {
      this.gameInputSystem.update(dt);
    }

    // Online co-op: snapshots / state reports / level-up resume ramp
    if (this.net) this.net.tick(dt);
    // Online co-op: the party's chat shows only in the lobby and at level-ups (js/ui/ChatPanel.js)
    if (this.ui && this.ui.online) this.ui.online.tick();

    // Initialize perf stats if missing
    if (!this.perfStats) this.perfStats = { logic: 0, render: 0, count: 0 };

    let t1, t2, t3;

    // (a phone held upright mid-run: js/ui/TouchControls.js holdForTurn, off line only)
    if (this.state === 'playing' && !(this.turnHold && !this.net) && !this.qualityHold) {
      t1 = performance.now();
      this.update(step);
      t2 = performance.now();
    }
    // Auto render quality: frames that stay slow choose Low (js/Quality.js); a hitch is one frame among many, and
    // the shader warm-up's frames don't count
    if (!this.warmingShaders && !document.hidden && dt < 1000 && this.rendering && this.rendering.qualityAuto
      && !(this.spotProfiler && this.spotProfiler.active)
      && this.rendering.quality !== 'low') {
      if (!this.slowWatch) this.slowWatch = new SlowWatch();
      if (this.slowWatch.frame(dt)) { this.rendering.lowerQualityNow(); this.applyQualityNow(); }
    }

    const gl = this.rendering && this.rendering.renderer;
    if (this.state !== 'start') {
      if (!t2) t2 = performance.now(); // Handle case where update wasn't called (paused)
      // The FPS overlay's GPU, draws and triangles rows: the whole frame's (three's own counts start
      // over at every render() call, and post-processing makes several)
      if (gl) { gl.info.autoReset = false; gl.info.reset(); }
      if (this.ui && !this.ui.gpuTimer && gl && this.ui.fpsCounter) this.ui.gpuTimer = new GpuTimer(gl.getContext());
      this.render3D(step);
      t3 = performance.now();
      if (gl) this.frameDraws = { calls: gl.info.render.calls, tris: gl.info.render.triangles };
    }

    // The FPS overlay's report: what this frame did, and the shaders it compiled
    if (this.ui && this.ui.fpsCounter) {
      const progs = this.rendering?.renderer?.info.programs?.length ?? 0;
      const made = Math.max(0, progs - (this.lastProgramCount ?? progs));
      this.lastProgramCount = progs;
      // compiled mid-run, after the run's warm-up: each one a stall the warm-up should have taken
      if (made && this.state !== 'start' && !this.warmingShaders) this.lateShaders = (this.lateShaders || 0) + made;
      this.ui.fpsCounter.work(t1 && t2 ? t2 - t1 : 0, t2 && t3 ? t3 - t2 : 0, made);
    }
    // Profile this spot: each frame's interval and the game's own work in it
    if (this.spotProfiler && this.spotProfiler.active && t3) this.spotProfiler.frame(now, dt, t3 - (t1 || t2));

    // Accumulate stats if playing (ignore paused frames for stats usually, but here we capture everything)
    if (t1 && t3) {
      this.perfStats.logic += (t2 - t1);
      this.perfStats.render += (t3 - t2);
      this.perfStats.count++;
    }

    requestAnimationFrame((t) => this.gameLoop(t));
  }

  /**
   * Online only (js/net/steadySteps.js): when no frame has been drawn for
   * a while (a hidden tab, a very slow machine), play on without drawing,
   * so this game's reports reach everyone else on time.
   */
  steadyStep() {
    if (!this.net) return;
    const now = performance.now();
    if (now - (this.lastFrameAt || 0) < LATE_FRAME_MS) return;
    const dt = now - this.lastTime;
    this.lastTime = now;
    this.steadySteps = (this.steadySteps || 0) + 1; // diagnostics/tests
    if (this.gameInputSystem) this.gameInputSystem.update(dt);
    this.net.tick(dt);
    if (this.state === 'playing') this.update(dt);
  }

  handleFrozenState() {
    let hasResumeInput = false;
    ['w', 'a', 's', 'd'].forEach(k => {
      if (this.input.keys[k]) {
        const ignored = this.manualFreeze && this.ignoreKeys && this.ignoreKeys.has(k);
        if (!ignored) hasResumeInput = true;
      } else {
        if (this.manualFreeze && this.ignoreKeys) this.ignoreKeys.delete(k);
      }
    });

    if (this.input.mouseDown) {
      const ignored = this.manualFreeze && this.ignoreMouse;
      if (!ignored) hasResumeInput = true;
    } else {
      if (this.manualFreeze) this.ignoreMouse = false;
    }

    if (hasResumeInput) {
      this.unfreeze();
    } else {
      if (this.ui) this.ui.showFrozenMessage(true);
    }
  }

  /**
   * Updates game state, including player, enemies, spawning, and weather.
   * @param {number} dt - Time since last frame in milliseconds.
   */
  update(dt) {
    // Online co-op client: the host simulates; we mirror and move ourselves
    if (this.net && !this.net.isHost) {
      this.net.client.update(dt);
      return;
    }

    // Apply time scaling to the entire update step
    // Standardize to ~144 FPS (6.94ms) to restore original fast paced feel
    // (Previous logic was implicit 144hz dependent, so we target that baseline)
    const TARGET_DT = 6.944;
    const safeDt = Math.min(dt, 100); // Cap at 100ms
    const dtFactor = safeDt / TARGET_DT;
    this.lastDtFactor = Math.max(dtFactor, 0.05); // online: movement reported per tick of wall time

    // Effective Scale = TimeScale (User setting) * Dilation (resume ramp) * DT Correction
    const effectiveScale = this.timeScale * this.timeDilation * dtFactor;

    // Advance game time by the scaled amount. The run's clock stops the moment
    // the player goes down: the death fall plays after the run has ended.
    if (!this.gameOverPending) this.gameTime += effectiveScale;

    // SP catch-all: any damage source can down the player (e.g. the freeze
    // DoT bypasses the collision game-over checks), so detect it centrally.
    if (!this.isMultiplayer && this.player && this.player.isDowned) {
      this.gameOver();
    } else if (this.isMultiplayer && this.players && this.players.length > 0 &&
      this.players.every(p => p.isDowned || p.health <= 0)) {
      // Co-op: the same for the last player standing going down
      this.gameOver();
    }

    // SP death sequence: the world keeps running while the downed animation
    // plays, then the game over screen appears. Fast mode shortens the wait
    // (game time), but slow mode never stretches it past real time.
    if (this.gameOverPending) {
      this.gameOverTimer -= Math.max(dtFactor, effectiveScale);
      if (this.gameOverTimer <= 0) {
        this.gameOverPending = false;
        this.sessionManager.gameOver();
        return;
      }
    }

    if (this.weather) {
      const newFog = this.weather.update(this.player, this.currentBiome, DEFAULT_FOG_DENSITY, effectiveScale);
      if (newFog !== null) this.baseFogDensity = newFog;
      // the storm slows every player on this screen (local 2P), not only the first
      for (const p of this.players) if (p !== this.player && !p.netRemote) setStormSlow(p, this.weather.stormSlow || 0);
    }

    if (this.gameTime >= GAME_DURATION * 60) {
      this.win();
      return;
    }

    // (on touch the mouse is the light, and the aim with no enemy is ahead of the player: TouchControls)
    const touchAim = this.input.touchAim;
    const target = touchAim ? this.rendering.getMouseWorldPosition(touchAim.x, touchAim.y)
      : this.rendering.getMouseWorldPosition(this.input.mouseX, this.input.mouseY);

    let aimX = target.x;
    let aimZ = target.z;
    let autoFiring = false;

    // Autoshoot Targeting
    if (this.autoshootEnabled && this.autoshootOverrideTimer <= 0) {
      const nearest = this.targetingSystem.findTarget(this.player);

      if (nearest) {
        aimX = nearest.x + nearest.width / 2;
        aimZ = nearest.y + nearest.height / 2;
        autoFiring = true;
      }
    }

    // Lighting Update (Follows P1 Mouse)
    const targetForLighting = this.rendering.getMouseWorldPosition(this.input.mouseX, this.input.mouseY);

    // Pass P1 for lighting bonuses if available
    // Pass P1 and P2 for lighting
    const p1 = this.net ? this.player : (this.players[0] || this.player);
    const p2 = this.net ? null : this.players[1];
    this.lighting.update(targetForLighting, p1, p2);
    if (this.net) this.lighting.updateTeammates(this.players, this.player);

    // Player Updates
    // Online host: own character on keyboard/mouse, remote ones as reported
    if (this.net) this.net.host.updatePlayers(effectiveScale, aimX, aimZ, autoFiring);
    else this.players.forEach((p, index) => {
      // Pass global input to all players. Player class handles ID-based key filtering.

      // Determine Aim Target
      let pAimX, pAimZ;
      let targetFound = false;

      if (index === 0) {
        // P1 uses calculated aim (Mouse or Auto-Aim)
        pAimX = aimX;
        pAimZ = aimZ;
      } else {
        // P2 uses Auto-Aim ONLY (Nearest Enemy)
        const nearestP2 = this.targetingSystem.findTarget(p);

        if (nearestP2) {
          pAimX = nearestP2.x + nearestP2.width / 2;
          pAimZ = nearestP2.y + nearestP2.height / 2;
          targetFound = true;
        } else {
          // No target: Aim forward or keep last?
          // Default aim direction: Movement direction or forward.
          pAimX = p.x;
          pAimZ = p.y - 100; // Default up
          targetFound = false;
        }
      }

      p.update(this.input, pAimX, pAimZ, this.rendering.camYaw || 0, effectiveScale);

      // Shooting
      // P1: Manual or Auto (Inherits from Q toggle)
      if (index === 0) {
        // autoFiring is true if Autoshoot system found a target and is enabled
        if (p.shoot(this.input.mouseDown || autoFiring)) {
          this.bulletManager.createPlayerBullets(p);
        }
      }

      // P2 Always Autoshoots at Nearest Enemy
      if (index === 1 && !p.isDowned && p.health > 0 && targetFound) {
        if (p.shoot(true)) {
          this.bulletManager.createPlayerBullets(p);
        }
      }
    });

    // Resurrection Logic (Multiplayer Only)
    // Delegated to ResurrectionSystem
    if (this.net) {
      this.net.host.updateRevives(effectiveScale);
    } else if (this.isMultiplayer && this.state === 'playing') {
      this.resurrectionSystem.update(this.players, this.input, effectiveScale);
    }

    // Camera Logic (Average Position or P1?)
    // "Two players will appear on screen... close enough to share light".
    // Camera should probably center on midpoint.



    if (this.gameOverPending) {
      // Death sequence: no new enemies while the world is frozen
    } else if (this.trainingMode) {
      // Training Mode: Maintain constant dummy population
      this.enemySpawner.updateTrainingMode(this.player);
    } else {
      // Normal Wave Logic
      this.spawnTimer += effectiveScale;
      if (this.spawnTimer >= this.spawnRate) {
        this.spawnTimer = 0;

        // Check max enemies limit (corpses don't count against the cap)
        const maxEnemies = this.customMaxEnemies || 9999;
        let aliveCount = 0;
        for (const e of this.enemies) {
          if (!e.isDying) aliveCount++;
        }
        if (aliveCount < maxEnemies) {
          const anchor = this.net ? this.net.host.spawnAnchor() : this.player;
          this.enemySpawner.spawn(this.wave, anchor, this.customEnemies, standingPlayers(this.players).length);
        }
      }
    }

    this.difficultyTimer += effectiveScale;
    // Only increase difficulty (spawn rate decrease) if NOT using custom spawn rate
    if (this.difficultyTimer >= WAVE_DURATION) {
      this.difficultyTimer = 0;
      this.wave++;
      audio.sfx.wave();

      if (!this.customSpawnRate) {
        this.spawnRate = Math.max(MIN_SPAWN_RATE, this.spawnRate - SPAWN_RATE_DECREASE);
      }
    }

    const playerBounds = this.player.getBounds();
    let speedMod = (this.weather && this.weather.weatherState === 'active') ? (1 - WEATHER_SLOW_AMOUNT) : 1;

    // Populate Spatial Hash

    this.spatialHash.clear();
    for (const enemy of this.enemies) {
      // Dying corpses are visual-only: no collisions, bullets, or targeting
      if (!enemy.isDying) this.spatialHash.insert(enemy);
    }

    // --- Enemy Updates (Delegate to Manager) ---
    this.enemyManager.update(effectiveScale, playerBounds, speedMod);

    // --- System Updates ---
    // Update physics simulation with scaled delta time to maintain consistency during slow-motion.
    this.physicsSystem.update(dt * this.timeScale * this.timeDilation);

    // Update game systems (Bullets, Items, Particles) with the effective time scale (including DT correction).
    this.bulletManager.update(this.players, this.enemies, effectiveScale, this.friendlyFire);
    this.itemManager.update(effectiveScale);
    this.particleManager.update();

    this.ui.updateHUD();
  }



  /**
   * The render quality changed mid-run (Auto found the frames slow, or the pause menu's Quality): all of it now,
   * the ground, the shadows and the direct draw too, not at the next run. Every program changes, so off line the
   * run holds still behind the loading screen while they compile; online the world goes on, so they compile as
   * they are first drawn (a hitch, once). A tablet Auto turned Low mid-run kept High's ground and shadows and
   * played at 15 fps, where a run started on Low held 68.
   */
  applyQualityNow() {
    const r = this.rendering;
    if (!r || !r.applyShading || r.shading === r.quality) return;
    if (!['playing', 'paused', 'frozen'].includes(this.state) || this.warmingShaders) return; // at the next run's start
    r.applyShading(this);
    if (this.net) return;
    this.shaderWarmup = this.holdForShaders();
  }

  /** The run held still behind the loading screen while its programs compile. */
  holdForShaders() {
    const hold = this.qualityHold = {}; // its own: a hold a restart left behind never ends the next one
    return warmUpShaders(this).finally(() => {
      if (this.qualityHold !== hold) return;
      this.qualityHold = false;
      this.lastTime = performance.now(); // the hold's time is not the world's
      this.applyQualityNow(); // another quality picked meanwhile
    });
  }

  /**
   * A run's shader warm-up. On Auto at High, off line, it ends with a few whole frames timed under the loading
   * screen: if every one is slow the run turns Low there and compiles once more, instead of playing slow and
   * stopping for it mid-run. Online the world goes on meanwhile, so there Auto only watches the run's frames.
   */
  async warmUpRun() {
    this.qualityHold = false; // a run left while it was held
    const r = this.rendering;
    const hold = {}; // the world waits from the timed frames on: on a slow device they and the second compile take seconds
    const probe = r && r.qualityAuto && r.quality !== 'low' && !this.net ? () => { this.qualityHold = hold; } : null;
    const made = await warmUpShaders(this, { probe });
    if (this.qualityHold === hold) {
      this.qualityHold = false;
      this.lastTime = performance.now();
      if (made.slow && r.qualityAuto && this.state !== 'start') {
        r.lowerQualityNow();
        r.applyShading(this);
        return this.holdForShaders(); // before any frame is drawn: the loading screen stays up
      }
    }
    // Quality picked in the pause menu while the loading screen was up: the rest of it now
    if (!this.warmingShaders) this.applyQualityNow();
    return made;
  }

  /**
   * Renders the 3D scene, updating fog, camera, and all visible meshes.
   */
  render3D(dt = 16) {
    // drawn before the warm-up made them (it makes them a frame at a time; this runs in its frames too)
    if (!this.warmingShaders && this.runLookSteps && this.runLookSteps.length) this.finishRunLook(true);
    this.rendering.updateFog(this.baseFogDensity, 800, DEFAULT_FOG_DENSITY);


    // Camera System Update
    if (this.cameraSystem) {
      // Online: each screen follows its own player
      this.cameraSystem.update(dt, this.net ? [this.player] : this.players, this.state);
    }

    const target = this.lighting.getCursorTarget();

    // Cut props away between the camera and the players this screen steers
    if (this.obstacleView) this.obstacleView.update(this.net ? [this.player] : this.players, this.rendering.camera3D);
    // Real grass round the players, as far as their light reaches (the plains)
    if (this.grassField) this.grassField.update(this.net ? [this.player] : this.players, this.rendering.camera3D);

    // Calculate animation delta (0 if paused/frozen)
    const animDelta = (this.state === 'playing' ? this.timeScale * this.timeDilation : 0) * dt;
    // Update mesh for ALL players
    this.players.forEach(p => p.updateMesh(animDelta));

    // Level-up invigoration runs on real time while gameplay is frozen.
    // Must run after updateMesh so its body glow overrides the restore pass.
    if (this.levelUpEffect) this.levelUpEffect.update(dt);

    // Skill card pick cinematic (DOM clone + overlay particles + resume ramp)
    if (this.skillCardEffect) this.skillCardEffect.update(dt);

    // Downed player's level-up dust (orbit + scatter, no invigoration)
    if (this.downedLevelUpDust) this.downedLevelUpDust.update(dt);

    // Keep the status toast ([Q] Autoshoot etc.) anchored under the player
    if (this.ui && this.ui.updateStatusMessagePosition) this.ui.updateStatusMessagePosition();

    // Keep the GAME OVER banner anchored above the downed player
    if (this.ui && this.ui.updateGameOverBannerPosition) this.ui.updateGameOverBannerPosition();

    // 2P: "PLAYER X IS DOWN" rescue call above a downed teammate
    if (this.ui && this.ui.updateDownedBanner) this.ui.updateDownedBanner();

    // Update Instanced Renderer (Batches all enemies)
    // Fog of war: enemies show inside the cursor light or any teammate's light
    const lights = lightSources(this.players, this.player, this.lighting.getCursorTarget());
    this.instancedRenderer.update(this.enemies, animDelta, lights);

    // Bullet logic runs once per tick in update() — a second update here
    // would advance bullets per render frame (frame-rate dependent speed).

    // Update Overlay Visuals (Heath Bars)
    this.healthBarSystem.update(this.rendering.camera3D, lights, this.enemies);
    if (this.overheadUI) this.overheadUI.update();

    this.bulletManager.updateMeshes();
    this.itemManager.updateMeshes();
    if (this.minimap) this.minimap.update();
    // Shake applied in CameraSystem update() now, but needs to be called per frame? 
    // Wait, update() does logic. render3D does interpolate.
    // The cameraSystem.update() includes applyShake().
    // While the run's shaders compile (ShaderWarmup.js), drawing would wait
    // on them: the loading bar shows instead
    this.runLoading.update(this);
    if (this.warmingShaders) return;
    // the FPS overlay's GPU row times the drawing alone: WebGL's timer counts the GPU waiting on the CPU, so
    // around all of render3D it read the CPU's work placing foes and grass as GPU time (Last Stand's figure is
    // its passes' own timestamps)
    const timer = this.ui && this.ui.gpuTimer;
    if (timer) timer.begin();
    this.rendering.render();
    if (timer) timer.end();
  }

  onEnemyDeath(enemy) {
    // Guard against double-kills in the same frame (pierce + splash, etc.)
    if (enemy.isDying) return;

    if (enemy.type === 'tank') {
      this.cameraSystem.addShake(5);
    }
    this.kills++;
    this.stats.enemiesKilled[enemy.type]++;
    this.particleManager.create(enemy.x, enemy.y, '#ff0000', PARTICLE_COUNT_DEATH);
    this.itemManager.spawnXP(enemy.x, enemy.y, enemy.xpValue);

    this.runSouls = (this.runSouls || 0) + (enemy.soulsValue || 0);

    // The corpse topples and fades; EnemyManager removes it when done.
    this.healthBarSystem.unregister(enemy);
    enemy.startDeath();
    audio.sfx.death(enemy.type, enemy.x, enemy.y);
  }

  gameOver() {
    if (this.state === 'gameover' || this.gameOverPending) return;

    // Single player: don't cut straight to the modal — let the downed
    // animation play out first (delay handled in update()).
    if (!this.isMultiplayer) {
      this.gameOverPending = true;
      this.gameOverTimer = GAMEOVER_DOWNED_DELAY;

      // Cinematic: GAME OVER banner slams in above the downed player
      if (this.ui && this.ui.showGameOverBanner) this.ui.showGameOverBanner();
      if (this.cameraSystem) this.cameraSystem.addShake(8);

      // A click during the wait skips ahead to the menu scaffold (the
      // hand-off animation still plays — the click only cuts the wait).
      // mousedown (not held state) so the fire button held at death
      // doesn't insta-skip; the player must click fresh.
      this.skipDeathWaitListener = () => {
        if (this.gameOverPending) this.gameOverTimer = 0;
        this.skipDeathWaitListener = null;
      };
      window.addEventListener('pointerdown', this.skipDeathWaitListener, { once: true });
      return;
    }

    this.sessionManager.gameOver();
  }

  win() {
    this.sessionManager.win();
  }

  // Input/State methods (togglePause, toggleFreeze, handleFrozenState, etc) 
  // have been moved to GameInputSystem. Checks in update() call them. 
  // However, `win`, `gameOver`, `win` still manipulate state directly.
  // We can keep specific helpers if needed, but the bulk logic is extracted.


  updateGlobalLights() {
    this.lighting.updateGlobalLights(this.player);
  }

  loadPreviousStats() {
    return this.persistence.loadPreviousStats();
  }

  saveCurrentStats() {
    this.persistence.saveRun(this.player.level);
  }

  loadMetaProgress() {
    return this.persistence.loadMetaProgress();
  }

  saveMetaProgress() {
    this.persistence.saveMeta(this.metaProgress);
  }

  getRunSouls() {
    return Math.floor(this.kills / 5) + Math.max(0, (this.player.level - 1) * 2);
  }

}
