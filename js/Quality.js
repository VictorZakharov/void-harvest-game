// Render quality: High wherever frames keep up, Low where they don't (a tablet's Mali-G57 drew 6 fps at High).
// Pure: tests/unit/quality.test.mjs runs it in Node.
//
// Low draws the 3D scene at pixel ratio 1 (the HUD is HTML and stays sharp), the ground without its PBR maps
// (Lambert), no bloom, hard 1-tap shadows on smaller maps from the cursor's light alone (not the hero's), and the
// scene straight to the screen (no offscreen half-float image, no final pass: memory traffic a phone's GPU pays). The scene's ground pixels lit by every light were
// half the frame on a GPU-bound screen, the bloom a third (`npm run lab -- parts --screen 3840x2160@2`).
//
// The pause menu's Render quality setting: Auto (the default), High or Low, kept in this browser (localStorage).
// Auto is measured, never guessed from the device: it boots High, and frames that stay slow (SlowWatch below, in
// the menu or a run) choose Low, remembered for this browser's later visits. High and Low are the player's and
// never change by themselves.
// A switch changes all of it at once. The pixel ratio and the bloom need no new shader program; the ground and the
// shadows are in every program, so mid-run they change behind the loading screen while the run holds still
// (game.applyQualityNow), and in the menu at the next run's start, before its shader warm-up.
//   ?quality=low|high   forces it for this load (tests)

/** Auto's finding: 'low' once this browser's frames stayed slow. */
export const QUALITY_KEY = 'vh_quality';
/** The player's setting: 'auto' | 'high' | 'low'. */
export const QUALITY_SETTING_KEY = 'vh_quality_setting';

/** A stored setting read back: anything but 'high' or 'low' is Auto. */
export function readSetting(v) {
    return v === 'high' || v === 'low' ? v : 'auto';
}

/**
 * The quality to draw at.
 * @param {{query?: string|null, setting?: string|null, saved?: string|null}} from
 * @returns {'high'|'low'}
 */
export function pickQuality({ query = null, setting = null, saved = null } = {}) {
    if (query === 'low' || query === 'high') return query;
    const s = readSetting(setting);
    if (s !== 'auto') return s;
    return saved === 'low' ? 'low' : 'high';
}

/** The pixel ratio the 3D scene draws at: the screen's (up to 2) on High, 1 on Low. */
export function sceneRatio(quality, devicePixelRatio = 1) {
    return quality === 'low' ? 1 : Math.min(devicePixelRatio || 1, 2);
}

/**
 * Sustained slow frames: true once the median of the last `window` frames is over `slowMs`
 * (33 ms: under 30 fps). A single hitch (a shader compile, a level-up) moves no median.
 */
export class SlowWatch {
    constructor(window = 180, slowMs = 33) {
        this.window = window;
        this.slowMs = slowMs;
        this.times = [];
        this.tripped = false;
    }

    /** One frame's length (ms). @returns {boolean} true on the frame it trips (once). */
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
