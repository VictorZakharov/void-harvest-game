// Sums a phase's frames as the lab reports them. Pure: unit-tested (tests/unit/labStats.test.mjs).

/** The q-quantile (0..1) of the numbers, NaNs left out; NaN if none. */
export function quantile(values, q) {
    const v = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!v.length) return NaN;
    const at = (v.length - 1) * q;
    const lo = Math.floor(at), hi = Math.ceil(at);
    return v[lo] + (v[hi] - v[lo]) * (at - lo);
}

/**
 * One phase's frames summed: the frame whole (p50, p95, p99, worst), frames a second at the mean
 * (misses count, unlike the median's), the page's update and render, the GPU's own time, the draws and
 * triangles, and shader programs compiled while it was timed.
 */
export function summarize(frames) {
    const f = frames.map(r => r.frame);
    const mean = f.reduce((a, b) => a + b, 0) / (f.length || 1);
    return {
        frames: frames.length,
        fps: f.length ? 1000 / mean : NaN,
        p50: quantile(f, 0.5),
        p95: quantile(f, 0.95),
        p99: quantile(f, 0.99),
        worst: f.length ? Math.max(...f) : NaN,
        over10: f.filter(x => x > 10).length,
        update: quantile(frames.map(r => r.update), 0.5),
        render: quantile(frames.map(r => r.render), 0.5),
        gpu: quantile(frames.map(r => r.gpu), 0.5),
        gpu95: quantile(frames.map(r => r.gpu), 0.95),
        draws: quantile(frames.map(r => r.draws), 0.5),
        tris: quantile(frames.map(r => r.tris), 0.5),
        compiled: frames.length ? frames[frames.length - 1].programs - frames[0].programs : 0
    };
}

/** Several rounds' summaries of one phase as one: each number's median over the rounds. */
export function mergeRounds(list) {
    if (list.length === 1) return list[0];
    const out = {};
    for (const k of Object.keys(list[0])) out[k] = quantile(list.map(s => s[k]), 0.5);
    out.compiled = Math.max(...list.map(s => s.compiled));
    out.over10 = Math.max(...list.map(s => s.over10));
    return out;
}

const n = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');
const k = (x) => (Number.isFinite(x) ? (x >= 1000 ? `${(x / 1000).toFixed(1)}k` : `${Math.round(x)}`) : 'n/a');

/** A summary as one line. */
export function line(s) {
    return `${n(s.fps, 0)} fps  frame p50 ${n(s.p50)} p95 ${n(s.p95)} p99 ${n(s.p99)} worst ${n(s.worst, 1)} ms (${s.over10} over 10)` +
        `  update ${n(s.update)} render ${n(s.render)}  gpu ${n(s.gpu)} (p95 ${n(s.gpu95)})  draws ${k(s.draws)} tris ${k(s.tris)}` +
        (s.compiled ? `  compiled ${s.compiled} late` : '');
}

/** How `a` compares to `b`, as a ratio for the numbers that matter. */
export function versus(a, b) {
    const r = (x, y) => (Number.isFinite(x) && Number.isFinite(y) && y > 0 ? `×${(x / y).toFixed(2)}` : 'n/a');
    return `frame p50 ${r(a.p50, b.p50)} p95 ${r(a.p95, b.p95)}  gpu ${r(a.gpu, b.gpu)}  draws ${k(a.draws)} vs ${k(b.draws)}  tris ${k(a.tris)} vs ${k(b.tris)}`;
}
