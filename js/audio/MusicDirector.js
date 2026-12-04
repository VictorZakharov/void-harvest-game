// ==================== GENERATIVE MUSIC ====================
// An adaptive synth score, composed live on a 16th-note step sequencer.
// Nothing is pre-recorded: chords, bass, drums, arpeggios and a lead melody
// are scheduled a little ahead of the audio clock and synthesized note by note.
//
// How it is put together:
//   - each biome has its own key, mode, two progressions (verse A, lift B)
//     and its own instruments (lead tone, arp style, extra percussion)
//   - every run composes a new lead motif (seeded); phrases repeat it and
//     vary it, so the melody is recognisable but never a fixed loop
//   - song form: 4-bar phrases cycling A → B → A → B → breakdown; drum fills
//     close each phrase and a crash opens the next; the breakdown strips the
//     beat back to pad + melody and rolls a riser into the drop
//   - "intensity" (wave number, enemies closing in, low health) brings
//     layers in one by one: pad → bass → kick → lead → hats → snare → arp
//   - pause / freeze / level-up muffle the mix through a low-pass filter
//   - the kick pumps the pad and bass (sidechain) once it is in
// The SFX kit asks this module for its key, so pickups and level-up chimes
// always land in tune with whatever is playing.

const SCALES = {
    aeolian: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10]
};

// Per biome: tonic (MIDI), mode, progressions (scale degrees, one per bar),
// tempo and instrumentation
const KEYS = {
    // Driving synthwave: square arp, saw lead
    neutral: {
        root: 45, scale: 'aeolian', bpm: 112,
        progA: [0, 5, 2, 6],   // Am F C G
        progB: [5, 6, 2, 4],   // F G C Em
        lead: 'sawtooth', arp: 'square', swing: 0.08, perc: null
    },
    // Cold and glassy: bell-pluck arp, soft square lead, more space
    snow: {
        root: 50, scale: 'dorian', bpm: 100,
        progA: [0, 3, 6, 4],   // Dm G C Am
        progB: [2, 6, 0, 3],   // F C Dm G
        lead: 'square', arp: 'bell', swing: 0, perc: 'chime'
    },
    // Dusty and hypnotic: phrygian, hand-drum pattern, swung hats
    desert: {
        root: 40, scale: 'phrygian', bpm: 104,
        progA: [0, 1, 0, 6],   // Em F Em Dm
        progB: [5, 1, 6, 0],   // C F Dm Em
        lead: 'sawtooth', arp: 'square', swing: 0.16, perc: 'darbuka'
    },
    menu: {
        root: 45, scale: 'aeolian', bpm: 84,
        progA: [0, 5, 3, 4],   // Am F Dm Em
        progB: [5, 3, 0, 4],
        lead: 'triangle', arp: 'bell', swing: 0, perc: null
    }
};

// Song form, one entry per 4-bar phrase
const FORM = ['A', 'B', 'A', 'B', 'D'];

// Layer → intensity at which it fades in, and its mix level
const LAYERS = {
    pad: { at: -1, level: 0.42 },
    bass: { at: 0.06, level: 0.55 },
    kick: { at: 0.2, level: 0.8 },
    lead: { at: 0.28, level: 0.24 },
    hats: { at: 0.36, level: 0.22 },
    perc: { at: 0.42, level: 0.3 },
    snare: { at: 0.5, level: 0.42 },
    arp: { at: 0.64, level: 0.2 },
    bells: { at: -1, level: 0.3 }
};

const LOOKAHEAD = 0.14;   // seconds scheduled ahead of the clock
const TICK_MS = 25;

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Small seeded PRNG so a run's melody is stable while it plays
function mulberry32(seed) {
    return () => {
        seed |= 0;
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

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
        this._runPlayer = null;
        this._leadPrev = null;   // last lead degree, for voice leading
        this._leadFreq = 0;      // last lead pitch, for portamento
        this._compose(Math.floor(Math.random() * 1e9));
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
        this.out.connect(verbSend).connect(e.musicVerb);

        // Sidechain pump shared by pad and bass
        this.pump = ctx.createGain();
        this.pump.connect(this.out);

        // Pad filter opens with intensity
        this.padFilter = ctx.createBiquadFilter();
        this.padFilter.type = 'lowpass';
        this.padFilter.frequency.value = 700;
        this.padFilter.Q.value = 1.2;

        // Echo for arp and lead (dotted 8th, darkened repeats)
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
            } else if (name === 'arp' || name === 'lead') {
                g.connect(this.out);
                const send = ctx.createGain();
                send.gain.value = name === 'lead' ? 0.5 : 1;
                g.connect(send).connect(this.delay);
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

        // A new run (fresh player object): new biome key, new melody, calm start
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
        return this._chordAt(this.step);
    }

    newRun(biomeId) {
        this.key = KEYS[biomeId] || KEYS.neutral;
        this.bpm = this.key.bpm;
        this._compose(Math.floor(Math.random() * 1e9));
        this.intensity = 0;
        this.targetIntensity = 0;
        this.step = 0;
    }

    // ---------- song form ----------

    _section(step) {
        return FORM[Math.floor(step / 64) % FORM.length];
    }

    _chordAt(step) {
        const bar = Math.floor(step / 16) % 4;
        const prog = this._section(step) === 'B' ? this.key.progB : this.key.progA;
        return prog[bar];
    }

    /**
     * Writes this run's lead motif: two bars of rhythm and contour. Strong
     * beats land on chord tones, weak ones step through the scale; offsets
     * are relative to whatever chord is playing, so the motif follows the
     * harmony.
     */
    _compose(seed) {
        const rnd = mulberry32(seed);
        this._seed = seed;
        const durs = [2, 2, 2, 3, 4, 4, 6];
        const notes = [];
        let step = 0;
        let off = [0, 2, 4][Math.floor(rnd() * 3)];
        while (step < 32) {
            let len = durs[Math.floor(rnd() * durs.length)];
            if (step + len > 32) len = 32 - step;
            const strong = step % 8 === 0;
            if (strong) {
                off = [0, 2, 4, 7][Math.floor(rnd() * 4)];
            } else {
                off += rnd() < 0.5 ? -1 : 1;
                if (rnd() < 0.25) off += rnd() < 0.5 ? -2 : 2; // occasional leap
            }
            // A few rests give it room to breathe (never on the downbeat)
            const rest = step !== 0 && rnd() < 0.18;
            notes.push({ step, len, off, rest });
            step += len;
        }
        // End the motif on a chord tone so phrases resolve
        notes[notes.length - 1].off = 0;
        notes[notes.length - 1].rest = false;
        this.motif = notes;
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
                this.bpm = KEYS.menu.bpm;
                this.targetIntensity = 0;
                f.setTargetAtTime(5200, t, 0.3);
                lvl.setTargetAtTime(0.85, t, 1.2);
                break;
            case 'game':
                this.bpm = this.key.bpm || 112;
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

        // Enemies closing in around the player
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
        const calm = this.mode === 'menu' || this.mode === 'gameover';
        for (const [name, L] of Object.entries(this.layers)) {
            let on;
            if (name === 'pad') on = this.mode === 'off' ? 0 : 1;
            else if (name === 'bells') on = calm ? 1 : 0;
            else if (name === 'lead' && calm) on = 0.55; // the motif drifts over the menu too
            else if (name === 'perc' && !this.key.perc) on = 0;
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
        const barInPhrase = Math.floor(step / 16) % 4;
        const stepDur = 60 / this.bpm / 4;
        const bar = stepDur * 16;
        const deg = this._chordAt(step);
        const section = this._section(step);
        const inGame = this.mode === 'game' || this.mode === 'muffled';
        // Breakdown: the beat drops out for three bars, then rolls back in
        const breakdown = inGame && section === 'D' && this.intensity > 0.3;
        const drums = !breakdown || barInPhrase === 3;
        const lastBar = barInPhrase === 3;
        const phraseStart = s === 0 && barInPhrase === 0 && step > 0;

        // Swing: delay the off-beat 16ths
        const swingT = (s % 2 === 1) ? t + stepDur * this.key.swing : t;

        if (s === 0 && this._active('pad')) this._pad(deg, t, bar, section === 'B');
        if (this._active('bells')) this._bells(s, deg, t);
        if (this._active('lead')) this._lead(step, deg, t, stepDur, section);
        if (!drums) {
            if (lastBar === false && s === 0 && barInPhrase === 0 && this._active('kick')) {
                this._crash(t, 0.5); // soft crash marks the drop into the breakdown
            }
            if (barInPhrase === 2 && s === 0 && this._active('snare')) this._riser(t, bar * 2);
            return;
        }

        if (phraseStart && this._active('kick')) this._crash(t, 1);
        if (this._active('bass') && !(breakdown && lastBar)) this._bass(s, deg, t, stepDur, section);
        if (this._active('kick') && (s % 4 === 0 || (this.intensity > 0.8 && s === 14))) {
            if (!(breakdown && lastBar && s > 0)) this._kick(t);
        }
        if (this._active('snare')) {
            if (lastBar && s >= 12) this._fill(s, t);
            else if (breakdown && lastBar) {
                if (s % 2 === 0 && s >= 4) this._snare(t, 0.3 + s / 24); // build-up roll
            } else if (s === 4 || s === 12) this._snare(t, 1);
        }
        if (this._active('hats') && !(breakdown && lastBar)) this._hat(s, swingT);
        if (this._active('perc')) this._perc(s, swingT);
        if (this._active('arp') && !breakdown) this._arp(step, deg, t, stepDur);
    }

    _chordTones(deg) {
        return [deg, deg + 2, deg + 4];
    }

    _pad(deg, t, bar, lift) {
        const e = this.engine;
        const ctx = e.ctx;
        const dest = this.layers.pad.node;
        const len = bar + 0.9;
        // The B section adds the 7th for a lifted, wider chord
        const tones = lift ? [deg, deg + 2, deg + 4, deg + 6] : this._chordTones(deg);
        tones.forEach((d, i) => {
            const f = this.note(d, -1);
            for (const det of [-8, 7]) {
                const o = ctx.createOscillator();
                o.type = 'sawtooth';
                o.frequency.value = f;
                o.detune.value = det + (i === 0 ? 0 : (Math.random() - 0.5) * 4);
                const g = ctx.createGain();
                const lvl = tones.length > 3 ? 0.055 : 0.07;
                g.gain.setValueAtTime(0.0001, t);
                g.gain.linearRampToValueAtTime(lvl, t + 0.7);
                g.gain.setValueAtTime(lvl, t + len - 0.9);
                g.gain.linearRampToValueAtTime(0.0001, t + len);
                o.connect(g).connect(dest);
                o.start(t);
                o.stop(t + len + 0.05);
            }
        });
        // Sub-octave root to anchor the pad
        e.tone(dest, { type: 'sine', freq: this.note(deg, -2), t, dur: len, attack: 0.8, peak: 0.12 });
    }

    _bass(s, deg, t, stepDur, section) {
        const lvl = this.intensity;
        let hit;
        let octaveUp = false;
        if (lvl < 0.3) hit = s === 0 || s === 8;
        else if (lvl < 0.6) hit = s % 4 === 0 || s === 6 || s === 14;
        else {
            hit = s % 2 === 0 || s === 7 || s === 15;
            // B section: octave-jumping bass for lift
            octaveUp = section === 'B' && (s === 2 || s === 6 || s === 10 || s === 14);
        }
        if (!hit) return;

        const e = this.engine;
        const ctx = e.ctx;
        // Root, with a fifth on the late pickups for movement
        const d = (s === 14 || s === 15) && !octaveUp ? deg + 4 : deg;
        const f = this.note(d, octaveUp ? -1 : -2);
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

    /**
     * Lead melody. Plays the run's motif, transposed onto each chord; the
     * second half of a phrase answers it with a varied ending, and the B
     * section sings it a third higher with an octave double when things are
     * intense. Voice leading keeps each note close to the previous one.
     */
    _lead(step, deg, t, stepDur, section) {
        const inPhrase = step % 64;
        const pos = inPhrase % 32;
        const note = this.motif.find(n => n.step === pos);
        if (!note) return;

        const calm = this.mode === 'menu' || this.mode === 'gameover';
        // Calm screens: only every other phrase, so the melody comes and goes
        if (calm && Math.floor(step / 64) % 2 === 1) return;
        // In game the verse (A) only sings its answer half; B sings both halves
        if (!calm && section === 'A' && inPhrase < 32) return;
        if (note.rest) return;

        let off = note.off;
        // Answer phrase: a deterministic re-roll of the last few notes
        if (inPhrase >= 32 && note.step >= 20) {
            const r = mulberry32(this._seed + Math.floor(step / 64) * 31 + note.step)();
            off += r < 0.33 ? -1 : r < 0.66 ? 1 : 2;
        }
        if (section === 'B' && !calm) off += 2;

        // Voice leading: pick the octave closest to the last note
        let d = deg + off;
        if (this._leadPrev !== null) {
            while (d - this._leadPrev > 4) d -= 7;
            while (this._leadPrev - d > 4) d += 7;
        }
        // Keep the melody in a singable range
        while (d > 11) d -= 7;
        while (d < 0) d += 7;
        this._leadPrev = d;

        const len = note.len * stepDur * (calm ? 1.6 : 0.92);
        const f = this.note(d, 0);
        this._leadVoice(f, t, len, calm);
        if (!calm && section === 'B' && this.intensity > 0.75) {
            this._leadVoice(f * 2, t, len, false, 0.35);
        }
    }

    _leadVoice(f, t, len, soft, gainScale = 1) {
        const e = this.engine;
        const ctx = e.ctx;
        const dest = this.layers.lead.node;
        const type = soft ? 'triangle' : this.key.lead;

        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.Q.value = 2;
        filt.frequency.setValueAtTime(soft ? 1800 : 1200, t);
        filt.frequency.exponentialRampToValueAtTime(soft ? 1800 : 3400 + this.intensity * 2000, t + 0.04);
        filt.frequency.exponentialRampToValueAtTime(soft ? 1200 : 1500, t + len);
        filt.connect(dest);

        // Delayed vibrato for a sung quality on long notes
        const vib = ctx.createOscillator();
        vib.frequency.value = 5.2;
        const vibAmt = ctx.createGain();
        vibAmt.gain.setValueAtTime(0, t);
        vibAmt.gain.linearRampToValueAtTime(len > 0.35 ? 14 : 0, t + Math.min(len, 0.5));
        vib.connect(vibAmt);

        const peak = (soft ? 0.12 : 0.1) * gainScale;
        const from = this._leadFreq > 0 && !soft ? this._leadFreq : f;
        this._leadFreq = f;
        for (const det of soft ? [0] : [-6, 6]) {
            const o = ctx.createOscillator();
            o.type = type;
            o.detune.value = det;
            // Portamento: slide in from the previous note
            o.frequency.setValueAtTime(from, t);
            o.frequency.exponentialRampToValueAtTime(f, t + 0.035);
            vibAmt.connect(o.detune);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(peak, t + (soft ? 0.06 : 0.012));
            g.gain.setValueAtTime(peak, t + Math.max(0.02, len - 0.08));
            g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.12);
            o.connect(g).connect(filt);
            o.start(t);
            o.stop(t + len + 0.2);
        }
        vib.start(t);
        vib.stop(t + len + 0.2);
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

    _snare(t, vel = 1) {
        const e = this.engine;
        const dest = this.layers.snare.node;
        e.noise(dest, { t, dur: 0.18, peak: 0.5 * vel, filter: 'bandpass', freq: 1900, q: 0.8 });
        e.tone(dest, { type: 'triangle', freq: 210, to: 150, t, dur: 0.12, peak: 0.35 * vel });
        // Wet snare tail into the reverb
        const send = e.ctx.createGain();
        send.gain.value = 0.5;
        send.connect(e.musicVerb);
        e.noise(send, { t, dur: 0.12, peak: 0.25 * vel, filter: 'bandpass', freq: 2400, q: 0.6 });
    }

    /** Last beat of a phrase: tom run (falling) or snare roll, alternating. */
    _fill(s, t) {
        const e = this.engine;
        const dest = this.layers.snare.node;
        const toms = Math.floor(this.step / 64) % 2 === 0;
        if (toms) {
            const f = [220, 180, 140, 110][s - 12];
            e.tone(dest, { type: 'sine', freq: f, to: f * 0.6, t, dur: 0.22, attack: 0.002, peak: 0.55 });
            e.noise(dest, { t, dur: 0.05, peak: 0.12, filter: 'bandpass', freq: f * 4, q: 1 });
        } else {
            this._snare(t, 0.55 + (s - 12) * 0.15);
            this._snare(t + 60 / this.bpm / 8, 0.4 + (s - 12) * 0.12);
        }
    }

    _crash(t, vel) {
        const e = this.engine;
        const dest = this.layers.hats.node.gain.value > 0.01 ? this.layers.hats.node : this.layers.kick.node;
        e.noise(dest, { t, dur: 1.6, attack: 0.002, peak: 0.45 * vel, filter: 'highpass', freq: 4500, q: 0.4 });
        e.noise(dest, { t, dur: 0.9, attack: 0.002, peak: 0.2 * vel, filter: 'bandpass', freq: 7500, q: 1.5 });
    }

    /** Noise riser across the end of a breakdown, into the drop. */
    _riser(t, dur) {
        const e = this.engine;
        e.noise(this.layers.snare.node, {
            t, dur, attack: dur * 0.95, peak: 0.35, filter: 'bandpass', freq: 300, to: 7000, q: 1.2
        });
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

    /** Biome percussion: desert hand drum, snow chimes. */
    _perc(s, t) {
        const e = this.engine;
        const dest = this.layers.perc.node;
        if (this.key.perc === 'darbuka') {
            // Maqsum-like pattern: dum (low) and tek (high)
            const dum = s === 0 || s === 7 || s === 8;
            const tek = s === 4 || s === 11 || s === 12 || s === 14;
            if (dum) {
                e.tone(dest, { type: 'sine', freq: 180, to: 110, t, dur: 0.22, attack: 0.002, peak: 0.5 });
            } else if (tek) {
                e.tone(dest, { type: 'sine', freq: 540, to: 420, t, dur: 0.06, attack: 0.001, peak: 0.25 });
                e.noise(dest, { t, dur: 0.04, peak: 0.25, filter: 'bandpass', freq: 3200, q: 2 });
            }
        } else if (this.key.perc === 'chime') {
            // Sparse glassy chimes on the off-beats
            if (s % 4 !== 3 || Math.random() > 0.5) return;
            const f = this.note(this._chordAt(this.step) + [0, 2, 4][Math.floor(Math.random() * 3)], 2);
            e.tone(dest, { type: 'sine', freq: f, t, dur: 0.6, attack: 0.002, peak: 0.08 });
            e.tone(dest, { type: 'sine', freq: f * 2.76, t, dur: 0.25, attack: 0.002, peak: 0.025 });
        }
    }

    _arp(step, deg, t, stepDur) {
        const e = this.engine;
        const ctx = e.ctx;
        const bell = this.key.arp === 'bell';
        // Bell arps move in 8ths with a longer ring; synth arps in 16ths
        if (bell && step % 2 === 1) return;
        const pattern = bell ? [0, 2, 1, 3, 2, 4, 3, 5] : [0, 1, 2, 3, 4, 5, 4, 3];
        const i = pattern[(bell ? step / 2 : step) % pattern.length];
        const tones = this._chordTones(deg);
        const d = tones[i % 3] + 7 * Math.floor(i / 3);
        if (bell) {
            const f = this.note(d, 1);
            e.tone(this.layers.arp.node, { type: 'sine', freq: f, t, dur: 0.7, attack: 0.002, peak: 0.2 });
            e.tone(this.layers.arp.node, { type: 'sine', freq: f * 3.01, t, dur: 0.2, attack: 0.002, peak: 0.04 });
        } else {
            const filt = ctx.createBiquadFilter();
            filt.type = 'lowpass';
            filt.frequency.value = 1800 + this.intensity * 2000;
            filt.Q.value = 3;
            filt.connect(this.layers.arp.node);
            e.tone(filt, { type: 'square', freq: this.note(d, 1), t, dur: stepDur * 0.9, attack: 0.003, peak: 0.18 });
        }
        if (step % 64 === 0 || this.delay.delayTime.value === 0) {
            this.delay.delayTime.setValueAtTime(stepDur * 3, t);
        }
    }

    _bells(s, deg, t) {
        // Sparse, wandering bell tones over the menu pad — the "void" drifting
        if (s % 4 !== 0 || Math.random() > 0.25) return;
        const e = this.engine;
        const tones = this._chordTones(deg);
        const d = tones[Math.floor(Math.random() * 3)] + 7;
        const f = this.note(d, 1);
        const dest = this.layers.bells.node;
        e.tone(dest, { type: 'sine', freq: f, t, dur: 2.4, attack: 0.004, peak: 0.12 });
        // Inharmonic partial gives the bell its shimmer
        e.tone(dest, { type: 'sine', freq: f * 2.76, t, dur: 0.9, attack: 0.002, peak: 0.04 });
    }
}
