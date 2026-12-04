// ==================== GENERATIVE MUSIC ====================
// An adaptive synth score, composed live on a 16th-note step sequencer.
// Nothing is pre-recorded: chords, bass, drums and arpeggios are scheduled
// a little ahead of the audio clock and synthesized note by note.
//
// The score reacts to the run:
//   - each biome has its own key, mode and chord progression
//   - "intensity" (wave number, enemies closing in, low health) brings
//     layers in one by one: pad → bass → kick → hats → snare → arpeggio
//   - pause / freeze / level-up muffle the mix through a low-pass filter
//   - the kick pumps the pad and bass (sidechain) once it is in
// The SFX kit asks this module for its key, so pickups and level-up chimes
// always land in tune with whatever is playing.

const SCALES = {
    aeolian: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10]
};

// Per biome: tonic (MIDI), mode, progression (scale degrees, one per bar)
const KEYS = {
    neutral: { root: 45, scale: 'aeolian', prog: [0, 5, 2, 6] },  // Am F C G
    snow: { root: 50, scale: 'dorian', prog: [0, 3, 6, 4] },      // Dm G C Am
    desert: { root: 40, scale: 'phrygian', prog: [0, 1, 0, 6] },  // Em F Em D
    menu: { root: 45, scale: 'aeolian', prog: [0, 5, 3, 4] }      // Am F Dm Em
};

// Layer → intensity at which it fades in, and its mix level
const LAYERS = {
    pad: { at: -1, level: 0.42 },
    bass: { at: 0.06, level: 0.55 },
    kick: { at: 0.2, level: 0.8 },
    hats: { at: 0.36, level: 0.22 },
    snare: { at: 0.5, level: 0.42 },
    arp: { at: 0.64, level: 0.2 },
    bells: { at: -1, level: 0.3 }
};

const LOOKAHEAD = 0.14;   // seconds scheduled ahead of the clock
const TICK_MS = 25;

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class MusicDirector {
    constructor(engine) {
        this.engine = engine;
        this.mode = 'off';       // off | menu | game | muffled | dying | gameover
        this.key = KEYS.menu;
        this.bpm = 84;
        this.intensity = 0;
        this.targetIntensity = 0;
        this.step = 0;
        this.nextTime = 0;
        this.timer = null;
        this.layers = null;
        this.variation = 0;
        this._runPlayer = null;
    }

    _build() {
        const e = this.engine;
        const ctx = e.ctx;

        // Mode level (fades between menu, game and game over)
        this.out = ctx.createGain();
        this.out.gain.value = 0;
        this.out.connect(e.musicBus);
        const verbSend = ctx.createGain();
        verbSend.gain.value = 0.35;
        this.out.connect(verbSend).connect(e.reverb);

        // Sidechain pump shared by pad and bass
        this.pump = ctx.createGain();
        this.pump.connect(this.out);

        // Pad filter opens with intensity
        this.padFilter = ctx.createBiquadFilter();
        this.padFilter.type = 'lowpass';
        this.padFilter.frequency.value = 700;
        this.padFilter.Q.value = 1.2;

        // Arp: ping-pong-ish feedback delay (dotted 8th)
        this.delay = ctx.createDelay(2);
        this.delayFb = ctx.createGain();
        this.delayFb.gain.value = 0.38;
        this.delayTone = ctx.createBiquadFilter();
        this.delayTone.type = 'lowpass';
        this.delayTone.frequency.value = 2600;
        this.delay.connect(this.delayTone).connect(this.delayFb).connect(this.delay);
        this.delayTone.connect(this.out);

        this.layers = {};
        for (const [name, cfg] of Object.entries(LAYERS)) {
            const g = ctx.createGain();
            g.gain.value = 0;
            if (name === 'pad') {
                g.connect(this.padFilter).connect(this.pump);
            } else if (name === 'bass') {
                g.connect(this.pump);
            } else if (name === 'arp') {
                g.connect(this.out);
                g.connect(this.delay);
            } else {
                g.connect(this.out);
            }
            this.layers[name] = { node: g, cfg, on: 0 };
        }
    }

    // ---------- public ----------

    /** Called once per frame by the game with its current state. */
    update(game, dtMs) {
        const e = this.engine;
        if (!e.ready) return;
        if (!this.layers) this._build();
        if (!this.timer) this._startClock();

        const mode = this._modeFor(game);
        if (mode !== this.mode) this._enterMode(mode, game);

        // A new run (fresh player object): new biome key, calm start
        if (mode === 'game' && game.player && game.player !== this._runPlayer) {
            this._runPlayer = game.player;
            this.newRun(game.currentBiome && game.currentBiome.id);
            this.nextTime = Math.max(this.nextTime, this.engine.now + 0.05);
        }

        if (this.mode === 'game' || this.mode === 'muffled') {
            this.targetIntensity = this._measureIntensity(game);
        }
        // Rises faster than it falls, so a swarm hits hard but calm returns gently
        const dt = Math.min(0.1, (dtMs || 16) / 1000);
        const rate = this.targetIntensity > this.intensity ? 0.9 : 0.25;
        this.intensity += (this.targetIntensity - this.intensity) * Math.min(1, dt * rate);

        this._mixLayers();
    }

    /** Current key, for SFX that should be in tune with the score. */
    note(degree, octave = 0) {
        const scale = SCALES[this.key.scale];
        const n = scale.length;
        const oct = Math.floor(degree / n);
        const d = ((degree % n) + n) % n;
        return midiToFreq(this.key.root + 24 + scale[d] + 12 * (oct + octave));
    }

    /** Degree of the chord root playing right now. */
    get chordDegree() {
        const bar = Math.floor(this.step / 16) % this.key.prog.length;
        return this.key.prog[(bar + this.variation) % this.key.prog.length];
    }

    newRun(biomeId) {
        this.key = KEYS[biomeId] || KEYS.neutral;
        this.variation = Math.floor(Math.random() * this.key.prog.length);
        this.intensity = 0;
        this.targetIntensity = 0;
        this.step = 0;
    }

    // ---------- modes ----------

    _modeFor(game) {
        if (game.state === 'start') return 'menu';
        if (game.state === 'gameover') return 'gameover';
        if (game.gameOverPending) return 'dying';
        if (game.state === 'playing') return 'game';
        return 'muffled'; // paused, frozen, level-up cinematics
    }

    _enterMode(mode, game) {
        const e = this.engine;
        const t = e.now;
        const prev = this.mode;
        this.mode = mode;
        const f = e.musicFilter.frequency;
        const lvl = this.out.gain;
        f.cancelScheduledValues(t);
        f.setValueAtTime(f.value, t);
        lvl.cancelScheduledValues(t);
        lvl.setValueAtTime(lvl.value, t);

        switch (mode) {
            case 'menu':
                if (prev !== 'gameover') this.key = KEYS.menu;
                this.bpm = 84;
                this.targetIntensity = 0;
                f.setTargetAtTime(5200, t, 0.3);
                lvl.setTargetAtTime(0.85, t, 1.2);
                break;
            case 'game':
                this.bpm = 112;
                f.setTargetAtTime(18000, t, 0.25);
                lvl.setTargetAtTime(1, t, 0.4);
                break;
            case 'muffled':
                f.setTargetAtTime(650, t, 0.12);
                lvl.setTargetAtTime(0.75, t, 0.2);
                break;
            case 'dying':
                // The world slows to a stop: the score sinks away
                this.targetIntensity = 0;
                f.setTargetAtTime(300, t, 0.6);
                lvl.setTargetAtTime(0.0001, t, 0.9);
                break;
            case 'gameover':
                // Quiet, slow pad under the results screen
                this.bpm = 70;
                this.targetIntensity = 0;
                f.setTargetAtTime(2400, t, 0.8);
                lvl.setTargetAtTime(0.55, t + 1.5, 2);
                break;
        }
    }

    _measureIntensity(game) {
        const p = game.player;
        if (!p) return 0;
        const wavePart = Math.min(1, ((game.wave || 1) - 1) / 10) * 0.5;

        // Enemies closing in around any living player
        let near = 0;
        const px = p.x;
        const py = p.y;
        for (const en of game.enemies) {
            if (en.isDying || en.isDummy) continue;
            const dx = en.x - px;
            const dy = en.y - py;
            if (dx * dx + dy * dy < 450 * 450) near++;
        }
        const pressure = Math.min(1, near / 22) * 0.5;

        const hp = p.maxHealth > 0 ? p.health / p.maxHealth : 1;
        const danger = hp < 0.3 ? 0.15 : 0;

        return Math.min(1, wavePart + pressure + danger);
    }

    _mixLayers() {
        const t = this.engine.now;
        const inGame = this.mode === 'game' || this.mode === 'muffled';
        for (const [name, L] of Object.entries(this.layers)) {
            let on;
            if (name === 'pad') on = this.mode === 'off' ? 0 : 1;
            else if (name === 'bells') on = (this.mode === 'menu' || this.mode === 'gameover') ? 1 : 0;
            else on = inGame ? Math.max(0, Math.min(1, (this.intensity - L.cfg.at) / 0.08)) : 0;
            if (Math.abs(on - L.on) > 0.01) {
                L.on = on;
                L.node.gain.setTargetAtTime(on * L.cfg.level, t, 0.6);
            }
        }
        // Brighter pad as things heat up
        const cutoff = inGame ? 700 + this.intensity * 2600 : 900;
        this.padFilter.frequency.setTargetAtTime(cutoff, t, 0.5);
    }

    // ---------- sequencer ----------

    _startClock() {
        this.nextTime = this.engine.now + 0.1;
        this.timer = setInterval(() => this._tick(), TICK_MS);
    }

    _tick() {
        const e = this.engine;
        if (!e.ready || this.mode === 'off') return;
        const now = e.now;
        // Fell far behind (tab was throttled): skip ahead rather than burst
        if (this.nextTime < now - 0.2) this.nextTime = now + 0.05;
        while (this.nextTime < now + LOOKAHEAD) {
            this._schedule(this.step, this.nextTime);
            this.nextTime += 60 / this.bpm / 4;
            this.step++;
        }
    }

    _active(name) {
        return this.layers[name].on > 0.01;
    }

    _schedule(step, t) {
        const s = step % 16;
        const stepDur = 60 / this.bpm / 4;
        const bar = stepDur * 16;
        const deg = this.chordDegree;

        if (s === 0 && this._active('pad')) this._pad(deg, t, bar);
        if (this._active('bells')) this._bells(s, t);
        if (this._active('bass')) this._bass(s, deg, t, stepDur);
        if (this._active('kick') && (s % 4 === 0 || (this.intensity > 0.8 && s === 14))) this._kick(t);
        if (this._active('snare') && (s === 4 || s === 12)) this._snare(t);
        if (this._active('hats')) this._hat(s, t);
        if (this._active('arp')) this._arp(step, deg, t, stepDur);
    }

    _chordTones(deg) {
        return [deg, deg + 2, deg + 4];
    }

    _pad(deg, t, bar) {
        const e = this.engine;
        const ctx = e.ctx;
        const dest = this.layers.pad.node;
        const len = bar + 0.9;
        this._chordTones(deg).forEach((d, i) => {
            const f = this.note(d, -1);
            for (const det of [-8, 7]) {
                const o = ctx.createOscillator();
                o.type = 'sawtooth';
                o.frequency.value = f;
                o.detune.value = det + (i === 0 ? 0 : (Math.random() - 0.5) * 4);
                const g = ctx.createGain();
                g.gain.setValueAtTime(0.0001, t);
                g.gain.linearRampToValueAtTime(0.07, t + 0.7);
                g.gain.setValueAtTime(0.07, t + len - 0.9);
                g.gain.linearRampToValueAtTime(0.0001, t + len);
                o.connect(g).connect(dest);
                o.start(t);
                o.stop(t + len + 0.05);
            }
        });
        // Sub-octave root to anchor the pad
        e.tone(dest, { type: 'sine', freq: this.note(deg, -2), t, dur: len, attack: 0.8, peak: 0.12 });
    }

    _bass(s, deg, t, stepDur) {
        const lvl = this.intensity;
        let hit;
        if (lvl < 0.3) hit = s === 0 || s === 8;
        else if (lvl < 0.6) hit = s % 4 === 0 || s === 6 || s === 14;
        else hit = s % 2 === 0 || s === 7 || s === 15;
        if (!hit) return;

        const e = this.engine;
        const ctx = e.ctx;
        // Root, with a fifth on the late pickups for movement
        const d = (s === 14 || s === 15) ? deg + 4 : deg;
        const f = this.note(d, -2);
        const dur = lvl < 0.3 ? stepDur * 7 : stepDur * 1.8;

        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.Q.value = 6;
        filt.frequency.setValueAtTime(220 + lvl * 1400, t);
        filt.frequency.exponentialRampToValueAtTime(140, t + dur);
        filt.connect(this.layers.bass.node);
        e.tone(filt, { type: 'sawtooth', freq: f, t, dur, attack: 0.006, peak: 0.32 });
        e.tone(this.layers.bass.node, { type: 'sine', freq: f / 2, t, dur, attack: 0.006, peak: 0.25 });
    }

    _kick(t) {
        const e = this.engine;
        const dest = this.layers.kick.node;
        e.tone(dest, { type: 'sine', freq: 150, to: 42, glide: 0.11, t, dur: 0.32, attack: 0.002, peak: 0.9 });
        e.noise(dest, { t, dur: 0.02, peak: 0.25, filter: 'highpass', freq: 3000 });

        // Sidechain pump on pad + bass
        const p = this.pump.gain;
        p.cancelScheduledValues(t);
        p.setValueAtTime(0.5, t);
        p.linearRampToValueAtTime(1, t + 0.22);
    }

    _snare(t) {
        const e = this.engine;
        const dest = this.layers.snare.node;
        e.noise(dest, { t, dur: 0.18, peak: 0.5, filter: 'bandpass', freq: 1900, q: 0.8 });
        e.tone(dest, { type: 'triangle', freq: 210, to: 150, t, dur: 0.12, peak: 0.35 });
        // Wet snare tail into the reverb
        const send = e.ctx.createGain();
        send.gain.value = 0.5;
        send.connect(e.reverb);
        e.noise(send, { t, dur: 0.12, peak: 0.25, filter: 'bandpass', freq: 2400, q: 0.6 });
    }

    _hat(s, t) {
        const sixteenths = this.intensity > 0.72;
        if (!sixteenths && s % 2 === 1) return;
        const e = this.engine;
        const open = s === 6 || s === 14;
        const accent = s % 4 === 2 ? 1 : 0.55;
        e.noise(this.layers.hats.node, {
            t, dur: open ? 0.16 : 0.035, peak: 0.35 * accent,
            filter: 'highpass', freq: open ? 6500 : 8000, q: 0.5
        });
    }

    _arp(step, deg, t, stepDur) {
        // Up-down through the chord across two octaves
        const pattern = [0, 1, 2, 3, 4, 5, 4, 3];
        const i = pattern[step % pattern.length];
        const tones = this._chordTones(deg);
        const d = tones[i % 3] + 7 * Math.floor(i / 3);
        const e = this.engine;
        const ctx = e.ctx;
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.value = 1800 + this.intensity * 2000;
        filt.Q.value = 3;
        filt.connect(this.layers.arp.node);
        e.tone(filt, { type: 'square', freq: this.note(d, 1), t, dur: stepDur * 0.9, attack: 0.003, peak: 0.18 });
        if (step === 0 || this.delay.delayTime.value === 0) {
            this.delay.delayTime.setValueAtTime(stepDur * 3, t);
        }
    }

    _bells(s, t) {
        // Sparse, wandering bell tones over the menu pad — the "void" drifting
        if (s % 4 !== 0 || Math.random() > 0.32) return;
        const e = this.engine;
        const tones = this._chordTones(this.chordDegree);
        const d = tones[Math.floor(Math.random() * 3)] + (Math.random() < 0.5 ? 7 : 0);
        const f = this.note(d, 1);
        const dest = this.layers.bells.node;
        e.tone(dest, { type: 'sine', freq: f, t, dur: 2.4, attack: 0.004, peak: 0.16 });
        // Inharmonic partial gives the bell its shimmer
        e.tone(dest, { type: 'sine', freq: f * 2.76, t, dur: 0.9, attack: 0.002, peak: 0.05 });
    }
}
