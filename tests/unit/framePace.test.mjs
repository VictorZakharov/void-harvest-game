// The game's step a frame (js/framePace.js): a late frame never moves the world by a long step (a "dash"), and a
// steady frame rate of any speed is stepped as it comes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FramePace, LATE_SHARE } from '../../js/framePace.js';

const REFRESH = 1000 / 60;
const run = (pace, frames) => frames.map((f) => pace.next(f));

test('a stall in steady 60 fps moves the world at most two frames\' worth', () => {
    const pace = new FramePace();
    run(pace, Array(120).fill(REFRESH));
    const step = pace.next(90); // a 90 ms stall
    assert.ok(step <= REFRESH * LATE_SHARE + 0.01, `stepped ${step.toFixed(1)} ms`);
    assert.ok(Math.abs(pace.next(REFRESH) - REFRESH) < 0.01, 'the next frame is a usual one again');
});

test('steady rates are stepped as they come: 144, 60, 39 (mixed one- and two-refresh) and 20 fps', () => {
    for (const frames of [Array(300).fill(1000 / 144), Array(300).fill(REFRESH),
        Array.from({ length: 300 }, (_, i) => (i % 3 ? 2 * REFRESH : REFRESH)), Array(300).fill(50)]) {
        const pace = new FramePace();
        const steps = run(pace, frames);
        const real = frames.slice(30).reduce((a, b) => a + b, 0), game = steps.slice(30).reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(game - real) / real < 0.001, `game ${game.toFixed(0)} vs real ${real.toFixed(0)} ms`);
    }
});

test('a lasting drop (60 to 20 fps) is followed within a second of frames', () => {
    const pace = new FramePace();
    run(pace, Array(120).fill(REFRESH));
    const steps = run(pace, Array(40).fill(50));
    assert.ok(steps.slice(15).every((s) => Math.abs(s - 50) < 0.01), steps.map((s) => s.toFixed(0)).join(' '));
});

test('nothing odd: zero, negative and huge intervals', () => {
    const pace = new FramePace();
    assert.equal(pace.next(0), 0);
    assert.equal(pace.next(-5), 0);
    assert.equal(pace.next(5000), 100); // the first frame after a hidden tab: the game's own 100 ms cap
});

test('canary: stepping every frame by its own time moves a stall\'s whole 90 ms at once', () => {
    const raw = (f) => Math.min(f, 100);
    assert.ok(raw(90) > REFRESH * LATE_SHARE * 2);
});
