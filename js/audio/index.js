// ==================== AUDIO ENTRY POINT ====================
// One shared instance: `import { audio } from './audio/index.js'`, then
// `audio.sfx.death(type, x, y)` etc. from gameplay code. The game calls
// `audio.update(game, dt)` every frame; that drives the music, the weather
// bed, the low-health heartbeat and the listener position.

import { AudioEngine } from './AudioEngine.js';
import { MusicDirector } from './MusicDirector.js';
import { Sfx } from './Sfx.js';

// Weather sound beds: looping noise shaped per weather type, swept by an LFO
const WEATHER_BEDS = {
    rain: { filter: 'highpass', freq: 1400, q: 0.4, lfo: 0.2, depth: 300, level: 0.22 },
    snow: { filter: 'bandpass', freq: 700, q: 4, lfo: 0.13, depth: 450, level: 0.3 },     // whistling wind
    sandstorm: { filter: 'bandpass', freq: 1800, q: 0.7, lfo: 0.3, depth: 900, level: 0.26 }
};

class GameAudio {
    constructor() {
        this.engine = new AudioEngine();
        this.music = new MusicDirector(this.engine);
        this.sfx = new Sfx(this.engine, this.music);
        this._weather = null;
        this._uiBound = false;
    }

    /** Apply volume settings: { sfx, music } (0..1) and/or { muted }. */
    setVolumes(v) {
        this.engine.setVolumes(v);
    }

    get sfxVolume() {
        return this.engine.sfxVolume;
    }

    get musicVolume() {
        return this.engine.musicVolume;
    }

    get muted() {
        return this.engine.muted;
    }

    update(game, dt) {
        const e = this.engine;
        if (!e.ready) return;

        const p = game.player;
        if (p) {
            e.listener.x = p.x;
            e.listener.y = p.y;
        }
        e.listener.yaw = (game.rendering && game.rendering.camYaw) || 0;

        this.music.update(game, dt);

        const playing = game.state === 'playing' && !game.gameOverPending;
        if (playing && p && !p.isDowned && p.maxHealth > 0) {
            this.sfx.heartbeat(p.health / p.maxHealth);
        }

        const w = game.weather;
        const active = playing && w && w.weatherState === 'active';
        const type = active && game.currentBiome ? game.currentBiome.weather : null;
        this._updateWeather(type, game.state === 'playing' ? 1 : 0.4);
    }

    _updateWeather(type, level) {
        const e = this.engine;
        const t = e.now;
        const cur = this._weather;
        if (cur && cur.type !== type) {
            // Fade out and stop the old bed
            cur.gain.gain.setTargetAtTime(0.0001, t, 1.2);
            cur.src.stop(t + 5);
            cur.lfo.stop(t + 5);
            this._weather = null;
        }
        if (!type || !WEATHER_BEDS[type]) return;
        if (!this._weather) {
            const cfg = WEATHER_BEDS[type];
            const ctx = e.ctx;
            const src = ctx.createBufferSource();
            src.buffer = e.noiseBuffer;
            src.loop = true;
            const f = ctx.createBiquadFilter();
            f.type = cfg.filter;
            f.frequency.value = cfg.freq;
            f.Q.value = cfg.q;
            const lfo = ctx.createOscillator();
            lfo.frequency.value = cfg.lfo;
            const lfoGain = ctx.createGain();
            lfoGain.gain.value = cfg.depth;
            lfo.connect(lfoGain).connect(f.frequency);
            const gain = ctx.createGain();
            gain.gain.value = 0.0001;
            src.connect(f).connect(gain).connect(e.sfxBus);
            src.start();
            lfo.start();
            this._weather = { type, src, lfo, gain, cfg, level: -1 };
        }
        const wb = this._weather;
        if (wb.level !== level) {
            wb.level = level;
            wb.gain.gain.setTargetAtTime(wb.cfg.level * level, t, 1.5);
        }
    }

    /**
     * Hover ticks and click blips for every button and level-up card, via
     * delegation so dynamically built UI is covered too.
     */
    bindUi(root = document) {
        if (this._uiBound) return;
        this._uiBound = true;
        const SEL = 'button, .btn, .skill-option, .modal-close-btn';
        root.addEventListener('pointerover', (ev) => {
            const el = ev.target.closest && ev.target.closest(SEL);
            if (!el || el.disabled) return;
            // Only when entering the element, not moving between its children
            if (ev.relatedTarget && el.contains(ev.relatedTarget)) return;
            this.sfx.uiHover();
        });
        root.addEventListener('click', (ev) => {
            const el = ev.target.closest && ev.target.closest(SEL);
            if (!el || el.disabled) return;
            // Skill cards get their own cinematic sound
            if (el.classList.contains('skill-option')) return;
            this.sfx.uiClick();
        });
    }
}

export const audio = new GameAudio();
