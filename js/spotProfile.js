// The pause menu's "Profile this spot" (js/ui/SpotProfiler.js), its measuring part: which parts of the frame are
// taken out in turn, how long each step lasts, and the report. After Last Stand's device profiler: a phone's GPU
// that has no timer (a Mali reads "GPU n/a") still shows what each part costs, by how much sooner its frames come
// without it. Nothing here touches the game; the controller applies each step.
//
// Each step's frames are timed by the interval between them, the median of at least MIN_FRAMES after SETTLE_MS.
// The whole frame (base) is timed between every few parts and each part is judged against the bases either side
// of it, so a GPU warming up or a phone throttling while it runs moves the bases, not the parts.

/** The parts, in the order they are taken out. `adds` parts are put in instead (their cost is what they add). */
export const PARTS = [
    { id: 'shadows', label: 'Shadow maps (drawing them)' },
    { id: 'ground', label: 'Ground' },
    { id: 'props', label: 'Props and grass' },
    { id: 'enemies', label: 'Enemies and their bars' },
    { id: 'heroes', label: 'Heroes' },
    { id: 'effects', label: 'Shots, pickups and effects' },
    { id: 'weather', label: 'Weather' },
    { id: 'rest', label: 'Everything else in the scene' },
    { id: 'half', label: 'Half the pixels (fill)', note: 'the scene at half its pixel ratio' },
    { id: 'hud', label: 'The HUD over the game' },
    { id: 'nothing', label: 'Nothing drawn (the page alone)', floor: true },
    { id: 'menu', label: 'The pause menu shown', adds: true },
];

/** The scene parts: their savings should add up to what the scene costs over the page alone. */
export const SCENE_PARTS = ['shadows', 'ground', 'props', 'enemies', 'heroes', 'effects', 'weather', 'rest'];

export const SETTLE_MS = 500;
export const MEASURE_MS = 1500;
export const MIN_FRAMES = 12;
/** A step gives up waiting for frames after this long (a frame stuck for seconds). */
export const MAX_STEP_MS = 6000;
/** The whole frame is timed again after this many parts. */
export const BASE_EVERY = 3;

/** The steps: base, then the parts, with a base after every `every` of them and at the end. */
export function schedule(parts = PARTS, every = BASE_EVERY) {
    const steps = ['base'];
    parts.forEach((p, i) => {
        steps.push(p.id);
        if ((i + 1) % every === 0 || i === parts.length - 1) steps.push('base');
    });
    return steps;
}

export function median(list) {
    if (!list.length) return NaN;
    const s = [...list].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * One step's frames: settles, then measures. `frame(interval, work)` per frame, `done` once it has enough.
 */
export class StepTimer {
    constructor(now) {
        this.start = now;
        this.intervals = [];
        this.work = [];
        this.settled = 0;
    }

    /** @returns {boolean} whether the step has enough frames */
    frame(now, interval, work) {
        const age = now - this.start;
        if (age < SETTLE_MS || this.settled < 4) { this.settled++; return false; }
        this.intervals.push(interval);
        this.work.push(work);
        const measured = this.intervals.length;
        return (measured >= MIN_FRAMES && age >= SETTLE_MS + MEASURE_MS) || age >= MAX_STEP_MS;
    }

    result() {
        return { ms: median(this.intervals), work: median(this.work), frames: this.intervals.length };
    }
}

/**
 * The profile from its steps, `[{id, ms, work, frames}]` in schedule order: each part against the mean of the
 * bases either side of it.
 */
export function summarize(steps, parts = PARTS) {
    const bases = steps.filter(s => s.id === 'base');
    const rows = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (s.id === 'base') continue;
        const before = [...steps.slice(0, i)].reverse().find(t => t.id === 'base');
        const after = steps.slice(i + 1).find(t => t.id === 'base');
        const near = [before, after].filter(Boolean).map(t => t.ms);
        const base = near.reduce((a, b) => a + b, 0) / (near.length || 1);
        const part = parts.find(p => p.id === s.id) || { id: s.id, label: s.id };
        rows.push({ ...part, ms: s.ms, frames: s.frames, base, saves: base - s.ms, compiled: s.compiled || 0 });
    }
    const base = median(bases.map(b => b.ms));
    const floor = rows.find(r => r.floor);
    const scene = rows.filter(r => SCENE_PARTS.includes(r.id));
    const sceneCost = floor ? base - floor.ms : NaN;
    return {
        base,
        work: median(bases.map(b => b.work)),
        first: bases.length ? bases[0].ms : NaN,
        last: bases.length ? bases[bases.length - 1].ms : NaN,
        rows,
        floor: floor ? floor.ms : NaN,
        sceneCost,
        sceneSum: scene.reduce((a, r) => a + Math.max(0, r.saves), 0),
    };
}

// (never "-0.0": a part that saved nothing reads 0.0)
const ms = (v) => Number.isFinite(v) ? `${(Math.abs(v) < 0.05 ? 0 : v).toFixed(1)} ms` : 'n/a';
const fps = (v) => Number.isFinite(v) && v > 0 ? `${Math.round(1000 / v)} fps` : 'n/a';

/** The copied report. `meta`: lines describing the device and the spot. */
export function reportText(summary, meta = []) {
    const s = summary;
    const out = [`Void Harvest spot profile (${new Date().toISOString()})`];
    const top = s.rows.filter(r => !r.adds && !r.floor && r.saves >= 0.05).sort((a, b) => b.saves - a.saves).slice(0, 3);
    out.push(top.length ? `Costs most here: ${top.map(r => `${r.label} ${ms(r.saves)}`).join(', ')}`
        : 'Costs most here: no part saves time when taken out');
    out.push(...meta);
    out.push(`Frame here ${ms(s.base)} (${fps(s.base)}), the game's own work in it ${ms(s.work)}`
        + ` | the whole frame first ${ms(s.first)}, last ${ms(s.last)}`);
    if (Number.isFinite(s.first) && Number.isFinite(s.last) && Math.abs(s.last - s.first) > Math.max(2, 0.15 * s.base)) {
        out.push('  The whole frame changed while profiling (the device warming or cooling): read savings loosely');
    }
    const sorted = s.rows.filter(r => !r.adds && !r.floor).sort((a, b) => b.saves - a.saves);
    out.push('Taken out one at a time (the frame without it; what it saves):');
    // one column layout for every row: the part, the frame without it, a verb, its value, a note
    const row = (r, verb, value, note = '') => `  ${r.label.padEnd(32)} ${ms(r.ms).padStart(9)}  ${verb.padEnd(5)} ${value.padStart(9)}${note}`;
    for (const r of sorted) {
        const saved = Math.abs(r.saves) < 0.05 ? 0 : Math.max(0, r.saves); // the share of what the row shows
        const share = s.base > 0 ? Math.round(100 * saved / s.base) : 0;
        out.push(row(r, 'saves', ms(r.saves), ` ${`(${share}%)`.padStart(6)}`));
    }
    const floorReads = Number.isFinite(s.sceneCost) && s.sceneCost >= 0;
    for (const r of s.rows.filter(r => r.floor)) {
        out.push(row(r, 'scene', ms(floorReads ? s.sceneCost : NaN)));
        out.push(floorReads ? '    (scene: what drawing it costs over the page alone)'
            : '    (scene n/a: no vsync here, so with nothing drawn the page ticks at its idle pace)');
    }
    for (const r of s.rows.filter(r => r.adds)) {
        out.push(row(r, 'adds', ms(-r.saves)));
    }
    if (floorReads) {
        out.push(`The scene parts' savings add to ${ms(s.sceneSum)} of the ${ms(s.sceneCost)} the scene costs`
            + ' (parts that overlap count twice; a share missing is in no part)');
    }
    if (Number.isFinite(s.work) && s.base > 0 && s.work >= 0.8 * s.base) {
        out.push(`The game's own work fills most of the frame: the CPU holds it here, more than the GPU`);
    }
    if (floorReads && s.sceneCost < 2) {
        out.push('This spot already runs at the page\'s own pace: the GPU is not what holds it here');
    }
    const compiled = s.rows.filter(r => r.compiled > 0);
    if (compiled.length) {
        out.push(`Shaders compiled while profiling (their stall is in those steps): ${compiled.map(r => `${r.label} ${r.compiled}`).join(', ')}`);
    }
    out.push(...s.rows.filter(r => r.frames < MIN_FRAMES).map(r => `  (${r.label}: only ${r.frames} frames)`));
    return out.join('\n');
}
