// Render quality: High everywhere a GPU holds it, Low for weak ones (a tablet's Mali-G57 drew 6 fps at High).
// Pure: tests/unit/quality.test.mjs runs it in Node.
//
// Low draws the 3D scene at pixel ratio 1 (the HUD is HTML and stays sharp), the ground without its PBR maps
// (Lambert), no bloom, and hard 1-tap shadows on smaller maps. The scene's ground pixels lit by every light were
// half the frame on a GPU-bound screen, the bloom a third (`npm run lab -- parts --screen 3840x2160@2`).
//
// Chosen before the first frame, since the ground's material and the shadow type compile into every program:
//   ?quality=low|high   forces it (tests, a player who wants it)
//   saved 'low'         a run that stayed slow on this device (SlowWatch below) chose it for next time
//   the GPU's name      Mali, PowerVR and older Adreno start Low
// Mid-run, sustained slow frames drop what costs no new program: the pixel ratio and the bloom.

export const QUALITY_KEY = 'vh_quality';

/** GPUs that can't hold High at a tablet's resolution: Mali, PowerVR, Adreno up to the 640s. */
export const WEAK_GPU = /\bMali\b|PowerVR|Adreno \(TM\) ([1-5]\d\d|6[0-4]\d)\b/i;

/**
 * The quality to boot with.
 * @param {{query?: string|null, saved?: string|null, gpu?: string|null}} from
 * @returns {'high'|'low'}
 */
export function pickQuality({ query = null, saved = null, gpu = null } = {}) {
    if (query === 'low' || query === 'high') return query;
    if (saved === 'low') return 'low';
    if (gpu && WEAK_GPU.test(gpu)) return 'low';
    return 'high';
}

/** The pixel ratio the 3D scene draws at: the screen's (up to 2) on High, 1 on Low. */
export function sceneRatio(quality, devicePixelRatio = 1) {
    return quality === 'low' ? 1 : Math.min(devicePixelRatio || 1, 2);
}

/**
 * Sustained slow frames while playing: true once the median of the last `window` frames is over `slowMs`
 * (33 ms: under 30 fps). A single hitch (a shader compile, a level-up) moves no median.
 */
export class SlowWatch {
    constructor(window = 180, slowMs = 33) {
        this.window = window;
        this.slowMs = slowMs;
        this.times = [];
        this.tripped = false;
    }

    /** One playing frame's length (ms). @returns {boolean} true on the frame it trips (once). */
    frame(ms) {
        if (this.tripped || !(ms > 0)) return false;
        this.times.push(ms);
        if (this.times.length > this.window) this.times.shift();
        if (this.times.length < this.window) return false;
        const sorted = [...this.times].sort((a, b) => a - b);
        if (sorted[sorted.length >> 1] <= this.slowMs) return false;
        this.tripped = true;
        return true;
    }
}
