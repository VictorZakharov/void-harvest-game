// The Trophies screen's model (js/cassette/trophies.js): every trophy in one tier, hidden ones kept secret until earned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TIERS, trophySections, rarity, earnedDay, playerBase, shareOf } from '../../js/cassette/trophies.js';
import { TROPHY_ICONS } from '../../js/ui/trophyIcons.js';

const PROGRESS = JSON.parse(readFileSync(new URL('../../js/cassette/progress.json', import.meta.url), 'utf8'));
const declared = PROGRESS.achievements;

/** What's wrong with the tiers: a shown trophy in no tier or two, a hidden one in a tier, an id not declared. */
const tierProblems = (list) => {
    const byId = new Map(list.map((d) => [d.id, d]));
    const seen = TIERS.flatMap((t) => t.ids);
    const out = [];
    for (const d of list) {
        const n = seen.filter((id) => id === d.id).length;
        if (!d.hidden && n !== 1) out.push(`${d.id} in ${n} tiers`);
        if (d.hidden && n) out.push(`${d.id} is hidden but tiered`);
    }
    for (const id of seen) if (!byId.has(id)) out.push(`${id} not declared`);
    return out;
};

test('every shown trophy sits in exactly one tier, and hidden ones in none', () => {
    assert.deepEqual(tierProblems(declared), []);
});

test('canary: the tier check catches a trophy left out', () => {
    assert.deepEqual(tierProblems([...declared, { id: 'new-one', title: 'x', description: 'x' }]), ['new-one in 0 tiers']);
});

test('the screen counts what is held, kept ones included, and keeps hidden ones secret', () => {
    const v = trophySections(declared, [
        { id: 'wave-3', unlockedAt: '2026-12-12T10:00:00Z', unlocks: 40 },
        { id: 'kills-800', unlocks: 0 },
        { id: 'ghost', unlocks: 2 },
    ], ['weathered']);
    assert.equal(v.total, declared.length);
    assert.equal(v.earned, 2);
    const items = v.sections.flatMap((s) => s.items);
    const get = (id) => items.find((i) => i.id === id);
    assert.equal(get('wave-3').earned, true);
    assert.equal(get('weathered').pending, true);
    assert.equal(get('kills-800').unlocks, 0);
    assert.equal(get('ghost').title, 'Hidden trophy', 'not earned: no spoilers');
    assert.deepEqual(v.sections.map((s) => s.id), ['easy', 'medium', 'hard', 'hidden']);
    const shown = trophySections(declared, [{ id: 'ghost', unlockedAt: '2026-12-12T00:00:00Z' }]);
    assert.equal(shown.sections.flatMap((s) => s.items).find((i) => i.id === 'ghost').title, 'Ghost');
});

test('rarity and the day earned', () => {
    assert.equal(rarity(0, 500), 'No one yet');
    assert.equal(rarity(60, 500), '12% of players');
    assert.equal(rarity(2, 500), '0.4% of players');
    assert.equal(rarity(30, 500), '6% of players', 'a whole number under 10% drops its .0');
    assert.equal(rarity(500, 500), '100% of players');
    assert.equal(rarity(900, 500), '100% of players', 'never past 100%');
    assert.equal(rarity(1, 20000), '<0.1% of players');
    assert.equal(rarity(5, null), '', 'no base (no Cassette): nothing');
    assert.equal(rarity(null, 500), '');
    assert.equal(playerBase([{ id: 'first-run', unlocks: 400 }, { id: 'wave-3', unlocks: 450 }, { id: 'ghost' }]), 450, 'the largest count stands in');
    assert.equal(playerBase([{ id: 'wave-3', unlockedAt: 'x' }]), null);
    assert.equal(earnedDay('2026-12-12T23:30:00Z'), 'Dec 12');
    assert.equal(earnedDay(null), '');
});

/** Trophies with no icon, or sharing one with another. */
const iconProblems = (list, icons) => {
    const out = list.filter((d) => !icons[d.id]).map((d) => `${d.id} has no icon`);
    const seen = new Map();
    for (const d of list) {
        const p = icons[d.id];
        if (p && seen.has(p)) out.push(`${d.id} shares ${seen.get(p)}'s icon`);
        else if (p) seen.set(p, d.id);
    }
    return out;
};

test('every trophy has its own icon', () => {
    assert.deepEqual(iconProblems(declared, TROPHY_ICONS), []);
    assert.deepEqual(Object.keys(TROPHY_ICONS).filter((id) => !declared.some((d) => d.id === id)), [], 'no icon for a trophy that is gone');
});

test('canary: the icon check catches a missing and a shared icon', () => {
    assert.deepEqual(iconProblems([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { a: 'M0 0', b: 'M0 0' }), ['c has no icon', 'b shares a\'s icon']);
});

test('the share bar: the same share as the words, capped, none without a base', () => {
    assert.equal(shareOf(120, 1000), 0.12);
    assert.equal(shareOf(5, 4), 1, 'never past full');
    assert.equal(shareOf(0, 100), 0);
    assert.equal(shareOf(null, 100), null);
    assert.equal(shareOf(3, 0), null, 'canary: no players, no bar');
});
