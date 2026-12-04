// The playout timeline (js/net/timeline.js, ported from Last Stand): a
// teammate walking at a steady speed, reported over a jittery link, must
// be shown at a steady speed, a little behind, never jumping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timeline, Track, Smoother, Playout } from '../../js/net/timeline.js';
import { seededRandom } from '../../js/net/LocalRooms.js';

const FRAME = 1000 / 60;
const SPEED = 300; // units a second (a brisk walk)

/**
 * A sender walking along x at SPEED, reporting every `spacing` ms; each
 * report arrives after `ping`/2 plus up to `jitter`, in order. Returns
 * the shown x every frame for `seconds`, and the true x at the same time.
 */
function walk({ spacing = 66, ping = 200, jitter = 60, seconds = 6, seed = 1, show = 'playout' }) {
    const rand = seededRandom(seed);
    const clockOffset = 12345; // the sender's clock is not ours
    const inbox = [];
    let lastDue = 0;
    for (let sent = 0; sent < seconds * 1000; sent += spacing) {
        const due = Math.max(lastDue, sent + ping / 2 + rand() * jitter);
        lastDue = due;
        inbox.push({ due, t: sent + clockOffset, x: SPEED * sent / 1000 });
    }
    const timeline = new Timeline(spacing);
    const playout = new Playout();
    const p = { x: 0, y: 0, angle: 0 };
    const shown = [];
    for (let now = 0; now < seconds * 1000; now += FRAME) {
        while (inbox.length && inbox[0].due <= now) {
            const m = inbox.shift();
            if (show === 'arrival') p.x = m.x;
            timeline.heard(m.t, now);
            playout.feed(m.t, m.x, 0, SPEED / 144, 0, 0); // velocity in units a tick, as reported
        }
        if (show === 'playout') playout.place(p, timeline.advance(now), now);
        // As the game does it: at the freshest report's time, carried on along its velocity
        if (show === 'fresh') playout.place(p, timeline.advance(now) + timeline.behind, now);
        shown.push({ now, x: p.x, behind: timeline.behind });
    }
    return shown;
}

/** Per-frame steps after the first second (the playout has settled). */
function steps(shown) {
    const out = [];
    for (let i = 61; i < shown.length; i++) out.push(shown[i].x - shown[i - 1].x);
    return out;
}

test('a steady walk over a jittery link is shown at a steady speed', () => {
    const per = SPEED * FRAME / 1000; // 5 units a frame
    const s = steps(walk({}));
    const worst = Math.max(...s.map(d => Math.abs(d - per)));
    assert.ok(worst < per * 0.15, `every frame moves ${per.toFixed(1)} ± 15% (worst off by ${worst.toFixed(2)})`);
});

test("read at the freshest report (as the game does, for the enemies' sake) it is just as steady", () => {
    const per = SPEED * FRAME / 1000;
    const shown = walk({ show: 'fresh' });
    const s = steps(shown);
    const worst = Math.max(...s.map(d => Math.abs(d - per)));
    assert.ok(worst < per * 0.15, `every frame moves ${per.toFixed(1)} ± 15% (worst off by ${worst.toFixed(2)})`);
    // and it is closer to the truth than playing behind
    const truth = (now) => SPEED * (now - 100) / 1000; // the sender's place, a half ping ago
    const err = (list) => Math.abs(list[list.length - 1].x - truth(list[list.length - 1].now));
    assert.ok(err(shown) < err(walk({})), 'nearer where the sender is');
});

test('canary: shown as reports arrive, the same walk jumps and stalls', () => {
    const per = SPEED * FRAME / 1000;
    const s = steps(walk({ show: 'arrival' }));
    assert.ok(Math.max(...s) > per * 3, 'whole reports at once');
    assert.ok(s.filter(d => d === 0).length > s.length / 2, 'and most frames standing still');
});

test('it plays a little behind: the spacing plus the lateness most reports come within', () => {
    const shown = walk({ ping: 200, jitter: 60 });
    const behind = shown[shown.length - 1].behind;
    assert.ok(behind >= 66 + 15 && behind <= 66 + 70, `${Math.round(behind)} ms behind the freshest report`);
    // and a cleaner link plays closer
    const clean = walk({ ping: 200, jitter: 0 });
    assert.ok(clean[clean.length - 1].behind < behind, 'less jitter, less delay');
});

test('a stall carries on a moment, then holds; the next report is eased onto, not jumped to', () => {
    const timeline = new Timeline(66);
    const playout = new Playout();
    const p = { x: 0, y: 0, angle: 0 };
    let now = 0;
    const feed = (t, x) => { timeline.heard(t, now); playout.feed(t, x, 0, SPEED / 144, 0, 0); };
    for (let t = 0; t <= 1000; t += 66) { now = t + 100; feed(t, SPEED * t / 1000); }
    const xs = [];
    // 600 ms with no reports
    for (let i = 0; i < 36; i++) { now += FRAME; playout.place(p, timeline.advance(now), now); xs.push(p.x); }
    const lastReported = SPEED * 990 / 1000;
    assert.ok(xs[xs.length - 1] <= lastReported + SPEED * 0.15 + 1, 'carried on at most 150 ms past the last report');
    assert.equal(xs[xs.length - 1], xs[xs.length - 2], 'then held still');
    // The walk was going on all along: the next report is far ahead
    feed(1600, SPEED * 1.6);
    let worst = 0, last = p.x;
    for (let i = 0; i < 30; i++) { now += FRAME; playout.place(p, timeline.advance(now), now); worst = Math.max(worst, Math.abs(p.x - last)); last = p.x; }
    assert.ok(worst < 60, `no jump onto it (${worst.toFixed(1)} in a frame)`);
});

test('a track reads between two reports along a cubic through their velocities', () => {
    const track = new Track();
    track.add(0, { x: 0, y: 0, vx: 100, vy: 0, f: 0 });
    track.add(1000, { x: 100, y: 0, vx: 100, vy: 0, f: Math.PI / 2 });
    const out = {};
    track.at(500, out);
    assert.ok(Math.abs(out.x - 50) < 1e-9, 'straight line at a steady speed');
    assert.ok(Math.abs(out.vx - 100) < 1e-9);
    assert.ok(Math.abs(out.f - Math.PI / 4) < 1e-9, 'facing turns between them');
    // Two reports far apart were a jump: nothing drawn between
    track.add(1100, { x: 5000, y: 0, vx: 0, vy: 0, f: 0 });
    track.at(1050, out);
    assert.equal(out.x, 100);
});

test('a smoother never moves a copy a long way in one frame for a late report', () => {
    const track = new Track();
    const sm = new Smoother();
    const out = {};
    const pose = {};
    track.add(0, { x: 0, y: 0, vx: 0, vy: 0, f: 0 });
    track.at(200, pose); // past the end: carried on
    sm.follow(pose, track, FRAME / 1000, out);
    track.add(300, { x: 40, y: 0, vx: 0, vy: 0, f: 0 }); // it had moved after all
    track.at(320, pose);
    sm.follow(pose, track, FRAME / 1000, out);
    assert.ok(out.x < 10, `eased from where it was shown (${out.x.toFixed(1)})`);
    for (let i = 0; i < 60; i++) { track.at(320, pose); sm.follow(pose, track, FRAME / 1000, out); }
    assert.ok(Math.abs(out.x - 40) < 0.5, 'and onto the report within a second');
});
