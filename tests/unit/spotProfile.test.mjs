// Profile this spot's measuring part (js/spotProfile.js): the steps, each step's frames, and the report that
// names what costs the frame, judged against the whole frame timed either side of each part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARTS, schedule, StepTimer, summarize, reportText, median, trimmedMean, SETTLE_MS, MEASURE_MS, MIN_FRAMES, MAX_STEP_MS } from '../../js/spotProfile.js';

/** A device whose frame is `base` ms, less each part's cost when it is out (`menu` adds). */
function profileOf(base, costs, drift = 0) {
    const steps = schedule();
    return steps.map((id, i) => {
        const now = base + drift * (i / (steps.length - 1));
        const ms = id === 'base' ? now : id === 'menu' ? now + (costs.menu || 0) : now - (costs[id] || 0);
        return { id, ms, work: 6, frames: MIN_FRAMES };
    });
}

test('the steps: the whole frame first, between every few parts and last; every part once', () => {
    const steps = schedule();
    assert.equal(steps[0], 'base');
    assert.equal(steps.at(-1), 'base');
    for (const p of PARTS) assert.equal(steps.filter(s => s === p.id).length, 1, p.id);
    // never more than three parts without the whole frame timed again
    let run = 0;
    for (const s of steps) { run = s === 'base' ? 0 : run + 1; assert.ok(run <= 3); }
});

test('a step settles, then measures at least its frames and its time, and gives up on frames stuck for seconds', () => {
    const t = new StepTimer(0);
    let now = 0, done = false, n = 0;
    while (!done) { now += 120; n++; done = t.frame(now, 120, 6); } // 8 fps, as the tablet
    const r = t.result();
    assert.equal(r.ms, 120);
    assert.ok(r.frames >= MIN_FRAMES);
    assert.ok(now >= SETTLE_MS + MEASURE_MS);
    const stuck = new StepTimer(0);
    let at = 0, out = false;
    while (!out && at < 60000) { at += 1500; out = stuck.frame(at, 1500, 1); }
    assert.ok(out && at <= MAX_STEP_MS + 1500, 'a step stuck on slow frames ends');
});

test('the report names the costliest part first, with what it saves, and the page-alone floor', () => {
    // the tablet's half-Low run: 122 ms frames, mostly shadows and fill
    const s = summarize(profileOf(122, { shadows: 50, half: 70, ground: 10, enemies: 4, nothing: 110, menu: 8 }));
    assert.equal(s.base, 122);
    const text = reportText(s, ['GPU test']);
    const lines = text.split('\n');
    const taken = lines.findIndex(l => l.startsWith('Taken out'));
    assert.match(lines[taken + 1], /Half the pixels/);
    assert.match(lines[taken + 2], /Shadow maps.*saves\s+50\.0 ms\s+\(41%\)/);
    assert.match(text, /Nothing drawn.*12\.0 ms\s+scene\s+110\.0 ms/);
    assert.match(text, /The pause menu shown.*adds\s+8\.0 ms/);
    assert.match(lines[1], /^Costs most here: Half the pixels \(fill\) 70\.0 ms, Shadow maps \(drawing them\) 50\.0 ms, Ground 10\.0 ms$/);
    assert.doesNotMatch(text, /-0\.0/);
    // every row's value in the same column
    const cols = lines.filter(l => /^  \S/.test(l) && / ms /.test(l)).map(l => l.search(/ ms  (saves|scene|adds) /));
    assert.equal(new Set(cols).size, 1, `columns ${cols}`);
    assert.match(text, /add to 64\.0 ms of the 110\.0 ms/);
    assert.doesNotMatch(text, /warming or cooling/);
});

test('a device slowing down while it profiles moves the bases, not the parts', () => {
    // the frame grows 30 ms over the profile (throttling); shadows still save 20
    const s = summarize(profileOf(60, { shadows: 20, nothing: 50 }, 30));
    const shadows = s.rows.find(r => r.id === 'shadows');
    assert.ok(Math.abs(shadows.saves - 20) < 3, `shadows saved ${shadows.saves}`);
    assert.match(reportText(s), /warming or cooling/);
});

test('a spot at the page\'s own pace says the GPU is not what holds it', () => {
    const s = summarize(profileOf(16.7, { nothing: 0.5 }));
    assert.match(reportText(s), /not what holds it/);
});

test('canary: judged against the first frame alone, a throttling device blames the wrong part', () => {
    const steps = profileOf(60, { shadows: 20, nothing: 50 }, 30);
    const first = steps[0].ms;
    const late = steps.find(s => s.id === 'menu');
    // the naive reading: every later part looks costlier than it is (negative savings), which the bases fix
    assert.ok(first - late.ms < -20, 'the naive judge sees the menu add over 20 ms where it adds none');
    const fixed = summarize(steps).rows.find(r => r.id === 'menu');
    assert.ok(Math.abs(fixed.saves) < 3);
});

test('an uncapped browser (page alone slower than drawing) says so, never a negative scene cost', () => {
    const s = summarize(profileOf(2.5, { nothing: -14.3, enemies: 1.7 }));
    const text = reportText(s);
    assert.match(text, /no vsync/);
    assert.doesNotMatch(text, / -\d/);
    assert.doesNotMatch(text, /not what holds it/);
});

test('a frame filled by the game own work names the CPU', () => {
    const s = summarize(profileOf(10, { nothing: 2 }).map(x => ({ ...x, work: 9 })));
    assert.match(reportText(s), /CPU holds it/);
    assert.doesNotMatch(reportText(summarize(profileOf(10, { nothing: 2 }))), /CPU holds it/);
});

test('median', () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 2.5);
    assert.ok(Number.isNaN(median([])));
});

// The Mali tablet's report (2026-12-09, Tundra, Low, 90 Hz): with nothing changed, the whole frame read 11.1, then
// 33.3, then 11.1 ms as the device switched between 90, 30 and 45 fps by itself, and the old report named
// "Everything else", "Half the pixels" and "Shadow maps" as each costing the whole frame.
const R = 1000 / 90;
const TABLET = { base: [1, 3, 3, 1, 1], shadows: 1, ground: 2, props: 1, enemies: 3, heroes: 3, effects: 3,
    weather: 3, rest: 1, half: 1, hud: 1, nothing: 1, menu: 1 };
function tabletSteps() {
    let b = 0;
    return schedule().map(id => {
        const n = id === 'base' ? TABLET.base[b++] : TABLET[id];
        const intervals = Array(40).fill(n * R);
        return { id, ms: trimmedMean(intervals), work: 4.9, frames: 40, intervals };
    });
}

test('the tablet that switched pace by itself: no part is blamed, the bases and paces say what happened', () => {
    const s = summarize(tabletSteps());
    assert.ok(Math.abs(s.refresh - R) < 0.01, `refresh ${s.refresh}`);
    assert.ok(s.unsteady);
    const text = reportText(s);
    assert.match(text.split('\n')[1], /^Costs most here: can't tell, the whole frame changed pace by itself/);
    assert.match(text, /The whole frame, each time it was timed: 11\.1, 33\.3, 33\.3, 11\.1, 11\.1 ms/);
    assert.match(text, /Frames at the display's pace \(90 fps\) \d+%, at half of it \d+%, a third \d+%, slower 0%/);
    assert.match(text, /switched paces/);
    for (const id of ['shadows', 'props', 'rest', 'half']) {
        const r = s.rows.find(x => x.id === id);
        assert.ok(r.unsure, `${id} is marked`);
        assert.match(text, new RegExp(`${r.label.replace(/[()]/g, '\\$&')}.*\\(\\?\\)`));
    }
    // the parts between steady bases are still judged: nothing there saves time
    for (const id of ['hud', 'enemies']) assert.equal(s.rows.find(x => x.id === id).unsure, false, id);
});

test('canary: the tablet read the old way (any part saving time is named) blames the whole frame on one part', () => {
    const s = summarize(tabletSteps());
    const naive = s.rows.filter(r => !r.adds && !r.floor && r.saves >= 0.05).sort((a, b) => b.saves - a.saves);
    assert.ok(naive.length >= 3 && naive[0].saves > 10, 'without the marks, three parts each "save" a whole refresh');
});

test('a steady device with one costly part still names it, nothing marked', () => {
    const steps = schedule().map(id => {
        const n = id === 'shadows' ? 1 : 2; // shadows out: back to the display's pace
        const intervals = Array(40).fill(n * R);
        return { id, ms: trimmedMean(intervals), work: 4, frames: 40, intervals };
    });
    const s = summarize(steps);
    assert.equal(s.unsteady, false);
    assert.equal(s.rows.filter(r => r.unsure).length, 0);
    assert.match(reportText(s).split('\n')[1], /^Costs most here: Shadow maps \(drawing them\) 11\.1 ms$/);
});

test('a step is timed by its mean frame with a lone hitch left out: half its frames at each pace read between them', () => {
    const t = new StepTimer(0);
    let now = 0, done = false, k = 0;
    while (!done) { const i = (k++ % 2) ? 2 * R : R; now += i; done = t.frame(now, i, 4); }
    const r = t.result();
    assert.ok(Math.abs(r.ms - 1.5 * R) < 0.6, `mean ${r.ms}, not one pace or the other`);
    assert.equal(r.intervals.length, r.frames);
    assert.ok(Math.abs(trimmedMean([...Array(39).fill(10), 500]) - 10) < 1e-9, 'a lone hitch is left out');
});
