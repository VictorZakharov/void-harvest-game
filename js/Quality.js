// Render quality: High wherever frames keep up, Low where they don't (a tablet's Mali-G57 drew 6 fps at High).
// Pure: tests/unit/quality.test.mjs runs it in Node.
//
// Low draws the 3D scene at pixel ratio 1 (the HUD is HTML and stays sharp), the ground without its PBR maps
// (Lambert), no bloom, hard 1-tap shadows on smaller maps from the cursor's light alone (not the hero's), and the
// scene straight to the screen (no offscreen half-float image, no final pass: memory traffic a phone's GPU pays). The scene's ground pixels lit by every light were
// half the frame on a GPU-bound screen, the bloom a third (`npm run lab -- parts --screen 3840x2160@2`).
//
// The pause menu's Render quality setting: Auto (the default), High or Low, kept in this browser (localStorage).
// Auto is measured, never guessed from the device: it boots High, and slow frames choose Low, remembered for this
// browser's later visits. They are looked for twice: a few whole frames behind the loading screen before a solo or
// local 2P run shows (probeSlow; game.warmUpRun), so a weak device starts its first run on Low, and every frame
// after (SlowWatch). High and Low are the player's and never change by themselves.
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

/** Under 30 fps: a frame longer than this is slow. */
export const SLOW_MS = 33;

/**
 * How long frames must stay slow before Auto turns Low: clearly slow ones (under 20 fps) sooner than ones
 * just under 30 fps. Not sooner than this: Low is remembered, and another program can slow a fast device for a
 * couple of seconds (a weak one is caught before its run, probeSlow). Counted in time, not frames: 180 frames, as it was, were 27 s at a weak phone's
 * 150 ms, longer than its players stayed.
 */
export const SLOW_RUNGS = [{ ms: 50, span: 4000 }, { ms: SLOW_MS, span: 6000 }];

/** The fewest frames judged: a few long hitches in a row fill a span by themselves. */
const MIN_FRAMES = 12;

/**
 * Sustained slow frames: true once most frames of a rung's last `span` ms were over its `ms`. A single hitch
 * (a shader compile, a level-up) is one frame among many.
 */
export class SlowWatch {
    constructor(rungs = SLOW_RUNGS) {
        this.rungs = rungs.map((r) => ({ ...r, times: [], sum: 0, over: 0 }));
        this.tripped = false;
    }

    /** One frame's length (ms). @returns {boolean} true on the frame it trips (once). */
    frame(ms) {
        if (this.tripped || !(ms > 0)) return false;
        for (const r of this.rungs) {
            r.times.push(ms);
            r.sum += ms;
            if (ms > r.ms) r.over++;
            // the oldest go while the rest still fill the span
            while (r.times.length > MIN_FRAMES && r.sum - r.times[0] >= r.span) {
                const old = r.times.shift();
                r.sum -= old;
                if (old > r.ms) r.over--;
            }
            if (r.sum >= r.span && r.times.length >= MIN_FRAMES && r.over * 2 > r.times.length) this.tripped = true;
        }
        return this.tripped;
    }
}

/** The most frames the check behind the loading screen draws. */
export const PROBE_FRAMES = 5;

/**
 * Whether High is too slow here, from whole frames drawn and waited for behind the loading screen. The first frame
 * that isn't slow answers no, so a fast device draws one or two; a slow answer needs every frame slow (the first
 * may compile, a phone's GPU clock climbs from idle).
 * @param {() => Promise<number|null>} drawFrame draws one frame, resolves to its ms (null: given up)
 */
export async function probeSlow(drawFrame, frames = PROBE_FRAMES, slowMs = SLOW_MS) {
    for (let i = 0; i < frames; i++) {
        const ms = await drawFrame();
        if (ms === null || !(ms > slowMs)) return false;
    }
    return true;
}
