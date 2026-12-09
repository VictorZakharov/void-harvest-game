// The game's step a frame, held to the frames' own pace (after Last Stand's core/framePace.ts).
//
// A frame that comes late (the GPU stalled, the browser collected garbage, the device did its own work) used to be
// stepped by all the time it took, up to 100 ms: the world and the hero moved that much in one shown frame, a dash
// the player can't steer ("he will be jumping once every 1-2 sec, like a dash"). Here a frame steps by at most
// LATE_SHARE times the recent mean frame; the rest of a stall is let go, so the game slows for that moment instead
// of jumping. A steady rate of any speed is stepped as it comes: the mean follows it within some ten frames.
// Pure: tests/unit/framePace.test.mjs. Off line only (game.js): online, every game keeps real time.

/** A frame's step at most this many times the mean frame. */
export const LATE_SHARE = 2;
/** How far each frame moves the mean. */
const MEAN_SHARE = 0.1;
/** The mean never under a 240 Hz screen's frame nor over 100 ms (the game's own cap). */
const MEAN_MIN = 1000 / 240;
const MEAN_MAX = 100;

export class FramePace {
    constructor() {
        /** The recent mean frame (ms), 0 before the first. */
        this.mean = 0;
    }

    /** The step for a frame `interval` ms after the last. */
    next(interval) {
        if (!(interval > 0)) return 0;
        const capped = Math.min(interval, MEAN_MAX);
        if (this.mean <= 0) { this.mean = Math.max(MEAN_MIN, capped); return capped; }
        const step = Math.min(capped, this.mean * LATE_SHARE);
        this.mean = Math.min(MEAN_MAX, Math.max(MEAN_MIN, this.mean + (capped - this.mean) * MEAN_SHARE));
        return step;
    }

    /** Starts again (a pause, a new run: the time before it says nothing of the frames after). */
    reset() {
        this.mean = 0;
    }
}
