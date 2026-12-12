// ==================== UI MANAGEMENT ====================
import { updateHUD } from './ui-hud.js';
import { showLevelUpScreen } from './ui-levelup.js';
import { showGameOverStats } from './ui-gameover.js';
import { showMetaUpgrades, showResetConfirmation, performMetaReset } from './ui-meta.js';
import { showGuide } from './ui-modals.js';
import { showPauseScreen, resumeGame } from './ui-pause.js';
import { CustomGameUI } from './ui-custom.js';
import { DOMCache } from './DOMCache.js';
import * as THREE from 'three';
import { audio } from './audio/index.js';
import { escapeHtml } from './net/util.js';
import { canvasRect as readCanvasRect } from './ui/canvasRect.js';
import { OnlineUI } from './ui-online.js';
import { FpsCounter } from './ui/FpsCounter.js';
import { GpuTimer } from './ui/GpuTimer.js';
import { GameoverWorldView } from './ui/GameoverWorldView.js';
import { PartnerMarkers, sideOf, covers, cssColor } from './ui/PartnerMarkers.js';
import { WhatsNew } from './ui/WhatsNew.js';
import { Trophies } from './ui/Trophies.js';

/** Moves a box along one line (vertical when `vertical`), both ways, to the nearest place clear of `rects`. */
function slideAlong(x, y, hw, hh, lane, vertical, rects, pad = 8) {
  if (!covers(x, y, hw, hh, rects, pad)) return { x, y };
  for (let k = 4; k < 2000; k += 4) {
    for (const d of [k, -k]) {
      const px = vertical ? x : x + d, py = vertical ? y + d : y;
      if (vertical ? (py - hh < lane.top || py + hh > lane.bottom) : (px - hw < lane.left || px + hw > lane.right)) continue;
      if (!covers(px, py, hw, hh, rects, pad)) return { x: px, y: py };
    }
  }
  return { x, y };
}

/** The GPU as the browser names it, without ANGLE's wrapping ("ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti (0x...) ...)"). */
function gpuNameOf(renderer) {
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const raw = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  const angle = raw.match(/^ANGLE \([^,]*, (.*?)(?: \(0x[0-9a-f]+\))?(?: Direct3D.*| OpenGL.*| Metal.*| Vulkan.*)?, [^,]*\)$/i);
  return angle ? angle[1].trim() : raw;
}
import { SegmentedControl } from './ui/SegmentedControl.js';
import { ColorPicker } from './ui/ColorPicker.js';

export class UIManager {
  constructor(game) {
    this.game = game;
    this.dom = new DOMCache();
    this.customGameUI = new CustomGameUI(game, this.dom);
    this.customSkills = {};
    this.customEnemies = {
      basic: true,
      fast: true,
      tank: true,
      shooter: true,
      ice: true
    };
    this.customBiome = { value: null };
    this.setupEventHandlers();
    this.setupSpeedControls();
    this.setupSoundControls();
    this.setupFpsCounter();
    this.setupColorPickers();
    this.setupMainParallax();
    this.setupSpeedControls();
    this.setupMainParallax();
    this.updateMainMenuSouls();

    // Online co-op lobby (only where a rooms service exists)
    this.online = new OnlineUI(game, this);
    this.online.setup();

    // Multiplayer Queue
    this.levelUpQueue = [];
    this.isLevelUpActive = false;
  }

  // ... (unchanged methods)

  // Replaced loose function calls with method calls
  renderCustomSkillSelection() {
    this.customGameUI.renderSkillSelection(this.customSkills, () => {
      this.renderCustomSkillSelection();
    });
  }

  renderCustomEnemySelection() {
    this.customGameUI.renderEnemySelection(this.customEnemies, () => {
      this.renderCustomEnemySelection();
    });
  }

  renderCustomBiomeSelection() {
    this.customGameUI.renderBiomeSelection(this.customBiome, () => {
      this.renderCustomBiomeSelection();
    });
  }

  setupSpeedControls() {
    // Initialize buttons based on current speed
    this.updateSpeedButtons(this.game.timeScale || 1.0);

    const speedBtns = document.querySelectorAll('.speed-btn');
    speedBtns.forEach(btn => {
      btn.onclick = (e) => {
        const speed = parseFloat(e.target.dataset.speed);
        this.game.timeScale = speed;

        // Save to persistence
        this.game.metaProgress.gameSpeed = speed;
        this.game.saveMetaProgress();

        this.updateSpeedButtons(speed);
      };
    });
  }

  // Two volume rows (Sound FX, Music) on the start screen and pause menu;
  // [M] mutes everything without touching either level
  setupSoundControls() {
    const meta = this.game.metaProgress;
    const save = () => {
      meta.sfxVolume = audio.sfxVolume;
      meta.musicVolume = audio.musicVolume;
      meta.soundMuted = audio.muted;
      delete meta.soundVolume; // pre-split single setting
      this.game.saveMetaProgress();
      this.updateSoundButtons();
    };

    this.updateSoundButtons();
    this.setupSoundMenus();
    document.querySelectorAll('.sound-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        // Picking a level also unmutes: the player clearly wants to hear it
        audio.setVolumes({ [btn.dataset.channel]: parseFloat(btn.dataset.volume), muted: false });
        save();
      });
    });

    // [M] and the speaker half of each Sound pill toggle mute-all
    const toggleMute = () => {
      audio.setVolumes({ muted: !audio.muted });
      save();
    };
    document.querySelectorAll('.sound-mute-toggle').forEach(btn => {
      btn.addEventListener('click', toggleMute);
    });

    window.addEventListener('keydown', (e) => {
      if (e.repeat || e.key.toLowerCase() !== 'm') return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      toggleMute();
      if (this.showStatusMessage && this.game.state === 'playing') {
        this.showStatusMessage(audio.muted ? '[M] Sound: OFF' : '[M] Sound: ON', 1500);
      }
    });
  }

  // Every player colour choice (2P lobby, online): preset swatches plus a custom colour. A lobby card takes its
  // player's colour as its accent.
  setupColorPickers() {
    document.querySelectorAll('.color-picker').forEach(el => {
      new ColorPicker(el, { accentOn: el.closest('.lobby-player') });
    });
  }

  // The frame-rate overlay: the pause menu's FPS counter choice picks its size (Off | Mini | Full), kept in metaProgress.
  // A click on it copies a performance report; the game's part of it is said here.
  setupFpsCounter() {
    const game = this.game;
    const count = (a) => (Array.isArray(a) ? a.length : 0);
    // Off-screen teammates: an arrow on the screen's edge each (js/ui/PartnerMarkers.js)
    this.partnerMarkers = new PartnerMarkers(this.game);
    this.fpsCounter = new FpsCounter(this.dom.fpsCounter, {
      frameContext: () => {
        const bits = [game.state, `wave ${game.wave ?? '-'}`, `enemies ${count(game.enemies)}`,
          `bullets ${count(game.bulletManager?.bullets)}`, `particles ${count(game.particleManager?.particles)}`];
        if (this.isLevelUpActive) bits.push('level-up screen');
        if (game.levelUpEffect?.isPlaying()) bits.push('level-up effect');
        if (game.skillCardEffect?.isPlaying()) bits.push('card effect');
        return bits.join(', ');
      },
      live: () => {
        const r = game.rendering?.renderer;
        if (!r) return null;
        if (!this.gpuName) this.gpuName = gpuNameOf(r);
        const gl = r.getContext(), info = r.info;
        const draws = game.frameDraws || { calls: 0, tris: 0 };
        return {
          gpu: this.gpuTimer ? this.gpuTimer.ms : NaN,
          calls: draws.calls,
          tris: draws.tris,
          progs: info.programs?.length ?? 0,
          late: game.lateShaders || 0,
          geo: info.memory.geometries,
          tex: info.memory.textures,
          canvas: `${gl.drawingBufferWidth}×${gl.drawingBufferHeight} @${r.getPixelRatio().toFixed(2)} · ${game.rendering.quality === 'low' ? 'Low' : 'High'} (${game.rendering.qualityWhy})`,
          ents: `${count(game.enemies)} / ${count(game.bulletManager?.bullets)} / ${count(game.particleManager?.particles)}`,
          gpuName: `WebGL 2 · ${this.gpuName}`
        };
      },
      describe: () => {
        const r = game.rendering?.renderer;
        const lines = [];
        if (r) {
          const info = r.info, gl = r.getContext();
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
          const draws = game.frameDraws || { calls: 0, tris: 0 };
          lines.push(`CPU ${this.fpsCounter.recentWork().toFixed(2)} ms | GPU ${this.gpuTimer && Number.isFinite(this.gpuTimer.ms) ? this.gpuTimer.ms.toFixed(2) + ' ms' : 'n/a'}`
            + ` | draw calls ${draws.calls} | triangles ${draws.tris}`);
          lines.push(`Shader programs ${info.programs?.length ?? '?'} (compiled mid-run ${game.lateShaders || 0})`
            + ` | geometries ${info.memory.geometries} | textures ${info.memory.textures}`);
          lines.push(`Canvas ${gl.drawingBufferWidth}x${gl.drawingBufferHeight} | pixel ratio ${r.getPixelRatio()} | GPU ${gpu}`
            + ` | quality ${game.rendering.quality} (${game.rendering.qualityWhy})`);
        }
        lines.push(`State ${game.state} | biome ${game.currentBiome?.name ?? '-'} | wave ${game.wave ?? '-'}`
          + ` | players ${count(game.players)} | online ${game.net ? 'yes' : 'no'} | speed ${game.timeScale ?? '-'}`);
        lines.push(`Enemies ${count(game.enemies)} | bullets ${count(game.bulletManager?.bullets)}`
          + ` | items ${count(game.itemManager?.items)} | particles ${count(game.particleManager?.particles)}`);
        return lines;
      }
    });
    this.gpuTimer = null; // made by the game loop once the renderer is (it comes after the UI)
    this.fpsCounter.setSize(this.game.metaProgress.fpsCounter || 'off');
    this.fpsSize = new SegmentedControl(document.getElementById('fps-counter-size'), {
      value: this.fpsCounter.size,
      onChange: (size) => {
        this.fpsCounter.setSize(size);
        this.game.metaProgress.fpsCounter = this.fpsCounter.size;
        this.game.saveMetaProgress();
      }
    });
  }

  // The pause menu's Render quality (js/Quality.js): Auto | High | Low, kept in this browser by the renderer,
  // which is made after the UI (game.js calls this once it is)
  setupQualitySetting() {
    const rendering = this.game.rendering;
    if (!rendering || this.qualitySeg) return;
    this.qualitySeg = new SegmentedControl(document.getElementById('render-quality'), {
      value: rendering.qualitySetting,
      onChange: (setting) => {
        rendering.setQualitySetting(setting);
        this.game.applyQualityNow(); // the ground and shadows too, behind the loading screen
        this.game.slowWatch = null; // Auto measures afresh
      }
    });
    // Profile this spot (js/ui/SpotProfiler.js): off line, from the pause menu
    const profile = document.getElementById('profile-spot-btn');
    if (profile && !this.profileWired) {
      this.profileWired = true;
      profile.addEventListener('click', () => { if (this.game.spotProfiler) this.game.spotProfiler.start(); });
    }
  }

  // The chevron half of each Sound pill opens a popover with both volume rows.
  // Outside click or Escape closes it; Escape is swallowed so it
  // doesn't also resume the game from the pause menu.
  setupSoundMenus() {
    const menus = [...document.querySelectorAll('.sound-menu')];
    const setOpen = (menu, open) => {
      menu.classList.toggle('open', open);
      menu.querySelector('.sound-menu-toggle').setAttribute('aria-expanded', String(open));
    };
    const closeAll = () => menus.forEach(m => setOpen(m, false));

    menus.forEach(menu => {
      menu.querySelector('.sound-menu-toggle').addEventListener('click', (e) => {
        e.stopPropagation();
        const open = !menu.classList.contains('open');
        closeAll();
        setOpen(menu, open);
      });
    });

    document.addEventListener('pointerdown', (e) => {
      if (!e.target.closest || !e.target.closest('.sound-menu')) closeAll();
    });

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !menus.some(m => m.classList.contains('open'))) return;
      closeAll();
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);

    this.closeSoundMenus = closeAll;
    this.setupPauseSettingsMenu();
  }

  // The pause menu's settings (FPS counter, quality, performance) sit behind a Settings pill across the title from
  // Sound, which opens them as a dropdown. The two pills are matched in width each time the menu shows.
  setupPauseSettingsMenu() {
    const menu = document.querySelector('#pause-modal .settings-menu');
    if (!menu) return;
    const toggles = [...menu.querySelectorAll('.settings-toggle')];
    const setOpen = (open) => {
      menu.classList.toggle('open', open);
      toggles.forEach(t => t.setAttribute('aria-expanded', String(open)));
    };
    toggles.forEach(t => t.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.closeSoundMenus) this.closeSoundMenus();
      setOpen(!menu.classList.contains('open'));
    }));
    document.addEventListener('pointerdown', (e) => {
      if (!e.target.closest || !e.target.closest('#pause-modal .settings-menu')) setOpen(false);
    });
    // Esc closes the dropdown first, not the menu
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !menu.classList.contains('open')) return;
      setOpen(false);
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);
    window.addEventListener('resize', () => this.matchPausePills());
    // a pill's content can still change width (fonts arriving, the menu's zoom settling): match again,
    // a frame later so the observer never loops
    if (window.ResizeObserver) {
      let queued = false;
      const again = new ResizeObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; this.matchPausePills(); });
      });
      menu.querySelectorAll('.settings-split .btn').forEach(b => again.observe(b));
      document.querySelectorAll('#pause-modal .sound-split .btn').forEach(b => again.observe(b));
    }
    this.closePauseSettings = () => setOpen(false);
  }

  /** The Settings pill matches the Sound pill across the title (one style, so one height): both take the wider's width. */
  matchPausePills() {
    const header = document.querySelector('#pause-modal .pause-header');
    const modal = this.dom.pauseModal;
    if (!header || !modal || modal.classList.contains('hidden')) return;
    const pills = [header.querySelector('.sound-split'), header.querySelector('.settings-split')].filter(Boolean);
    if (pills.length !== 2) return;
    pills.forEach(p => { p.style.minWidth = ''; });
    // the computed width: fractional, in the same box min-width sets, and untouched by the menu's tilt
    const w = Math.max(...pills.map(p => parseFloat(getComputedStyle(p).width)));
    pills.forEach(p => { p.style.minWidth = `${w}px`; });
  }

  updateSoundButtons() {
    document.querySelectorAll('.sound-btn').forEach(btn => {
      const level = btn.dataset.channel === 'music' ? audio.musicVolume : audio.sfxVolume;
      btn.classList.toggle('active', !audio.muted && parseFloat(btn.dataset.volume) === level);
    });
    // Muted (or both channels Off): the toggle's speaker shows an X and
    // the rows outline their Off button (see .sound-menu in _buttons.scss)
    const silent = audio.muted || (audio.sfxVolume === 0 && audio.musicVolume === 0);
    document.querySelectorAll('.sound-menu').forEach(menu => {
      menu.classList.toggle('muted', audio.muted);
      menu.classList.toggle('silent', silent);
      const mute = menu.querySelector('.sound-mute-toggle');
      if (mute) mute.setAttribute('aria-pressed', String(audio.muted));
    });
  }

  updateSpeedButtons(activeSpeed) {
    document.querySelectorAll('.speed-btn').forEach(btn => {
      const btnSpeed = parseFloat(btn.dataset.speed);
      if (activeSpeed === btnSpeed) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
  }

  updateMainMenuSouls() {
    // the lobbies' Upgrades buttons show the souls to spend
    for (const el of document.querySelectorAll('[data-souls-count]')) el.textContent = String(this.game.totalSouls || 0);
    if (this.dom.mainSoulsDisplay && this.dom.mainSoulsCount) {
      const souls = this.game.totalSouls || 0;
      this.dom.setText(this.dom.mainSoulsCount, souls);
      this.dom.show(this.dom.mainSoulsDisplay);
    }
  }

  setupEventHandlers() {
    this.dom.startBtn.onclick = () => {
      this.dom.hide(this.dom.startScreen);
      this.game.debugWeather = false;
      // Clear any previous custom settings so we get a pure random start
      this.game.customEnemies = null;
      this.game.customSkills = null;
      this.game.customBiome = null;
      this.game.customSpawnRate = null;
      this.game.customMaxEnemies = null;
      this.game.playerColors = null; // Lobby colors are a co-op choice
      this.game.isMultiplayer = false; // Reset to single player
      this.game.startSoon();
    };

    this.dom.metaBtn.onclick = () => {
      this.showMetaUpgrades();
    };
    // Both lobbies' Upgrades: the upgrades over the lobby, which stays open (and its room joined) under them
    for (const [id, from] of [['lobby-upgrades-btn', 'lobby'], ['online-upgrades-btn', 'online']]) {
      const btn = document.getElementById(id);
      if (btn) btn.onclick = () => {
        this.metaFrom = from;
        this.dom.metaModal.classList.add('over-lobby');
        this.showMetaUpgrades();
      };
    }

    this.dom.guideBtn.onclick = () => {
      this.showGuide();
    };

    this.whatsNew = new WhatsNew({
      onOpen: () => this.dom.hide(this.dom.startScreen),
      onClose: () => { if (this.game.state === 'start') this.dom.show(this.dom.startScreen); }
    });
    this.trophies = new Trophies({ // attached to Cassette by js/game.js once that exists
      onOpen: () => this.dom.hide(this.dom.startScreen),
      onClose: () => { if (this.game.state === 'start') this.dom.show(this.dom.startScreen); }
    });

    this.dom.closeGuideBtn.onclick = () => {
      this.dom.hide(this.dom.guideModal);

      // Return to start screen
      if (this.game.state === 'start') {
        this.dom.show(this.dom.startScreen);
      }
    };

    this.dom.closeGuideX.onclick = () => {
      this.dom.hide(this.dom.guideModal);

      // Return to start screen
      if (this.game.state === 'start') {
        this.dom.show(this.dom.startScreen);
      }
    };

    this.dom.customBtn.onclick = () => {
      this.dom.hide(this.dom.startScreen);
      this.renderCustomEnemySelection();
      this.renderCustomSkillSelection();
      this.renderCustomBiomeSelection();
      this.dom.show(this.dom.customModal);
    };

    if (this.dom.multiplayerBtn) {
      this.dom.multiplayerBtn.onclick = () => {
        this.dom.hide(this.dom.startScreen);
        // Restore the last-used co-op colors (persisted in meta progress)
        const saved = this.game.metaProgress.lobbyColors;
        if (saved && saved.length === 2) {
          const p1Input = document.getElementById('p1-color');
          const p2Input = document.getElementById('p2-color');
          if (p1Input && saved[0]) p1Input.value = saved[0];
          if (p2Input && saved[1]) p2Input.value = saved[1];
        }
        this.dom.show(this.dom.lobbyModal);
      };
    }

    if (this.dom.startCoopBtn) {
      this.dom.startCoopBtn.onclick = () => {
        this.dom.hide(this.dom.lobbyModal);
        this.game.debugWeather = false;
        // Clear custom stuffs
        this.game.customEnemies = null;
        this.game.customSkills = null;
        this.game.customBiome = null;
        this.game.customSpawnRate = null;
        this.game.customMaxEnemies = null;

        // Enable Multiplayer Flag
        this.game.isMultiplayer = true;

        // Custom Colors
        const p1Color = document.getElementById('p1-color').value;
        const p2Color = document.getElementById('p2-color').value;
        this.game.playerColors = [p1Color, p2Color];

        // Remember the choices for the next session
        this.game.metaProgress.lobbyColors = [p1Color, p2Color];
        this.game.saveMetaProgress();

        this.game.startSoon();
      };
    }

    if (this.dom.closeLobbyModal) {
      this.dom.closeLobbyModal.onclick = () => {
        this.dom.hide(this.dom.lobbyModal);
        this.dom.show(this.dom.startScreen);
      };
    }

    this.dom.startCustomBtn.onclick = () => {
      this.dom.hide(this.dom.customModal);
      this.game.customEnemies = { ...this.customEnemies };
      this.game.customSkills = { ...this.customSkills }; // Pass selected skills
      this.game.customBiome = this.customBiome.value; // Pass selected biome
      this.game.debugWeather = this.dom.debugWeatherCheck.checked;

      // New Game Mode Flags
      const is2P = document.getElementById('custom-2p-check').checked;
      const friendlyFire = document.getElementById('custom-friendly-fire-check').checked;

      this.game.isMultiplayer = is2P;
      this.game.friendlyFire = is2P && friendlyFire;
      // Custom mode has no color pickers — don't inherit lobby colors
      this.game.playerColors = null;

      const rateVal = parseFloat(this.dom.customSpawnRateInput.value);
      this.game.customSpawnRate = isNaN(rateVal) ? null : rateVal;

      const maxVal = parseInt(this.dom.customMaxEnemiesInput.value);
      this.game.customMaxEnemies = isNaN(maxVal) ? null : maxVal;

      this.game.startSoon();
    };

    // Toggle Friendly Fire based on 2P check
    const p2Check = document.getElementById('custom-2p-check');
    const ffCheck = document.getElementById('custom-friendly-fire-check');
    if (p2Check && ffCheck) {
      p2Check.onchange = () => {
        ffCheck.disabled = !p2Check.checked;
        if (!p2Check.checked) ffCheck.checked = false;
      };
    }

    // Close Button (X)
    if (this.dom.closeCustomModal) {
      this.dom.closeCustomModal.onclick = () => {
        this.dom.hide(this.dom.customModal);
        this.dom.show(this.dom.startScreen); // Return to start
      };
    }

    // Custom Game Speed Buttons are handled globally by setupSpeedControls()

    // Game Over Exit Buttons
    const exitGameOver = () => {
      if (this.game.net) {
        this.online.backToLobby();
        return;
      }
      this.dom.hide(this.dom.gameoverModal);
      this.game.reset();
      this.game.state = 'start';
      this.dom.show(this.dom.startScreen);
      this.updateMainMenuSouls();
    };

    if (this.dom.closeGameoverX) {
      this.dom.closeGameoverX.onclick = exitGameOver;
    }

    // The menu's View Scene button hides the pane to see the frozen world and move the camera (pill / Esc / tap brings it back)
    this.gameoverWorldView = new GameoverWorldView(this.dom.gameoverModal, this.game);

    this.dom.resetMetaBtn.onclick = () => {
      this.showResetConfirmation();
    };

    this.dom.confirmResetBtn.onclick = () => {
      this.dom.hide(this.dom.resetConfirmModal);
      this.performMetaReset();
    };

    this.dom.cancelResetBtn.onclick = () => {
      this.dom.hide(this.dom.resetConfirmModal);
    };

    this.dom.closeMetaBtn.onclick = () => this.closeMetaUpgrades();

    // Pause screen buttons
    this.dom.resumeBtn.onclick = () => {
      this.resumeGame();
    };

    this.dom.restartPauseBtn.onclick = () => {
      this.dom.hide(this.dom.pauseModal);
      if (this.game.cassette) this.game.cassette.onRunQuit('restart');

      // If custom game, return to custom config screen
      if (this.game.customEnemies) {
        const wasCustom = this.game.customEnemies;
        const wasBiome = this.game.customBiome;
        this.game.reset();

        // Restore enemy selection
        this.customEnemies = { ...wasCustom };
        this.customBiome = { value: wasBiome };
        this.renderCustomEnemySelection();
        this.renderCustomSkillSelection();
        this.renderCustomBiomeSelection();

        this.dom.show(this.dom.customModal);
      } else {
        this.game.reset();
        this.game.startSoon();
      }
    };

    this.dom.exitPauseBtn.onclick = () => {
      if (this.game.cassette) this.game.cassette.onRunQuit('menu');
      if (this.game.net) {
        this.online.leaveToMenu();
        return;
      }
      this.dom.hide(this.dom.pauseModal);
      this.game.reset();
      this.game.state = 'start';
      this.dom.show(this.dom.startScreen);
      this.updateMainMenuSouls(); // Update when returning to menu
    };

    // Keyboard Navigation (Escape to close overlays)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {

        // 1. Reset Confirmation (Highest Priority)
        if (this.dom.resetConfirmModal && !this.dom.resetConfirmModal.classList.contains('hidden')) {
          this.dom.hide(this.dom.resetConfirmModal);
          return;
        }

        // 2. Permanent Upgrades (Meta)
        if (this.dom.metaModal && !this.dom.metaModal.classList.contains('hidden')) {
          this.closeMetaUpgrades();
          return;
        }

        // 3. Custom Game Config
        if (this.dom.customModal && !this.dom.customModal.classList.contains('hidden')) {
          this.dom.hide(this.dom.customModal);
          this.dom.show(this.dom.startScreen);
          return;
        }

        // 4. Guide Modal
        if (this.dom.guideModal && !this.dom.guideModal.classList.contains('hidden')) {
          this.dom.hide(this.dom.guideModal);
          if (this.game.state === 'start') {
            this.dom.show(this.dom.startScreen);
          }
          return;
        }

        // 4b. What's new, Trophies
        if (this.whatsNew && this.whatsNew.isOpen()) {
          this.whatsNew.close();
          return;
        }
        if (this.trophies && this.trophies.isOpen()) {
          this.trophies.close();
          return;
        }

        // 5. Lobby Modal
        if (this.dom.lobbyModal && !this.dom.lobbyModal.classList.contains('hidden')) {
          this.dom.hide(this.dom.lobbyModal);
          this.dom.show(this.dom.startScreen);
          return;
        }

        // 5b. Online lobby (leaves the room)
        if (this.online && this.online.isOpen()) {
          this.online.close();
          return;
        }

        // 6. Game Over Screen -> Main Menu
        if (this.dom.gameoverModal && !this.dom.gameoverModal.classList.contains('hidden')) {
          // Menu hidden to look at the world: Esc only brings it back
          if (this.gameoverWorldView && this.gameoverWorldView.active) {
            this.gameoverWorldView.show();
            return;
          }
          if (this.game.net) {
            this.online.backToLobby();
            return;
          }
          // Reuse the exit logic
          this.dom.hide(this.dom.gameoverModal);
          this.game.reset();
          this.game.state = 'start';
          this.dom.show(this.dom.startScreen);
          this.updateMainMenuSouls();
          return;
        }
      }
    });
  }

  // Delegate to imported functions
  updateHUD() {
    updateHUD(this.game, this.dom);
  }

  showLevelUpScreen(player) {
    if (!player) player = this.game.players ? this.game.players[0] : this.game.player;

    // Bled-out players level silently: no dust turn, no freeze — the
    // level/xp rollover already happened in addXP and that's all they get
    if (player && player.isBledOut) return;

    if (this.isLevelUpActive) {
      this.levelUpQueue.push(player);
      return;
    }

    this.isLevelUpActive = true;

    // Play the invigoration animation (freeze + heal-to-full sweep) first,
    // then present the skill choices.
    const beginFor = (p) => {
      // Downed players take their queue turn as the dust tribute —
      // no invigoration, no modal, no heal; the queue advances when
      // the dust scatters (so 2P level-ups still alternate cleanly)
      if (p.isDowned) {
        if (this.game.downedLevelUpDust) {
          this.game.downedLevelUpDust.play(p, onComplete);
        } else {
          onComplete();
        }
        return;
      }
      if (this.game.levelUpEffect) {
        this.game.levelUpEffect.play(p, () => showLevelUpScreen(this.game, this.dom, p, onComplete));
      } else {
        showLevelUpScreen(this.game, this.dom, p, onComplete);
      }
    };

    const onComplete = () => {
      if (this.levelUpQueue.length > 0) {
        const nextPlayer = this.levelUpQueue.shift();
        // Hide the previous player's choices during the next animation —
        // a lingering modal is clickable and a stray click would re-enter
        // onComplete with an empty queue and unfreeze the game mid-animation
        this.dom.hide(this.dom.levelupModal);
        // Small delay to prevent instant flash or allow UI update
        setTimeout(() => {
          beginFor(nextPlayer);
        }, 100);
      } else {
        this.isLevelUpActive = false;
        this.dom.hide(this.dom.levelupModal);

        // Resume ONLY if not paused by ESC
        if (this.game.state === 'paused' && this.dom.pauseModal.classList.contains('hidden')) {
          if (this.game.gameInputSystem) this.game.gameInputSystem.setFrozen(false);
          this.game.state = 'playing';
        }
      }
    };

    beginFor(player);
  }

  showGameOverStats(souls, isVictory = false) {
    showGameOverStats(this.game, this.dom, souls, isVictory);
  }

  showResetConfirmation() {
    showResetConfirmation(this.game, this.dom);
  }

  performMetaReset() {
    performMetaReset(this.game, this.dom);
  }

  /** Closes the upgrades, back to where they were opened: a lobby (still open under them), else the menus. */
  closeMetaUpgrades() {
    this.dom.hide(this.dom.metaModal);
    this.updateMainMenuSouls(); // Update count on close
    const from = this.metaFrom;
    this.metaFrom = null;
    this.dom.metaModal.classList.remove('over-lobby');
    if (from) return;
    if (this.game.state === 'gameover') {
      this.dom.show(this.dom.gameoverModal);
    } else if (this.game.state === 'start') {
      this.dom.show(this.dom.startScreen);
    }
  }

  showMetaUpgrades() {
    showMetaUpgrades(this.game, this.dom);
  }

  showPauseScreen() {
    // Hide status message immediately to prevent overlap
    if (this.dom.statusMessage) {
      this.dom.statusMessage.style.transition = 'none';
      this.dom.statusMessage.style.opacity = '0';
    }
    if (this.statusMessageTimer) {
      clearTimeout(this.statusMessageTimer);
      this.statusMessageTimer = null;
    }
    // Keep the death banner from floating over the pause menu
    if (this.dom.gameoverBanner) this.dom.gameoverBanner.style.visibility = 'hidden';
    showPauseScreen(this.game, this.dom);
    this.matchPausePills();
  }

  hidePauseScreen() {
    if (this.closePauseSettings) this.closePauseSettings();
    this.dom.hide(this.dom.pauseModal);
  }

  resumeGame() {
    if (this.closePauseSettings) this.closePauseSettings();
    if (this.dom.gameoverBanner) this.dom.gameoverBanner.style.visibility = '';
    resumeGame(this.game, this.dom);
  }

  showGuide() {
    showGuide(this.dom);
  }

  showHint(message, duration = 3000) {
    if (this.game.weather) {
      this.game.weather.showWarning(message, duration);
    }
  }

  showStatusMessage(message, duration = 2000) {
    const el = this.dom.statusMessage;
    if (el) {
      el.style.transition = 'opacity 0.5s';
      el.textContent = message;
      el.style.opacity = '1';
      this.updateStatusMessagePosition();

      // Clear existing timer if any
      if (this.statusMessageTimer) clearTimeout(this.statusMessageTimer);

      this.statusMessageTimer = setTimeout(() => {
        el.style.opacity = '0';
      }, duration);
    }
  }

  /** A Cassette trophy earned mid-run (js/cassette/CassetteProgress.js): a quiet card under the top HUD. */
  showTrophyToast(title) {
    let el = document.getElementById('trophy-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'trophy-toast';
      el.innerHTML = '<span class="trophy-toast-label">Trophy</span><span class="trophy-toast-title"></span>';
      document.body.appendChild(el);
    }
    el.querySelector('.trophy-toast-title').textContent = title;
    el.classList.remove('show');
    void el.offsetWidth; // restart the slide when two land close together
    el.classList.add('show');
    if (this.trophyToastTimer) clearTimeout(this.trophyToastTimer);
    this.trophyToastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  /** The run ended: the game-over panel lists the trophies, and the card would sit on its title. */
  hideTrophyToast() {
    const el = document.getElementById('trophy-toast');
    if (el) el.classList.remove('show');
    if (this.trophyToastTimer) clearTimeout(this.trophyToastTimer);
  }

  /**
   * Anchors the status message just below the player so it never sits on
   * top of HUD elements. Called every frame from render3D while visible.
   */
  updateStatusMessagePosition() {
    const el = this.dom.statusMessage;
    if (!el || el.style.opacity !== '1') return;

    const p = this.game.player;
    const cam = this.game.rendering && this.game.rendering.camera3D;
    if (!p || !cam || !this.game.canvas) return;

    // Project the player's feet to screen space
    const v = new THREE.Vector3(p.x + p.width / 2, 0, p.y + p.height / 2);
    v.project(cam);
    const rect = readCanvasRect(this.game.canvas);
    const x = rect.left + (v.x * 0.5 + 0.5) * rect.width;
    const y = rect.top + (-v.y * 0.5 + 0.5) * rect.height;

    el.style.left = `${x}px`;
    el.style.top = `${y + 36}px`;
    el.style.transform = 'translate(-50%, 0)';
  }


  // ==================== GAME OVER BANNER ====================
  // Cinematic SP death sequence: "GAME OVER" slams in above the downed
  // player, tracks them during the death wait, then glides down into the
  // modal's title slot (see showGameOverStats in ui-gameover.js).

  showGameOverBanner() {
    const el = this.dom.gameoverBanner;
    if (!el) return;
    // Reset leftover glide styling from a previous run
    el.classList.remove('glide');
    el.style.cssText = '';
    this.gameOverBannerGliding = false;
    this.updateGameOverBannerPosition(true);
    el.classList.add('show');
  }

  isGameOverBannerVisible() {
    return !!(this.dom.gameoverBanner && this.dom.gameoverBanner.classList.contains('show'));
  }

  /**
   * Anchors the banner above the downed player's head. Called every
   * frame from render3D while visible; stops once the glide hand-off
   * to the modal begins.
   */
  updateGameOverBannerPosition(force = false) {
    const el = this.dom.gameoverBanner;
    if (!el || this.gameOverBannerGliding) return;
    if (!force && !el.classList.contains('show')) return;

    const p = this.game.player;
    const cam = this.game.rendering && this.game.rendering.camera3D;
    if (!p || !cam || !this.game.canvas) return;

    const v = new THREE.Vector3(p.x + p.width / 2, 0, p.y + p.height / 2);
    v.project(cam);
    const rect = readCanvasRect(this.game.canvas);
    const x = rect.left + (v.x * 0.5 + 0.5) * rect.width;
    const y = rect.top + (-v.y * 0.5 + 0.5) * rect.height;

    el.style.left = `${x}px`;
    el.style.top = `${y - 130}px`;
  }

  /**
   * Flies the banner from its spot above the player into the modal's
   * title slot, morphing size/spacing/color to match the target h2.
   */
  glideGameOverBanner(targetEl) {
    const el = this.dom.gameoverBanner;
    if (!el || !targetEl) return;
    this.gameOverBannerGliding = true;

    const rect = targetEl.getBoundingClientRect();
    const cs = getComputedStyle(targetEl);

    // Kill the slam keyframes (may still be mid-flight on a skip click)
    // so the glide transition owns transform/letter-spacing.
    el.style.animation = 'none';
    void el.offsetWidth; // Flush so the transition starts from here
    el.classList.add('glide');
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.top + rect.height / 2}px`;
    el.style.fontSize = cs.fontSize;
    el.style.letterSpacing = cs.letterSpacing;
    el.style.color = cs.color;
    el.style.textShadow = cs.textShadow;
  }

  hideGameOverBanner() {
    const el = this.dom.gameoverBanner;
    if (!el) return;
    el.classList.remove('show', 'glide');
    el.style.cssText = '';
    this.gameOverBannerGliding = false;
  }

  /**
   * 2P rescue call: floats "PLAYER X IS DOWN" above a downed teammate.
   * Driven entirely from render3D each frame — shows while a revivable
   * player is down mid-run, hides itself in every other state.
   */
  updateDownedBanner() {
    // the edge arrows first: an off-screen downed teammate's call sits beside theirs
    const pm = this.partnerMarkers;
    if (pm) pm.update();
    const first = this.dom.downedBanner;
    if (!first) return;
    const g = this.game;
    let downed = (g.isMultiplayer && g.state === 'playing' && g.players)
      ? g.players.filter(p => p.isDowned && p.canBeRevived)
      : [];
    // One call each: our own hang-on line first (online), then the teammates as their arrows claim the edge,
    // down and nearest first, each placed clear of the calls before it
    const mine = downed.filter(p => g.net && p === g.player);
    const others = downed.filter(p => !mine.includes(p));
    downed = mine.concat(pm ? pm.byUrgency(others) : others);
    const pool = this.downedBanners || (this.downedBanners = [first]);
    while (pool.length < downed.length) {
      const el = document.createElement('div');
      el.className = 'downed-banner';
      first.parentNode.appendChild(el);
      pool.push(el);
    }
    for (let i = downed.length; i < pool.length; i++) {
      if (pool[i].classList.contains('show')) pool[i].classList.remove('show');
      pool[i].dataset.player = '';
    }
    const marked = new Set();
    if (!downed.length) {
      if (pm) for (const m of pm.marks.values()) m.el.classList.remove('bannered');
      return;
    }

    const cam = g.rendering && g.rendering.camera3D;
    if (!cam || !g.canvas) return;
    const rect = readCanvasRect(g.canvas);
    const hud = pm ? pm.hudRects() : [];
    const calls = []; // the calls placed this frame
    const v = new THREE.Vector3();
    downed.forEach((p, i) => {
      const el = pool[i];
      // (Re)build its content when it appears or its player changes (e.g. P1 revived just as P2 falls)
      if (!el.classList.contains('show') || el.dataset.player !== String(p.id)) {
        el.dataset.player = String(p.id);
        const keyName = p.id === 0 ? 'E' : 'R-CTRL';
        // Online: name the teammate; the downed player gets a hang-on line
        const name = g.net ? escapeHtml(p.netName || `Player ${p.id + 1}`) : `Player ${p.id + 1}`;
        const sub = !g.net ? `Come revive — hold [${keyName}]`
          : p === g.player ? 'Hang on — a teammate can revive you'
            : 'Come revive — hold [E]';
        el.innerHTML = `
        <div class="downed-title"><span class="downed-name">${name}</span> is down</div>
        <div class="downed-sub">${sub}</div>`;
        el.classList.add('show');
      }
      // the name and the plate's border in the player's own colour (their arrow, their minimap dot)
      const color = cssColor(p.color);
      if (el.dataset.color !== color) { el.style.setProperty('--call-own', color); el.dataset.color = color; }

      // Track above the downed player (same feet-projection as the toast)
      v.set(p.x + p.width / 2, 0, p.y + p.height / 2).project(cam);
      const rawX = rect.left + (v.x * 0.5 + 0.5) * rect.width;
      // High enough to clear the overhead health bar sprite
      const rawY = rect.top + (-v.y * 0.5 + 0.5) * rect.height - 160;
      const w = el.offsetWidth, h = el.offsetHeight;

      // Off-screen: their arrow on the screen's edge points at them (PartnerMarkers), and the call sits
      // beside it, on the screen's side, whole on screen
      const mark = pm && pm.markerOf(p.id);
      if (mark) {
        marked.add(mark);
        const m = pm.marks.get(p.id);
        if (m) { m.callW = w; m.callH = h; }
      }
      let x = rawX, y = rawY;
      if (mark) {
        // Against the same edge as the arrow, straight in from it, then along that edge past the HUD's panels,
        // the other arrows and the calls placed before (the call's anchor is its bottom middle)
        const mx = parseFloat(mark.style.left), my = parseFloat(mark.style.top);
        const arrow = mark.querySelector('.pm-arrow').getBoundingClientRect();
        const { side, inward } = sideOf(mx, my, rect, pm.inset);
        const gap = 10;
        const along = side === 'left' || side === 'right';
        // level with its arrow, just past it inward (the arrow may sit in from the edge, under a top bar)
        // (the arrow's own half size, not its turned box's: calls of a row stay level)
        const own = pm.placed && pm.placed.get(p.id);
        const ah = own ? (along ? own.hw : own.hh) : (along ? arrow.width : arrow.height) / 2;
        let bx = along ? mx + inward[0] * (ah + w / 2 + gap) : mx;
        let by = along ? my : my + inward[1] * (ah + h / 2 + gap);
        // then along the edge, its distance in from the edge held, within the screen (its own arrow is behind it
        // already, so alone it stays level with it)
        // inside the screen before it slides, or the clamp below would put it back over a call it slid past
        if (along) by = Math.max(rect.top + h / 2 + 12, Math.min(rect.bottom - h / 2 - 12, by));
        else bx = Math.max(rect.left + w / 2 + 12, Math.min(rect.right - w / 2 - 12, bx));
        const otherArrows = [];
        for (const [id, a] of (pm.placed || new Map())) {
          if (id !== p.id) otherArrows.push({ left: a.x - a.hw, right: a.x + a.hw, top: a.y - a.hh, bottom: a.y + a.hh });
        }
        const c = slideAlong(bx, by, w / 2, h / 2, rect, along, hud.concat(otherArrows, calls), 16);
        x = c.x;
        y = c.y + h / 2;
      } else {
        // over its player on screen: lifted past a call already there
        for (let k = 0; k < 60 && covers(x, y - h / 2, w / 2, h / 2, calls, 6); k++) y -= 8;
      }
      const halfW = Math.min(rect.width / 2, w / 2 + 12);
      x = Math.max(rect.left + halfW, Math.min(rect.right - halfW, x));
      y = Math.max(rect.top + h + 12, Math.min(rect.bottom - 12, y));
      calls.push({ left: x - w / 2, right: x + w / 2, top: y - h, bottom: y });

      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.classList.toggle('offscreen', !!mark);
    });
    if (pm) for (const m of pm.marks.values()) m.el.classList.toggle('bannered', marked.has(m.el));
  }

  showFrozenMessage(show) {
    if (this.dom.frozenMessage) {
      if (show) this.dom.show(this.dom.frozenMessage);
      else this.dom.hide(this.dom.frozenMessage);
    }
  }

  setupMainParallax() {
    // List of modals in priority order (Foreground -> Background)
    // The system will only apply parallax to the FIRST visible modal found.
    const parallaxTargets = [
      'reset-confirm-modal', // Topmost
      'guide-modal',
      'whats-new-modal',
      'trophies-modal',
      'meta-modal',
      'gameover-modal',
      'pause-modal',
      'custom-modal',
      'lobby-modal',
      'start-screen'          // Bottom (Main Menu)
    ];
    // Listed so the modal under them holds still, but never tilted:
    // they are for reading and comparing.
    const still = new Set(['guide-modal', 'whats-new-modal', 'trophies-modal', 'meta-modal']);

    // Cache elements
    const modals = {};
    parallaxTargets.forEach(id => {
      const el = document.getElementById(id);
      if (el && still.has(id)) {
        modals[id] = { el, content: null };
      } else if (el) {
        const content = el.querySelector('.modal-content');
        if (content) {
          // Init styles
          content.style.transformStyle = 'preserve-3d';
          content.style.transition = 'transform 0.1s ease-out';
          modals[id] = { el, content };
        }
      }
    });

    let rafId = null;

    document.addEventListener('mousemove', (e) => {
      if (rafId) return;

      rafId = requestAnimationFrame(() => {
        // Find the active modal (highest priority visible)
        let activeTarget = null;
        for (const id of parallaxTargets) {
          const m = modals[id];
          if (m && m.el && !m.el.classList.contains('hidden')) {
            activeTarget = m;
            break; // Stop at the first visible one
          }
        }

        // A tap's mouse events don't tilt (touch has no hover): the menu stays square and sharp
        if (activeTarget && activeTarget.content && document.body.classList.contains('touch')) {
          activeTarget.content.style.transform = '';
        } else if (activeTarget && activeTarget.content) {
          const { clientX, clientY } = e;
          const { innerWidth, innerHeight } = window;

          // Normalized position (-1 to 1)
          const cx = innerWidth / 2;
          const cy = innerHeight / 2;
          const nx = (clientX - cx) / cx;
          const ny = (clientY - cy) / cy;

          const maxTilt = 2.5;
          const rx = -ny * maxTilt;
          const ry = nx * maxTilt;

          activeTarget.content.style.transform = `perspective(1000px) rotateX(${rx}deg) rotateY(${ry}deg)`;
        }

        rafId = null;
      });
    });
  }
}
