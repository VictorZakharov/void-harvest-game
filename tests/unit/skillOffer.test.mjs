// Level-up offers (js/skillOffer.js): slot 1 levels up a skill the player has, the rest are random, and a reroll's
// slot 1 is another skill the player has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSkillOffer } from '../../js/skillOffer.js';

const POOL = ['damage', 'firerate', 'speed', 'health', 'armor', 'regen', 'shield', 'luck'].map(id => ({
    id, maxLevel: id === 'shield' ? 1 : 3
}));
const ids = list => list.map(s => s.id);

// A seeded random, so each case runs many draws the same way every time
function rng(seed) {
    return () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
    };
}

test('slot 1 is always an owned skill that can still level up', () => {
    const player = { skills: { damage: 1, armor: 3, shield: 1 } }; // armor and shield are maxed
    const r = rng(1);
    for (let i = 0; i < 200; i++) {
        const offer = pickSkillOffer(POOL, player, 3, new Set(), r);
        assert.equal(offer.length, 3);
        assert.equal(offer[0].id, 'damage');
        assert.equal(new Set(ids(offer)).size, 3, 'no skill twice');
        assert.ok(!ids(offer).includes('armor') && !ids(offer).includes('shield'), 'maxed skills never come up');
    }
});

test('the other slots are random from the whole pool, owned or not', () => {
    const player = { skills: { damage: 1, speed: 2 } };
    const r = rng(2);
    const seen = new Set();
    for (let i = 0; i < 500; i++) {
        const offer = pickSkillOffer(POOL, player, 3, new Set(), r);
        assert.ok(['damage', 'speed'].includes(offer[0].id));
        ids(offer).slice(1).forEach(id => seen.add(id));
    }
    assert.ok(seen.size >= 6, `slots 2-3 drew ${[...seen]}`);
});

test('a reroll\'s slot 1 is another owned skill, unshown when one is left, and the rest avoid what was shown', () => {
    const owned = ['damage', 'speed', 'health'];
    const player = { skills: { damage: 1, speed: 1, health: 2 } };
    const r = rng(3);
    let allShown = 0;
    for (let i = 0; i < 300; i++) {
        const first = pickSkillOffer(POOL, player, 3, new Set(), r);
        const shown = new Set(ids(first));
        const again = pickSkillOffer(POOL, player, 3, shown, r);
        assert.ok(owned.includes(again[0].id));
        assert.notEqual(again[0].id, first[0].id, 'slot 1 changes');
        if (owned.some(id => !shown.has(id))) {
            assert.ok(!shown.has(again[0].id), `slot 1 ${again[0].id} was shown before (${[...shown]})`);
        } else {
            allShown++;
        }
        assert.ok(ids(again).slice(1).every(id => !shown.has(id)), `${ids(again)} repeats ${[...shown]}`);
    }
    assert.ok(allShown > 0, 'the case where every owned skill was shown came up');
});

test('a reroll with only one owned skill keeps it in slot 1', () => {
    const player = { skills: { damage: 1 } };
    const shown = new Set(['damage', 'speed', 'luck']);
    assert.equal(pickSkillOffer(POOL, player, 3, shown, rng(4))[0].id, 'damage');
});

test('a fresh run (nothing owned) gets random cards; Extra Choice gives four', () => {
    const offer = pickSkillOffer(POOL, { skills: {} }, 4, new Set(), rng(5));
    assert.equal(offer.length, 4);
    assert.equal(new Set(ids(offer)).size, 4);
});

test('canary: a plain random draw often has no owned skill in slot 1', () => {
    const player = { skills: { damage: 1 } };
    const r = rng(6);
    let misses = 0;
    for (let i = 0; i < 100; i++) {
        const plain = pickSkillOffer(POOL, { skills: {} }, 3, new Set(), r); // the old draw: owned skills not favoured
        if (plain[0].id !== 'damage') misses++;
        assert.equal(pickSkillOffer(POOL, player, 3, new Set(), r)[0].id, 'damage');
    }
    assert.ok(misses > 50, `${misses}`);
});
