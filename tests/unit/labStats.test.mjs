// tools/lab/node/stats.mjs: how the lab sums a phase's frames and its rounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { quantile, summarize, mergeRounds, versus } from '../../tools/lab/node/stats.mjs';

test('quantile interpolates and leaves NaNs out', () => {
    assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
    assert.equal(quantile([4, NaN, 1, 3, 2], 0), 1);
    assert.equal(quantile([4, NaN, 1, 3, 2], 1), 4);
    assert.ok(Number.isNaN(quantile([NaN], 0.5)));
});

test('summarize: frames a second at the mean, so a miss counts; compiles counted from first to last frame', () => {
    const frames = [];
    for (let i = 0; i < 99; i++) frames.push({ frame: 2, update: 0.5, render: 1, gpu: 1, draws: 60, tris: 1000, programs: 10 });
    frames.push({ frame: 50, update: 0.5, render: 1, gpu: NaN, draws: 60, tris: 1000, programs: 12 });
    const s = summarize(frames);
    assert.equal(s.p50, 2);
    assert.equal(s.worst, 50);
    assert.equal(s.over10, 1);
    assert.ok(Math.abs(s.fps - 1000 / ((99 * 2 + 50) / 100)) < 1e-9); // 403 fps, not the median's 500
    assert.equal(s.gpu, 1); // the frame without a GPU reading is left out
    assert.equal(s.compiled, 2);
});

test('mergeRounds: each number the median of the rounds, compiles and misses their most', () => {
    const a = { p50: 2, compiled: 0, over10: 3 };
    const b = { p50: 9, compiled: 1, over10: 0 };
    const c = { p50: 3, compiled: 0, over10: 1 };
    const m = mergeRounds([a, b, c]);
    assert.equal(m.p50, 3);
    assert.equal(m.compiled, 1);
    assert.equal(m.over10, 3);
});

test('versus reads this side against the other', () => {
    const line = versus({ p50: 3, p95: 6, gpu: 1, draws: 70, tris: 2000 }, { p50: 2, p95: 4, gpu: 1, draws: 50, tris: 1000 });
    assert.match(line, /frame p50 ×1\.50 p95 ×1\.50/);
    assert.match(line, /draws 70 vs 50/);
});
