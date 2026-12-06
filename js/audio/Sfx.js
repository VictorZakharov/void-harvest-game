// ==================== SOUND EFFECTS ====================
// Synthesized one-shots for gameplay and UI. Each call is cheap and safe to
// make from hot paths: gates (see AudioEngine.gate) drop sounds that would
// pile up, and everything no-ops until the player has interacted with the
// page (browser autoplay rules).
//
// Musical SFX (pickups, level-up, wave, revive) borrow the score's current
// key from the music director, so they always harmonize with the music.

const rand = (a, b) => a + Math.random() * (b - a);

export class Sfx {
    constructor(engine, music) {
        this.e = engine;
        this.music = music;
        this._xpLadder = 0;
        this._xpLast = 0;
        this._heartNext = 0;
    }

    _at(x, y, base = 1) {
        if (x === undefined) return { pan: 0, gain: base };
        const s = this.e.spatial(x, y);
        return { pan: s.pan, gain: base * s.gain };
    }

    // ---------- player weapon ----------

    shoot(projectiles = 1) {
        const e = this.e;
        if (!e.gate('shoot', 0.045, 4, 0.12)) return;
        const t = e.now;
        const out = e.out(0.2, rand(-0.06, 0.06), 0.06);
        const p = rand(0.94, 1.06);
        const lp = e.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 3800;
        lp.connect(out);
        e.tone(lp, { type: 'square', freq: 1500 * p, to: 260 * p, glide: 0.07, t, dur: 0.09, peak: 0.07 });
        e.tone(lp, { type: 'sine', freq: 900 * p, to: 180, glide: 0.06, t, dur: 0.08, peak: 0.12 });
        // Multishot: a detuned double for a wider, heavier volley
        if (projectiles > 1) {
            e.tone(lp, { type: 'sawtooth', freq: 1200 * p, to: 200, glide: 0.08, t, dur: 0.1, peak: 0.035, detune: 25 });
        }
        e.noise(out, { t, dur: 0.025, peak: 0.08, filter: 'highpass', freq: 5000 });
    }

    hit(x, y) {
        const e = this.e;
        if (!e.gate('hit', 0.028, 6, 0.08)) return;
        const { pan, gain } = this._at(x, y, 0.7);
        const out = e.out(gain, pan, 0.04);
        const t = e.now;
        e.noise(out, { t, dur: 0.035, peak: 0.18, filter: 'bandpass', freq: rand(2200, 3200), q: 2 });
        e.tone(out, { type: 'sine', freq: 240, to: 110, t, dur: 0.06, peak: 0.16 });
    }

    // ---------- enemies ----------

    death(type, x, y) {
        const e = this.e;
        if (!e.gate('death', 0.03, 7, 0.4)) return;
        const t = e.now;
        const big = type === 'tank';
        const { pan, gain } = this._at(x, y, big ? 1.1 : 0.85);
        const out = e.out(gain, pan, big ? 0.3 : 0.12);

        switch (type) {
            case 'tank':
                e.tone(out, { type: 'sine', freq: 95, to: 32, t, dur: 0.55, peak: 0.6 });
                e.noise(out, { t, dur: 0.45, peak: 0.4, filter: 'lowpass', freq: 1400, to: 160 });
                e.tone(out, { type: 'square', freq: 70, to: 40, t, dur: 0.25, peak: 0.08 });
                break;
            case 'fast':
                e.tone(out, { type: 'sawtooth', freq: rand(900, 1100), to: 180, t, dur: 0.11, peak: 0.08 });
                e.noise(out, { t, dur: 0.09, peak: 0.2, filter: 'bandpass', freq: 2400, to: 700, q: 3 });
                break;
            case 'shooter':
                // Metallic crunch: two detuned squares through a falling band
                e.tone(out, { type: 'square', freq: 420, to: 80, t, dur: 0.18, peak: 0.07 });
                e.tone(out, { type: 'square', freq: 433, to: 76, t, dur: 0.18, peak: 0.07 });
                e.noise(out, { t, dur: 0.16, peak: 0.25, filter: 'bandpass', freq: 1600, to: 400, q: 4 });
                break;
            case 'ice': {
                // Shatter: a spray of glassy pings
                e.noise(out, { t, dur: 0.12, peak: 0.14, filter: 'highpass', freq: 5000 });
                for (let i = 0; i < 4; i++) {
                    const ti = t + i * rand(0.008, 0.02);
                    e.tone(out, { type: 'sine', freq: rand(2400, 5200), t: ti, dur: rand(0.15, 0.35), peak: 0.035 });
                }
                break;
            }
            default:
                // Wet squelch
                e.noise(out, { t, dur: 0.14, peak: 0.3, filter: 'bandpass', freq: rand(1100, 1400), to: 260, q: 4 });
                e.tone(out, { type: 'sine', freq: 190, to: 50, t, dur: 0.16, peak: 0.28 });
        }
    }

    enemyShot(type, x, y) {
        const e = this.e;
        if (!e.gate('enemyShot', 0.06, 3, 0.12)) return;
        const { pan, gain } = this._at(x, y, 0.6);
        if (gain < 0.04) return;
        const out = e.out(gain, pan, 0.08);
        const t = e.now;
        if (type === 'ice') {
            e.tone(out, { type: 'sine', freq: 1700, to: 950, t, dur: 0.12, peak: 0.1 });
            e.noise(out, { t, dur: 0.08, peak: 0.06, filter: 'highpass', freq: 6000 });
        } else {
            e.tone(out, { type: 'square', freq: 520, to: 210, t, dur: 0.09, peak: 0.06 });
            e.noise(out, { t, dur: 0.05, peak: 0.08, filter: 'bandpass', freq: 900, q: 2 });
        }
    }

    explosion(x, y) {
        const e = this.e;
        if (!e.gate('explosion', 0.05, 4, 0.4)) return;
        const { pan, gain } = this._at(x, y, 0.7);
        const out = e.out(gain, pan, 0.2);
        const t = e.now;
        e.noise(out, { t, dur: 0.32, peak: 0.4, filter: 'lowpass', freq: 2200, to: 180 });
        e.tone(out, { type: 'sine', freq: 80, to: 32, t, dur: 0.3, peak: 0.35 });
    }

    freeze(x, y) {
        const e = this.e;
        if (!e.gate('freeze', 0.08, 3, 0.5)) return;
        const { pan, gain } = this._at(x, y, 0.6);
        const out = e.out(gain, pan, 0.35);
        const t = e.now;
        [7, 9, 11].forEach((d, i) => {
            e.tone(out, { type: 'sine', freq: this.music.note(d, 1), t: t + i * 0.025, dur: 0.45, peak: 0.06 });
        });
        e.noise(out, { t, dur: 0.25, peak: 0.08, filter: 'highpass', freq: 7000 });
    }

    deflect(x, y) {
        const e = this.e;
        if (!e.gate('deflect', 0.05, 3, 0.3)) return;
        const { pan, gain } = this._at(x, y, 0.8);
        const out = e.out(gain, pan, 0.25);
        const t = e.now;
        e.tone(out, { type: 'sine', freq: 2100, t, dur: 0.28, peak: 0.12 });
        e.tone(out, { type: 'sine', freq: 3170, t, dur: 0.18, peak: 0.06 });
        e.noise(out, { t, dur: 0.03, peak: 0.15, filter: 'highpass', freq: 4000 });
    }

    // ---------- player ----------

    playerHurt(source) {
        const e = this.e;
        const t = e.now;
        if (source === 'ice') {
            // Frost DoT tick: a dry crackle, not a full hit
            if (!e.gate('iceTick', 0.25, 1, 0.1)) return;
            const out = e.out(0.5, 0, 0.05);
            e.noise(out, { t, dur: 0.06, peak: 0.2, filter: 'bandpass', freq: 3500, q: 3 });
            return;
        }
        if (!e.gate('hurt', 0.12, 2, 0.2)) return;
        const out = e.out(0.9, 0, 0.08);
        e.noise(out, { t, dur: 0.12, peak: 0.45, filter: 'lowpass', freq: 1100, to: 300 });
        e.tone(out, { type: 'square', freq: 170, to: 55, t, dur: 0.15, peak: 0.14 });
        e.duckMusic(0.45, 0.04, 0.35);
    }

    shieldBlock() {
        const e = this.e;
        if (!e.gate('shield', 0.1, 2, 0.4)) return;
        const out = e.out(0.7, 0, 0.3);
        const t = e.now;
        e.tone(out, { type: 'sine', freq: 1800, to: 2400, t, dur: 0.35, peak: 0.12 });
        e.tone(out, { type: 'triangle', freq: 2700, t, dur: 0.25, peak: 0.05 });
        e.noise(out, { t, dur: 0.2, peak: 0.1, filter: 'bandpass', freq: 3000, to: 8000, q: 2 });
    }

    downed() {
        const e = this.e;
        if (!e.gate('downed', 0.5, 1, 1.5)) return;
        const out = e.out(0.9, 0, 0.4);
        const t = e.now;
        e.tone(out, { type: 'sawtooth', freq: 420, to: 55, t, dur: 1.3, peak: 0.1, detune: -10 });
        e.tone(out, { type: 'sawtooth', freq: 425, to: 54, t, dur: 1.3, peak: 0.1, detune: 10 });
        e.tone(out, { type: 'sine', freq: 70, to: 30, t, dur: 0.9, peak: 0.5 });
        e.noise(out, { t, dur: 0.6, peak: 0.3, filter: 'lowpass', freq: 900, to: 100 });
    }

    /** Low-health heartbeat; call every frame, it paces itself. */
    heartbeat(hpFraction) {
        const e = this.e;
        if (!e.ready || hpFraction <= 0 || hpFraction > 0.25) return;
        const t = e.now;
        if (t < this._heartNext) return;
        // Faster as health drops
        this._heartNext = t + 0.55 + hpFraction * 2.4;
        const out = e.out(0.5, 0, 0);
        e.tone(out, { type: 'sine', freq: 62, to: 45, t, dur: 0.14, peak: 0.45 });
        e.tone(out, { type: 'sine', freq: 58, to: 42, t: t + 0.18, dur: 0.16, peak: 0.32 });
    }

    // ---------- pickups ----------

    pickupXP() {
        const e = this.e;
        if (!e.gate('xp', 0.035, 6, 0.4)) return;
        const t = e.now;
        // Quick streaks climb the scale; a pause resets the ladder
        if (t - this._xpLast > 0.7) this._xpLadder = 0;
        this._xpLast = t;
        const d = Math.min(this._xpLadder, 13);
        this._xpLadder++;
        const f = this.music.note(this.music.chordDegree + d, 1);
        const out = e.out(0.7, rand(-0.15, 0.15), 0.3);
        e.tone(out, { type: 'sine', freq: f, t, dur: 0.28, peak: 0.12 });
        e.tone(out, { type: 'triangle', freq: f * 2, t, dur: 0.1, peak: 0.03 });
    }

    pickupHealth() {
        const e = this.e;
        if (!e.gate('hp', 0.08, 2, 0.6)) return;
        const t = e.now;
        const out = e.out(0.7, 0, 0.35);
        const base = this.music.chordDegree;
        [0, 2, 4, 7].forEach((d, i) => {
            e.tone(out, { type: 'triangle', freq: this.music.note(base + d, 0), t: t + i * 0.05, dur: 0.5, peak: 0.08 });
        });
        e.noise(out, { t, dur: 0.4, peak: 0.05, filter: 'bandpass', freq: 3000, to: 9000, q: 1 });
    }

    // ---------- big moments ----------

    /** Level-up: a riser synced to the surge, then a burst at its peak. */
    levelUp(surgeMs = 1400) {
        const e = this.e;
        if (!e.ready) return;
        const ctx = e.ctx;
        const t = e.now;
        const surge = surgeMs / 1000;
        const out = e.out(0.85, 0, 0.45);

        // Riser: filtered detuned saws opening up + a rising noise sweep
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.Q.value = 6;
        filt.frequency.setValueAtTime(250, t);
        filt.frequency.exponentialRampToValueAtTime(5000, t + surge);
        filt.connect(out);
        const root = this.music.chordDegree;
        [0, 4, 7].forEach(d => {
            for (const det of [-12, 12]) {
                const o = ctx.createOscillator();
                o.type = 'sawtooth';
                o.frequency.value = this.music.note(root + d, -1);
                o.detune.value = det;
                const g = ctx.createGain();
                g.gain.setValueAtTime(0.0001, t);
                g.gain.exponentialRampToValueAtTime(0.05, t + surge);
                g.gain.exponentialRampToValueAtTime(0.0001, t + surge + 0.15);
                o.connect(g).connect(filt);
                o.start(t);
                o.stop(t + surge + 0.2);
            }
        });
        e.noise(out, { t, dur: surge, attack: surge * 0.9, peak: 0.12, filter: 'bandpass', freq: 400, to: 6000, q: 1.5 });

        // Burst at the peak: bell chord + sub boom + shimmer
        const tb = t + surge;
        const burst = e.out(0.9, 0, 0.6);
        [0, 2, 4, 7, 9].forEach((d, i) => {
            const f = this.music.note(root + d, 1);
            e.tone(burst, { type: 'sine', freq: f, t: tb + i * 0.03, dur: 1.8, peak: 0.08 });
            e.tone(burst, { type: 'triangle', freq: f * 2, t: tb + i * 0.03, dur: 0.5, peak: 0.02 });
        });
        e.tone(burst, { type: 'sine', freq: 110, to: 40, t: tb, dur: 0.7, peak: 0.5 });
        e.noise(burst, { t: tb, dur: 0.8, peak: 0.15, filter: 'highpass', freq: 6000 });
    }

    /** Downed player's level-up: soft dust shimmer, no fanfare. */
    levelUpDust() {
        const e = this.e;
        if (!e.ready) return;
        const t = e.now;
        const out = e.out(0.5, 0, 0.6);
        for (let i = 0; i < 9; i++) {
            const f = this.music.note(this.music.chordDegree + Math.floor(rand(0, 10)), 1);
            e.tone(out, { type: 'sine', freq: f, t: t + i * rand(0.06, 0.12), dur: 0.5, peak: 0.04 });
        }
    }

    cardSelect() {
        const e = this.e;
        if (!e.ready) return;
        const t = e.now;
        const out = e.out(0.7, 0, 0.35);
        e.noise(out, { t, dur: 0.45, attack: 0.2, peak: 0.12, filter: 'bandpass', freq: 500, to: 3500, q: 1.2 });
        const root = this.music.chordDegree;
        [0, 4, 7].forEach(d => {
            e.tone(out, { type: 'triangle', freq: this.music.note(root + d, 0), t: t + 0.05, dur: 0.9, attack: 0.08, peak: 0.06 });
        });
    }

    cardLand() {
        const e = this.e;
        if (!e.ready) return;
        const t = e.now;
        const out = e.out(0.7, 0, 0.4);
        const root = this.music.chordDegree;
        [0, 2, 4, 7, 9, 11].forEach((d, i) => {
            e.tone(out, { type: 'sine', freq: this.music.note(root + d, 1), t: t + i * 0.035, dur: 0.35, peak: 0.07 });
        });
        e.tone(out, { type: 'sine', freq: 140, to: 60, t, dur: 0.18, peak: 0.3 });
    }

    wave() {
        const e = this.e;
        if (!e.ready) return;
        const t = e.now;
        const out = e.out(0.8, 0, 0.6);
        // A distant gong: low fundamental + inharmonic partials
        const f = this.music.note(this.music.chordDegree, -2);
        e.tone(out, { type: 'sine', freq: f, t, dur: 3, attack: 0.01, peak: 0.3 });
        e.tone(out, { type: 'sine', freq: f * 2.76, t, dur: 1.8, attack: 0.01, peak: 0.08 });
        e.tone(out, { type: 'sine', freq: f * 5.4, t, dur: 0.9, attack: 0.01, peak: 0.04 });
        e.noise(out, { t, dur: 0.6, attack: 0.01, peak: 0.06, filter: 'bandpass', freq: 800, to: 300, q: 2 });
    }

    shockwave() {
        const e = this.e;
        if (!e.gate('shockwave', 0.2, 1, 0.6)) return;
        const out = e.out(0.9, 0, 0.3);
        const t = e.now;
        e.tone(out, { type: 'sine', freq: 130, to: 30, t, dur: 0.6, peak: 0.6 });
        e.noise(out, { t, dur: 0.5, peak: 0.3, filter: 'lowpass', freq: 3000, to: 120 });
    }

    revive() {
        const e = this.e;
        if (!e.ready) return;
        const t = e.now;
        const out = e.out(0.8, 0, 0.5);
        const root = this.music.chordDegree;
        [0, 2, 4, 7, 11, 14].forEach((d, i) => {
            e.tone(out, { type: 'triangle', freq: this.music.note(root + d, 0), t: t + i * 0.06, dur: 0.7, peak: 0.07 });
        });
    }

    runStart() {
        const e = this.e;
        if (!e.ready) return;
        const t = e.now;
        const out = e.out(0.8, 0, 0.4);
        e.noise(out, { t, dur: 0.5, attack: 0.4, peak: 0.12, filter: 'bandpass', freq: 300, to: 4000, q: 1.5 });
        e.tone(out, { type: 'sine', freq: 55, to: 110, t, dur: 0.5, attack: 0.3, peak: 0.3 });
        e.tone(out, { type: 'sine', freq: 90, to: 35, t: t + 0.5, dur: 0.6, peak: 0.5 });
    }

    gameOver() {
        const e = this.e;
        if (!e.ready) return;
        const t = e.now;
        const out = e.out(0.85, 0, 0.7);
        // Slow descending minor line over a low drone
        const root = this.music.chordDegree;
        [7, 4, 2, 0].forEach((d, i) => {
            e.tone(out, { type: 'triangle', freq: this.music.note(root + d, 0), t: t + 0.4 + i * 0.32, dur: 1.1, attack: 0.02, peak: 0.08 });
        });
        e.tone(out, { type: 'sawtooth', freq: this.music.note(root, -2), t, dur: 3, attack: 0.4, peak: 0.05 });
    }

    // ---------- UI ----------

    uiHover() {
        const e = this.e;
        if (!e.gate('uiHover', 0.04, 2, 0.05)) return;
        const out = e.out(0.35, 0, 0.02);
        e.tone(out, { type: 'triangle', freq: 1250, t: e.now, dur: 0.035, peak: 0.05 });
    }

    /** A teammate's chat line: a soft two-note blip (js/ui/ChatPanel.js) */
    chat() {
        const e = this.e;
        if (!e.gate('chat', 0.25, 1, 0.2)) return;
        const out = e.out(0.45, 0, 0.08);
        const t = e.now;
        e.tone(out, { type: 'sine', freq: 880, t, dur: 0.07, peak: 0.07 });
        e.tone(out, { type: 'sine', freq: 1320, t: t + 0.07, dur: 0.1, peak: 0.06 });
    }

    uiClick() {
        const e = this.e;
        if (!e.gate('uiClick', 0.04, 2, 0.12)) return;
        const out = e.out(0.5, 0, 0.08);
        const t = e.now;
        e.tone(out, { type: 'sine', freq: 660, t, dur: 0.06, peak: 0.12 });
        e.tone(out, { type: 'sine', freq: 990, t: t + 0.04, dur: 0.08, peak: 0.1 });
    }
}
