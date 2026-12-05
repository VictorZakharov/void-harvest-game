// The run's loading bar (js/ui/RunLoading.js): follows the warm-up's real
// progress smoothly, never backwards nor faster than MAX_SPEED, and runs
// out to 100 % before the run shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunLoading, MAX_SPEED, LOADING_TIPS } from '../../js/ui/RunLoading.js';

const fakeDoc = () => {
    const el = (cls) => ({ cls, style: {}, textContent: '' });
    const parts = { '.run-loading-fill': el(), '.run-loading-pct': el(), '.run-loading-status': el() };
    const hidden = new Set(['hidden']);
    const root = {
        style: {},
        classList: { add: (c) => hidden.add(c), remove: (c) => hidden.delete(c), contains: (c) => hidden.has(c) },
        querySelector: (q) => parts[q],
        ownerDocument: null
    };
    return { doc: { getElementById: () => root }, root, parts };
};

test('the bar follows the real progress at a capped speed, then runs out to 100 % and hides', () => {
    const { doc, root, parts } = fakeDoc();
    const bar = new RunLoading(doc);
    const game = { warmingShaders: {}, warmupProgress: 0, warmupStatus: { stage: 'build', label: 'Building shaders', count: 'objects', done: 0, total: 100 } };
    const frame = 1000 / 144;
    let t = 1000;
    const seen = [];
    bar.update(game, t);
    assert.equal(root.classList.contains('hidden'), false, 'shown while warming');
    // A stage passed over at once (the lobby compiled the shaders): 0 -> 60 %
    for (let i = 0; i < 40; i++) {
        game.warmupProgress = i < 5 ? i * 0.02 : 0.6;
        t += frame;
        bar.update(game, t);
        seen.push(bar.at);
    }
    for (let i = 1; i < seen.length; i++) {
        const step = seen[i] - seen[i - 1];
        assert.ok(step >= 0, 'never backwards');
        assert.ok(step <= MAX_SPEED * frame / 1000 + 1e-9, `step ${step} within the speed cap`);
    }
    assert.ok(seen.at(-1) > 0.5 && seen.at(-1) <= 0.6, 'closes on the real progress');
    assert.match(parts['.run-loading-status'].textContent, /^Building shaders {2}\d+ \/ 100 objects$/);
    // Ready: runs out to 100 %, still covering the run, then hides
    game.warmingShaders = null;
    let frames = 0;
    while (bar.update(game, (t += frame))) frames++;
    assert.ok(frames > 0 && frames <= Math.ceil(0.5 / MAX_SPEED * 144) + 1, `ran out in ${frames} frames`);
    assert.equal(bar.at, 1);
    assert.equal(root.classList.contains('hidden'), true, 'hidden once at 100 %');
    assert.equal(parts['.run-loading-pct'].textContent, '100%');
});

test('tips: co-op ones only in co-op runs, the biome named, never the same tip twice running', () => {
    const { doc } = fakeDoc();
    const parts = {};
    const realQuery = doc.getElementById().querySelector;
    doc.getElementById().querySelector = (q) => {
        if (q === '.run-loading-tip-text' || q === '.run-loading-biome') return (parts[q] = parts[q] || { textContent: '', style: {} });
        return realQuery(q);
    };
    const bar = new RunLoading(doc);
    const coopOnly = new Set(LOADING_TIPS.filter(t => t.coop).map(t => t.text));
    assert.ok(coopOnly.size > 0);
    for (let i = 0; i < 40; i++) {
        bar.prepare({ name: 'Tundra', coop: false, random: () => (i * 0.137) % 1 });
        assert.ok(!coopOnly.has(parts['.run-loading-tip-text'].textContent), 'no co-op tip solo');
    }
    assert.equal(parts['.run-loading-biome'].textContent, 'Tundra');
    let last = '';
    for (let i = 0; i < 10; i++) {
        bar.prepare({ coop: true, random: () => 0.5 });
        const tip = parts['.run-loading-tip-text'].textContent;
        assert.notEqual(tip, last, 'a new tip each run');
        last = tip;
    }
});
