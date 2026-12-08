// ==================== AUDIO ENGINE ====================
// Every sound in the game is synthesized at runtime with the Web Audio API:
// no audio files, nothing to download. This module owns the AudioContext,
// the mix (buses, reverb, master compressor), autoplay unlocking, the volume
// settings (sound FX and music separately) and small helpers the SFX kit and the music director build on.
//
// Mix:
//   sfxBus → sfxLevel ──────────────────┐
//   musicBus → filter → duck → musicLevel ┼→ master → compressor → speakers
//   reverb (sends via sfx/music levels) ─┘

const VOLUME_DEFAULT = 0.6;
// Perceptual curve: Off/Low/Med/High steps feel evenly spaced
const curve = (v) => v * v;

// The noise and the reverb's impulse draw on their own generator, not Math.random: they are made in idle
// time now, at no fixed moment, and the lab seeds Math.random to make runs repeat (tools/lab)
let noiseState = 0x9e3779b9;
const noise = () => {
    noiseState ^= noiseState << 13; noiseState ^= noiseState >>> 17; noiseState ^= noiseState << 5;
    return (noiseState >>> 0) / 4294967296 * 2 - 1;
};

export class AudioEngine {
    constructor() {
        this.ctx = null;
        // 0..1 each, persisted by the game
        this.sfxVolume = VOLUME_DEFAULT;
        this.musicVolume = VOLUME_DEFAULT;
        this.muted = false; // [M]: silences everything, keeps both levels
        // Listener = the player's position in world units, plus camera yaw so
        // left/right panning matches what is on screen
        this.listener = { x: 0, y: 0, yaw: 0 };
        this._gates = new Map();
        this._unlockBound = () => this.unlock();
        this._wasRunning = false;

        // Autoplay: browsers only allow sound after a user gesture
        ['pointerdown', 'keydown', 'touchstart'].forEach(ev =>
            window.addEventListener(ev, this._unlockBound, { capture: true, passive: true }));

        // The context and its mix are made in idle time from boot, suspended; the first gesture only resumes
        // them. Made in the gesture, they cost the first press 60 ms (240 ms on a slow laptop's CPU): the
        // reverb's impulse and the convolver's own processing of it, and opening the output.
        this._steps = null;
        const idle = globalThis.requestIdleCallback
            ? (f) => globalThis.requestIdleCallback(f, { timeout: 2000 })
            : (f) => setTimeout(() => f({ timeRemaining: () => 8 }), 50);
        const prepare = (deadline) => {
            while (!this._stepBuild()) if (deadline.timeRemaining() < 4) { idle(prepare); return; }
        };
        idle(prepare);

        // Hidden tab: stop the clock entirely (music would otherwise drift on)
        document.addEventListener('visibilitychange', () => {
            if (!this.ctx) return;
            if (document.hidden) {
                this._wasRunning = this.ctx.state === 'running';
                this.ctx.suspend();
            } else if (this._wasRunning) {
                this.ctx.resume();
            }
        });
    }

    get ready() {
        // (a context allowed to run without a gesture can be running before idle time has made the whole mix)
        return !!this._built && !!this.ctx && this.ctx.state === 'running';
    }

    get now() {
        return this.ctx ? this.ctx.currentTime : 0;
    }

    unlock() {
        this._build(); // whatever idle time hasn't made yet
        if (this.ctx && this.ctx.state === 'suspended' && !document.hidden) {
            this.ctx.resume().then(() => {
                if (this.ctx.state === 'running') {
                    ['pointerdown', 'keydown', 'touchstart'].forEach(ev =>
                        window.removeEventListener(ev, this._unlockBound, { capture: true }));
                    if (this.onUnlock) this.onUnlock();
                }
            }).catch(() => { });
        }
    }

    /** Makes the context and the mix, whole (the steps idle time hasn't taken). */
    _build() {
        while (!this._stepBuild());
    }

    /** One step of making the context and the mix; true once all is made (or there is no Web Audio). */
    _stepBuild() {
        if (this._built) return true;
        if (!this._steps) this._steps = this._buildSteps();
        if (!this._steps.next().done) return false;
        this._built = true;
        this._steps = null;
        return true;
    }

    *_buildSteps() {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        // Made before any gesture it starts suspended (and browsers say so in the console); a gesture resumes it
        const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
        yield;

        this.comp = ctx.createDynamicsCompressor();
        this.comp.threshold.value = -16;
        this.comp.knee.value = 12;
        this.comp.ratio.value = 4;
        this.comp.attack.value = 0.004;
        this.comp.release.value = 0.22;
        this.comp.connect(ctx.destination);

        this.master = ctx.createGain();
        this.master.connect(this.comp);

        // Channel volumes (the player's two settings)
        this.sfxLevel = ctx.createGain();
        this.sfxLevel.connect(this.master);
        this.musicLevel = ctx.createGain();
        this.musicLevel.connect(this.master);

        // Reverb: a generated impulse response (decaying stereo noise)
        this.reverb = ctx.createConvolver();
        this.reverb.buffer = yield* this._impulse(2.8, 2.6);
        yield;
        this.reverbReturn = ctx.createGain();
        this.reverbReturn.gain.value = 0.32;
        this.reverb.connect(this.reverbReturn).connect(this.master);
        // Reverb sends enter through per-channel levels, so turning a channel
        // off silences its echoes too
        this.sfxVerb = ctx.createGain();
        this.sfxVerb.connect(this.reverb);
        this.musicVerb = ctx.createGain();
        this.musicVerb.connect(this.reverb);

        this.sfxBus = ctx.createGain();
        this.sfxBus.gain.value = 0.9;
        this.sfxBus.connect(this.sfxLevel);

        // Music: bus → low-pass (pause/level-up muffle) → duck (dips when the player is hit)
        this.musicBus = ctx.createGain();
        this.musicBus.gain.value = 0.5; // music sits under the action
        this.musicFilter = ctx.createBiquadFilter();
        this.musicFilter.type = 'lowpass';
        this.musicFilter.frequency.value = 18000;
        this.musicFilter.Q.value = 0.7;
        this.musicDuck = ctx.createGain();
        this.musicBus.connect(this.musicFilter).connect(this.musicDuck).connect(this.musicLevel);

        // Two seconds of white noise, shared by every noise-based sound
        const len = ctx.sampleRate * 2;
        this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = noise();
        yield;

        this._applyVolume();
    }

    /** The reverb's impulse: decaying stereo noise, made a slice at a time (a step a slice). */
    *_impulse(seconds, decay) {
        const ctx = this.ctx;
        const len = Math.floor(ctx.sampleRate * seconds);
        const buf = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const d = buf.getChannelData(ch);
            for (let i = 0; i < len; i++) {
                const t = i / len;
                // Soft pre-delay ramp, then exponential tail
                const env = Math.min(1, i / (ctx.sampleRate * 0.012)) * Math.pow(1 - t, decay);
                d[i] = noise() * env;
                if ((i & 0x7fff) === 0x7fff) yield;
            }
        }
        return buf;
    }

    // ---------- volume ----------

    setVolumes({ sfx = this.sfxVolume, music = this.musicVolume, muted = this.muted } = {}) {
        const clamp = (v) => Math.max(0, Math.min(1, v));
        this.sfxVolume = clamp(sfx);
        this.musicVolume = clamp(music);
        this.muted = !!muted;
        this._applyVolume();
    }

    _applyVolume() {
        if (!this.musicVerb) return; // the mix isn't made yet (its last step applies the levels)
        const t = this.ctx.currentTime;
        this.master.gain.setTargetAtTime(this.muted ? 0 : 0.95, t, 0.05);
        const s = curve(this.sfxVolume);
        const m = curve(this.musicVolume);
        this.sfxLevel.gain.setTargetAtTime(s, t, 0.05);
        this.sfxVerb.gain.setTargetAtTime(s, t, 0.05);
        this.musicLevel.gain.setTargetAtTime(m, t, 0.05);
        this.musicVerb.gain.setTargetAtTime(m, t, 0.05);
    }

    // ---------- helpers for the sound kit ----------

    /**
     * Rate/voice limiter. Returns false if the sound should be skipped:
     * closer than minGap seconds to the previous one, or maxVoices still
     * ringing. Keeps 40 kills in one frame from becoming a wall of noise.
     */
    gate(name, minGap, maxVoices, dur) {
        if (!this.ready) return false;
        const t = this.ctx.currentTime;
        let g = this._gates.get(name);
        if (!g) {
            g = { last: -1, ends: [] };
            this._gates.set(name, g);
        }
        if (t - g.last < minGap) return false;
        g.ends = g.ends.filter(e => e > t);
        if (g.ends.length >= maxVoices) return false;
        g.last = t;
        g.ends.push(t + dur);
        return true;
    }

    /** Pan (-1..1) and distance gain for a world position. */
    spatial(x, y) {
        const dx = x - this.listener.x;
        const dy = y - this.listener.y;
        const c = Math.cos(this.listener.yaw);
        const s = Math.sin(this.listener.yaw);
        const sx = c * dx - s * dy; // screen-space horizontal offset
        const dist = Math.hypot(dx, dy);
        const pan = Math.max(-0.8, Math.min(0.8, sx / 520));
        const gain = 1 / (1 + (dist / 520) * (dist / 520));
        return { pan, gain };
    }

    /**
     * Output strip for one sound: gain → stereo pan → sfx bus, with an
     * optional reverb send. Returns the input node.
     */
    out(gain = 1, pan = 0, verb = 0.15, bus = null) {
        const ctx = this.ctx;
        const g = ctx.createGain();
        g.gain.value = gain;
        let node = g;
        if (pan && ctx.createStereoPanner) {
            const p = ctx.createStereoPanner();
            p.pan.value = pan;
            g.connect(p);
            node = p;
        }
        node.connect(bus || this.sfxBus);
        if (verb > 0) {
            const send = ctx.createGain();
            send.gain.value = verb;
            node.connect(send).connect(this.sfxVerb);
        }
        return g;
    }

    /** Oscillator with an attack/decay envelope and an optional pitch glide. */
    tone(dest, {
        type = 'sine', freq = 440, to = null, t = this.now, dur = 0.2,
        attack = 0.005, peak = 0.3, glide = null, detune = 0, curve = 'exp'
    }) {
        const ctx = this.ctx;
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(freq, t);
        if (detune) o.detune.value = detune;
        if (to !== null) {
            const gt = glide !== null ? glide : dur;
            if (curve === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + gt);
            else o.frequency.linearRampToValueAtTime(to, t + gt);
        }
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(dest);
        o.start(t);
        o.stop(t + dur + 0.05);
        return o;
    }

    /** Filtered noise burst with an optional filter sweep. */
    noise(dest, {
        t = this.now, dur = 0.2, attack = 0.003, peak = 0.3,
        filter = 'bandpass', freq = 1000, to = null, q = 1
    }) {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        // Random start so repeated bursts don't sound identical
        const offset = Math.random() * 1.5;
        const f = ctx.createBiquadFilter();
        f.type = filter;
        f.frequency.setValueAtTime(freq, t);
        if (to !== null) f.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
        f.Q.value = q;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(f).connect(g).connect(dest);
        src.start(t, offset, dur + 0.05);
        return src;
    }

    /** Briefly pull the music down (sidechain-style), e.g. when the player is hit. */
    duckMusic(depth = 0.5, hold = 0.05, release = 0.35) {
        if (!this.ready) return;
        const p = this.musicDuck.gain;
        const t = this.ctx.currentTime;
        p.cancelScheduledValues(t);
        p.setValueAtTime(p.value, t);
        p.linearRampToValueAtTime(1 - depth, t + 0.02);
        p.setTargetAtTime(1, t + 0.02 + hold, release / 3);
    }
}
