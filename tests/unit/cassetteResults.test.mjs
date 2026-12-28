// What a run earns on Cassette (js/cassette/results.js), and that the bounds the game sends within
// are the ones declared to Cassette (js/cassette/progress.json, copied into cassette.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runResults, sectionName, reportedSection, waveEvents, AUTO_SECTION, KILLS_MAX, SURVIVAL_MAX } from '../../js/cassette/results.js';
import { GAME_DURATION, WAVE_DURATION } from '../../js/constants.js';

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
    assert.deepEqual(r.trophies, ['wave-3', 'kills-100', 'wave-10']);
    assert.equal(r.meta, 'Plains · wave 12');
});

test('a co-op win posts to the co-op board and earns its biome and co-op trophies', () => {
    const r = run({ victory: true, wave: 41, kills: 880, gameTime: 600 * 60, biomeId: 'snow', biomeName: 'Tundra', coop: true });
    assert.deepEqual(r.scores, { 'kills-coop': 880, survival: 600000 });
    assert.deepEqual(r.trophies, ['wave-3', 'kills-100', 'wave-10', 'wave-25', 'kills-500', 'kills-800', 'survivor', 'win-tundra', 'coop-win']);
    assert.equal(r.meta, 'Tundra · survived');
});

test('every trophy a run can earn is declared', () => {
    for (const biomeId of ['neutral', 'snow', 'desert']) {
        for (const id of run({ victory: true, wave: 41, kills: 900, biomeId, coop: true }).trophies) {
            assert.ok(trophyIds.has(id), id);
        }
    }
    const all = run({ victory: true, wave: 41, kills: 900, coop: true, online: true, players: 4, tanky: false, upgraded: false });
    for (const id of all.trophies) assert.ok(trophyIds.has(id), id);
    // earned in the run or at the menu (js/cassette/CassetteProgress.js)
    for (const id of ['untouchable', 'ghost', 'mastery', 'grandmaster', 'lifeline', 'field-medic', 'level-10', 'close-call',
        'weathered', 'deep-freeze', 'first-upgrade', 'max-upgrades', 'all-biomes']) assert.ok(trophyIds.has(id), id);
});

// Cassette's rule: lowercase letters, digits, - and _, up to 32 characters, starting with a letter or digit
const badIds = (list) => list.filter(a => !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(a.id) || !a.title || !a.description).map(a => a.id);

test('every trophy has a valid id, a title and a description, each once', () => {
    assert.deepEqual(badIds(PROGRESS.achievements), []);
    assert.equal(trophyIds.size, PROGRESS.achievements.length, 'no id twice');
});

test('canary: the trophy check refuses a bad id or a missing description', () => {
    assert.deepEqual(badIds([{ id: 'Wave.10', title: 'x', description: 'x' }, { id: 'ok', title: 'x' }]), ['Wave.10', 'ok']);
});

test('the niche wins: four players online, no tanky skills, no upgrades', () => {
    const win = { victory: true, wave: 41, kills: 600 };
    assert.ok(run({ ...win, coop: true, online: true, players: 4 }).trophies.includes('full-squad'));
    assert.ok(!run({ ...win, coop: true, online: true, players: 3 }).trophies.includes('full-squad'));
    assert.ok(!run({ ...win, coop: true, players: 4 }).trophies.includes('full-squad'), 'local 2P is not online');
    assert.ok(run({ ...win, tanky: false }).trophies.includes('glass-cannon'));
    assert.ok(!run({ ...win }).trophies.includes('glass-cannon'), 'unknown counts as tanky');
    assert.ok(run({ ...win, upgraded: false }).trophies.includes('self-made'));
    assert.ok(!run({ wave: 20, upgraded: false, tanky: false }).trophies.some(id => id === 'self-made' || id === 'glass-cannon'), 'a death earns neither');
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

test('sections name the run by quality, mode and band of waves, and everything else is the menu', () => {
    assert.equal(sectionName('playing', 7, false), 'high.solo.wave-4-10');
    assert.equal(sectionName('playing', 7, false, { quality: 'low' }), 'low.solo.wave-4-10');
    assert.deepEqual([1, 3, 4, 10, 11, 20, 21, 30, 31, 40].map((w) => sectionName('playing', w, true).split('wave-')[1]),
        ['1-3', '1-3', '4-10', '4-10', '11-20', '11-20', '21-30', '21-30', '31-up', '31-up']);
    // frames that aren't play are told apart
    assert.equal(sectionName('paused', 12, true, { quality: 'low' }), 'low.paused');
    assert.equal(sectionName('paused', 12, true, { levelUp: true }), 'high.levelup');
    assert.equal(sectionName('frozen', 3, false), 'high.paused');
    assert.equal(sectionName('playing', 1, false, { held: true }), 'high.paused', 'a phone held upright');
    assert.equal(sectionName('playing', 1, false, { loading: true }), 'high.loading');
    assert.equal(sectionName('start', 1, false), 'menu');
    assert.equal(sectionName('gameover', 9, false), 'menu');
    for (const name of [sectionName('playing', 41, true), 'menu']) assert.match(name, /^[a-z][a-z0-9_.:-]{0,39}$/);
});

test('every section there is fits in the 30 Cassette keeps a play', () => {
    const names = new Set([AUTO_SECTION, sectionName('start', 1, false)]);
    for (const quality of ['high', 'low']) {
        for (const coop of [false, true]) for (let w = 1; w <= 60; w++) names.add(sectionName('playing', w, coop, { quality }));
        for (const now of [{ loading: true }, { levelUp: true }, {}]) names.add(sectionName('paused', 1, false, { quality, ...now }));
    }
    assert.ok(names.size <= 30, `${names.size}: ${[...names].join()}`);
    // canary: a name for every wave of the 40 passes it with one quality and one mode alone
    assert.ok(new Set(Array.from({ length: 40 }, (_, w) => `high.solo.wave-${w + 1}`)).size > 30);
});

test('a player is told the section itself, unchanged', () => {
    for (const name of ['menu', 'high.solo.wave-4-10', 'low.levelup']) assert.equal(reportedSection(name, false), name);
});

test('an automated browser is told one fixed name, whatever the section', () => {
    assert.equal(AUTO_SECTION, 'auto');
    assert.match(AUTO_SECTION, /^[a-z][a-z0-9_.:-]{0,39}$/, 'a legal section name');
    // A whole run, menu to game over, solo and co-op: Cassette keeps 50 names a day, so ONE extra name
    const moments = [['start', 1, false], ['playing', 1, false], ['playing', 7, false], ['paused', 7, false],
        ['frozen', 7, false], ['playing', 25, true], ['gameover', 25, true], ['start', 1, false]];
    const told = new Set(moments.map(([state, wave, coop]) => reportedSection(sectionName(state, wave, coop), true)));
    assert.deepEqual([...told], ['auto']);
});

test('the marker is a name of its own, never one of the wave names', () => {
    for (const [state, wave, coop] of [['start', 1, false], ['playing', 1, false], ['playing', 41, true]]) {
        assert.notEqual(sectionName(state, wave, coop), AUTO_SECTION);
    }
});

test('waveEvents: one name for each wave newly reached, from wave 2 on', () => {
    assert.deepEqual(waveEvents(1, 1), []);
    assert.deepEqual(waveEvents(1, 2), ['wave_2']);
    assert.deepEqual(waveEvents(1, 4), ['wave_2', 'wave_3', 'wave_4'], 'a jump names every wave passed');
    assert.deepEqual(waveEvents(4, 4), [], 'a wave is told once');
    assert.deepEqual(waveEvents(0, 1), [], 'wave 1 is run_start');
    assert.deepEqual(waveEvents(5, 3), [], 'never backwards');
    // A whole 10-minute run (40 waves of 15 s) stays under Cassette's 100 new names a play
    assert.equal(waveEvents(1, GAME_DURATION * 60 / WAVE_DURATION).length, 39);
});

test('waveEvents: names fit Cassette\'s rule (a letter first, then a-z 0-9 _ . : -, at most 128)', () => {
    for (const name of waveEvents(1, 40)) assert.match(name, /^[a-z][a-z0-9_.:-]{0,127}$/);
});
