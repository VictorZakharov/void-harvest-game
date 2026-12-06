// What a run earns on Cassette (js/cassette/results.js), and that the bounds the game sends within
// are the ones declared to Cassette (js/cassette/progress.json, copied into cassette.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runResults, sectionName, KILLS_MAX, SURVIVAL_MAX } from '../../js/cassette/results.js';

const PROGRESS = JSON.parse(readFileSync(new URL('../../js/cassette/progress.json', import.meta.url), 'utf8'));
const board = (id) => PROGRESS.leaderboards.find(b => b.id === id);
const trophyIds = new Set(PROGRESS.achievements.map(a => a.id));

const run = (o = {}) => runResults({
    victory: false, wave: 1, kills: 0, gameTime: 0, biomeId: 'neutral', biomeName: 'Plains',
    coop: false, custom: false, training: false, ...o,
});

test('the bounds match the declared boards', () => {
    assert.equal(board('kills-solo').max, KILLS_MAX);
    assert.equal(board('kills-coop').max, KILLS_MAX);
    assert.equal(board('survival').max, SURVIVAL_MAX);
    assert.equal(board('survival').format, 'time-ms');
});

test('a solo death posts kills and time, and earns the wave trophies it reached', () => {
    const r = run({ wave: 12, kills: 340, gameTime: 165 * 60 });
    assert.deepEqual(r.scores, { 'kills-solo': 340, survival: 165000 });
    assert.deepEqual(r.trophies, ['wave-10']);
    assert.equal(r.meta, 'Plains · wave 12');
});

test('a co-op win posts to the co-op board and earns its biome and co-op trophies', () => {
    const r = run({ victory: true, wave: 41, kills: 880, gameTime: 600 * 60, biomeId: 'snow', biomeName: 'Tundra', coop: true });
    assert.deepEqual(r.scores, { 'kills-coop': 880, survival: 600000 });
    assert.deepEqual(r.trophies, ['wave-10', 'wave-25', 'kills-500', 'survivor', 'win-tundra', 'coop-win']);
    assert.equal(r.meta, 'Tundra · survived');
});

test('every trophy a run can earn is declared', () => {
    for (const biomeId of ['neutral', 'snow', 'desert']) {
        for (const id of run({ victory: true, wave: 41, kills: 900, biomeId, coop: true }).trophies) {
            assert.ok(trophyIds.has(id), id);
        }
    }
    for (const id of ['untouchable', 'mastery', 'lifeline']) assert.ok(trophyIds.has(id), id);
});

test('scores stay within the declared bounds', () => {
    const r = run({ kills: 5000, gameTime: 700 * 60 });
    assert.equal(r.scores['kills-solo'], KILLS_MAX);
    assert.equal(r.scores.survival, SURVIVAL_MAX);
});

test('custom games and training earn nothing', () => {
    for (const o of [{ custom: true }, { training: true }]) {
        const r = run({ ...o, victory: true, wave: 41, kills: 900 });
        assert.equal(r.ranked, false);
        assert.deepEqual(r.scores, {});
        assert.deepEqual(r.trophies, []);
    }
});

test('sections name the run by mode and wave, and everything else is the menu', () => {
    assert.equal(sectionName('playing', 7, false), 'solo.wave-7');
    assert.equal(sectionName('paused', 12, true), 'coop.wave-12');
    assert.equal(sectionName('frozen', 3, false), 'solo.wave-3');
    assert.equal(sectionName('start', 1, false), 'menu');
    assert.equal(sectionName('gameover', 9, false), 'menu');
    for (const name of [sectionName('playing', 41, true), 'menu']) assert.match(name, /^[a-z][a-z0-9_.:-]{0,39}$/);
});
