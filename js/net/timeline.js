// ==================== ONLINE CO-OP: PLAYOUT TIMELINE ====================
// Ported from Last Stand (src/net/timeline.ts, MIT, same author), in this
// game's units (world units and seconds; Last Stand's are metres).
//
// A teammate's reports played out on a timeline of their own. Every
// report carries its sender's clock, and what it says (where they are,
// which way they face) is shown a little behind the freshest report: far
// enough behind that the next report is nearly always in by the time it
// is needed, however irregularly the link brings them. Shown on arrival
// instead, a copy jumps forward and stalls with each burst of reports.
//
//  - Timeline: one sender's clock, played a little behind its freshest
//    report (how far: the reports' spacing plus the lateness most of
//    them come within, grown quickly, shrunk slowly), running up to 5%
//    fast or slow to stay on its place.
//  - Track: one thing's reports, read at any moment between them (a
//    cubic through positions and velocities), carried on a moment past
//    the last, then held.
//  - Smoother: never moves a copy by a late report in one frame; eases
//    it onto where the next report pulls its track instead.
//
// One change from Last Stand: there a partner's foes are pictures, so a
// copy can be shown well behind. Here every game runs the enemies' AI,
// and enemies chase where the players are: a teammate shown 100-150 ms
// behind pulled the enemies around them 20-30 units apart between
// screens. So the game reads each track at the freshest report's time
// (Timeline.advance() + behind): the track carries the copy on along its
// reported velocity until the next report, and the Smoother eases any
// difference. Velocity must then be right (a per-tick speed, not the last
// frame's movement), or the copy saws back and forth at the report rate.

/** how long the link's lateness is judged over, ms */
const WINDOW = 8000;
/** the share of reports the play-out waits for */
const WAIT_FOR = 0.98;
/** the least and most it plays behind the freshest report, beyond the reports' own spacing, ms */
const MARGIN_LEAST = 15;
const MARGIN_MOST = 250;
/** how quickly that may grow (quickly) and shrink (slowly), ms a second */
const GROW = 40;
const SHRINK = 10;
/** how quickly the quickest report's delay is forgotten, ms a second */
const FORGET = 2;
/** off its place by this, its clock runs up to CATCH_MOST fast or slow to get back, ms; within STEADY, at its own rate */
const CATCH_UP = 4000;
const STEADY = 30;
const CATCH_MOST = 0.05;
/** how far past the newest report it may play, ms */
const PAST_NEWEST = 150;
/** further off its place than this, it jumps there (a long stall, a hidden tab coming back), ms */
const JUMP = 600;

/** One sender's clock: the sender's time to show, a little behind its freshest report. */
export class Timeline {
    /** @param {number} spacing how far apart the sender's reports come, ms */
    constructor(spacing) {
        this.spacing = spacing;
        this.heardAt = [];
        this.gaps = [];
        this.freshest = -Infinity;
        this.newest = -Infinity;
        this.playing = NaN;
        this.last = NaN;
        /** how far behind the freshest report it plays, ms */
        this.behind = NaN;
        /** whether a stall held it at the newest report last frame */
        this.held = false;
    }

    /** A report stamped `sent` (the sender's clock, ms) arrived `now`. */
    heard(sent, now) {
        const gap = sent - now;
        this.heardAt.push(now);
        this.gaps.push(gap);
        this.freshest = Math.max(this.freshest, gap);
        this.newest = Math.max(this.newest, sent);
        while (this.heardAt.length > 1 && now - this.heardAt[0] > WINDOW) {
            this.heardAt.shift();
            this.gaps.shift();
        }
    }

    get started() {
        return this.gaps.length > 0;
    }

    /** The sender's time to show `now`, ms (NaN before any report). */
    advance(now) {
        if (!this.gaps.length) return NaN;
        const step = Number.isNaN(this.last) ? 0 : now - this.last;
        this.last = now;
        this.freshest -= FORGET * step / 1000;
        this.behind = this._behindNow(step);
        const place = now + this.freshest - this.behind;
        if (Number.isNaN(this.playing) || Math.abs(place - this.playing) > JUMP) {
            this.playing = place;
        } else {
            const off = place - this.playing;
            const rate = Math.abs(off) < STEADY ? 1 : 1 + Math.max(-CATCH_MOST, Math.min(CATCH_MOST, off / CATCH_UP));
            this.playing += step * rate;
        }
        this.held = this.playing > this.newest + PAST_NEWEST;
        if (this.held) this.playing = this.newest + PAST_NEWEST;
        return this.playing;
    }

    _behindNow(step) {
        const lateness = this.gaps.map(gap => this.freshest - gap).sort((a, b) => a - b);
        const late = lateness[Math.min(lateness.length - 1, Math.floor(lateness.length * WAIT_FOR))];
        const wanted = this.spacing + Math.min(MARGIN_MOST, Math.max(MARGIN_LEAST, late));
        if (Number.isNaN(this.behind)) return wanted;
        const change = wanted - this.behind;
        return this.behind + Math.max(-SHRINK * step / 1000, Math.min(GROW * step / 1000, change));
    }
}

/** how many reports a track keeps */
const KEPT = 24;
/** past its last report, how long a track carries on along its way before holding still, ms */
const CARRY_ON = 150;
/** two reports further apart than this were a jump (a revive, a teleport): nothing drawn between, units */
const LEAP = 300;

const turnBetween = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

function copyPose(from, out) {
    out.x = from.x;
    out.y = from.y;
    out.vx = from.vx;
    out.vy = from.vy;
    out.f = from.f;
    return true;
}

/**
 * One thing's reports ({x, y, vx, vy, f}: position, velocity in units a
 * second, facing), read at any moment of the sender's clock.
 */
export class Track {
    constructor() {
        this.samples = [];
        /** the report the last read was carried on from (NaN: the read was between reports) */
        this.carriedFrom = NaN;
    }

    /** A report at `t` (the sender's clock, ms). */
    add(t, pose) {
        const last = this.samples[this.samples.length - 1];
        if (last && t <= last.t) return;
        this.samples.push({ t, x: pose.x, y: pose.y, vx: pose.vx, vy: pose.vy, f: pose.f });
        if (this.samples.length > KEPT) this.samples.shift();
    }

    get empty() {
        return this.samples.length === 0;
    }

    clear() {
        this.samples.length = 0;
        this.carriedFrom = NaN;
    }

    /** Where it was at `t`, into `out`. Returns false with no reports. */
    at(t, out) {
        const list = this.samples;
        this.carriedFrom = NaN;
        if (!list.length) return false;
        let next = 0;
        while (next < list.length && list[next].t <= t) next++;
        if (next === 0) return copyPose(list[0], out);
        if (next === list.length) {
            const last = list[list.length - 1];
            this.carriedFrom = last.t;
            const time = Math.min(CARRY_ON, t - last.t) / 1000;
            copyPose(last, out);
            out.x += last.vx * time;
            out.y += last.vy * time;
            if (t - last.t > CARRY_ON) out.vx = out.vy = 0;
            return true;
        }
        const a = list[next - 1];
        const b = list[next];
        if (Math.hypot(b.x - a.x, b.y - a.y) > LEAP) return copyPose(a, out);
        // Cubic Hermite through both reports' positions and velocities
        const span = (b.t - a.t) / 1000;
        const s = (t - a.t) / (b.t - a.t);
        const s2 = s * s;
        const s3 = s2 * s;
        const h00 = 2 * s3 - 3 * s2 + 1;
        const h10 = s3 - 2 * s2 + s;
        const h01 = -2 * s3 + 3 * s2;
        const h11 = s3 - s2;
        out.x = h00 * a.x + h10 * span * a.vx + h01 * b.x + h11 * span * b.vx;
        out.y = h00 * a.y + h10 * span * a.vy + h01 * b.y + h11 * span * b.vy;
        const d00 = (6 * s2 - 6 * s) / span;
        const d10 = 3 * s2 - 4 * s + 1;
        const d01 = (-6 * s2 + 6 * s) / span;
        const d11 = 3 * s2 - 2 * s;
        out.vx = d00 * a.x + d10 * a.vx + d01 * b.x + d11 * b.vx;
        out.vy = d00 * a.y + d10 * a.vy + d01 * b.y + d11 * b.vy;
        out.f = a.f + turnBetween(a.f, b.f) * s;
        return true;
    }
}

/** a late report moving a copy further than this jumped it: taken at once, units */
const NUDGE_MOST = 150;
/** how quickly a copy eases onto where a late report has it, s (time constant) */
const EASE = 0.1;

/** A copy's shown place: on its track, but eased (not jumped) onto where a late report pulls it. */
export class Smoother {
    constructor() {
        this.offX = 0;
        this.offY = 0;
        this.last = null;
        this.carriedFrom = NaN;
    }

    reset() {
        this.offX = this.offY = 0;
        this.last = null;
        this.carriedFrom = NaN;
    }

    /** `pose` (read off `track` this frame) as shown, `dt` s after the last, into `out`. */
    follow(pose, track, dt, out) {
        const last = this.last;
        const pulled = !Number.isNaN(this.carriedFrom) && track.carriedFrom !== this.carriedFrom;
        if (last && pulled) {
            const dx = last.x + last.vx * dt - pose.x;
            const dy = last.y + last.vy * dt - pose.y;
            if (Math.hypot(dx, dy) >= NUDGE_MOST) this.offX = this.offY = 0;
            else {
                this.offX += dx;
                this.offY += dy;
            }
        }
        this.carriedFrom = track.carriedFrom;
        this.last = { x: pose.x, y: pose.y, vx: pose.vx, vy: pose.vy };
        const keep = Math.exp(-dt / EASE);
        this.offX *= keep;
        this.offY *= keep;
        copyPose(pose, out);
        out.x += this.offX;
        out.y += this.offY;
        return out;
    }
}

const TICKS_PER_SEC = 144; // player velocity is reported in units a tick

/**
 * A teammate's copy, played out: its track of reports and its smoother.
 * `feed` each report (sender clock, position, per-tick velocity, facing);
 * `place` the copy each frame at the timeline's time.
 */
export class Playout {
    constructor() {
        this.track = new Track();
        this.smoother = new Smoother();
        this.pose = { x: 0, y: 0, vx: 0, vy: 0, f: 0 };
        this.out = { x: 0, y: 0, vx: 0, vy: 0, f: 0 };
        this.lastAt = NaN;
    }

    feed(t, x, y, vx, vy, f) {
        this.track.add(t, { x, y, vx: vx * TICKS_PER_SEC, vy: vy * TICKS_PER_SEC, f });
    }

    /** Places `p` (x, y, angle) at sender time `t`; `now` is this game's clock. Returns false with no reports. */
    place(p, t, now) {
        if (Number.isNaN(t) || !this.track.at(t, this.pose)) return false;
        const dt = Number.isNaN(this.lastAt) ? 0 : Math.max(0, now - this.lastAt) / 1000;
        this.lastAt = now;
        this.smoother.follow(this.pose, this.track, dt, this.out);
        p.x = this.out.x;
        p.y = this.out.y;
        p.angle = this.out.f;
        return true;
    }

    /** It jumped (revived, came back): forget the old reports. */
    reset() {
        this.track.clear();
        this.smoother.reset();
        this.lastAt = NaN;
    }
}
