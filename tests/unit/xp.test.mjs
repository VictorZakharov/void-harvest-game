// What an XP orb is worth with the XP Boost meta upgrade and in co-op (js/xp.js), and how many orbs the first levels take.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xpPerOrb, addXp } from '../../js/xp.js';
import { INITIAL_XP_REQUIRED, XP_LEVEL_MULTIPLIER } from '../../js/constants.js';
import { coopHealthScale } from '../../js/balance.js';

// Orbs to reach `levels` level-ups, levelling as Player.addXP/levelUp do.
function orbsFor(levels, perOrb) {
    let xp = 0, need = INITIAL_XP_REQUIRED, level = 0, orbs = 0;
    while (level < levels) {
        xp = addXp(xp, perOrb);
        orbs++;
        while (xp >= need) { xp = addXp(xp, -need); need = Math.floor(need * XP_LEVEL_MULTIPLIER); level++; }
    }
    return orbs;
}

// The split before the fix: the boosted orb rounded up per recipient.
const oldPerOrb = (boost, recipients) => Math.ceil((1 + 0.2 * boost) / recipients);

test('an orb is 1 XP, plus 20% a level of XP Boost', () => {
    assert.equal(xpPerOrb(), 1);
    assert.equal(xpPerOrb(0), 1);
    assert.equal(xpPerOrb(1), 1.2);
    assert.equal(xpPerOrb(2), 1.4);
    assert.equal(xpPerOrb(3), 1.6);
});

test('fractional XP adds up exactly, so a level is never an orb late', () => {
    let xp = 0;
    for (let i = 0; i < 5; i++) xp = addXp(xp, 1.2);
    assert.equal(xp, 6);
    xp = 0;
    for (let i = 0; i < 25; i++) xp = addXp(xp, 1.6);
    assert.equal(xp, 40);
});

test('each XP Boost level makes the first ten levels take fewer orbs, about 1/(1+0.2n) as many', () => {
    const orbs = [0, 1, 2, 3].map((b) => orbsFor(10, xpPerOrb(b)));
    for (let b = 1; b <= 3; b++) {
        assert.ok(orbs[b] < orbs[b - 1], `level ${b}: ${orbs[b]} orbs, not fewer than ${orbs[b - 1]}`);
        assert.ok(Math.abs(orbs[b] / orbs[0] - 1 / (1 + 0.2 * b)) < 0.01, `level ${b}: ${orbs[b]} of ${orbs[0]}`);
    }
});

test('canary: the old per-recipient rounding fails the same check', () => {
    // solo: level 1 doubled every orb and levels 2-3 added nothing
    assert.deepEqual([0, 1, 2, 3].map((b) => oldPerOrb(b, 1)), [1, 2, 2, 2]);
    // local 2P: no level changed anything
    assert.deepEqual([0, 1, 2, 3].map((b) => oldPerOrb(b, 2)), [1, 1, 1, 1]);
    assert.equal(orbsFor(10, oldPerOrb(3, 1)), orbsFor(10, oldPerOrb(1, 1)), 'levels 1 and 3 took as many orbs');
});

// Level-ups a player has after a party of `party` deals `solo` single-player runs' worth of damage: the party deals
// `party` times one player's damage to enemies with coopHealthScale(party) times the health, so it kills
// party / coopHealthScale(party) times as many enemies, and each player takes every orb at `perOrb`.
function levelsAfter(soloOrbs, party, perOrb) {
    const orbs = Math.round(soloOrbs * party / coopHealthScale(party));
    let xp = 0, need = INITIAL_XP_REQUIRED, level = 0;
    for (let i = 0; i < orbs; i++) {
        xp = addXp(xp, perOrb);
        while (xp >= need) { xp = addXp(xp, -need); need = Math.floor(need * XP_LEVEL_MULTIPLIER); level++; }
    }
    return level;
}

test('co-op: each player takes the share of an orb that keeps a solo run\'s pace', () => {
    assert.equal(xpPerOrb(0, 1), 1);
    assert.equal(xpPerOrb(0, 2), 0.8); // +60% health, two players' damage
    assert.ok(Math.abs(xpPerOrb(0, 3) - 2.2 / 3) < 1e-12);
    assert.equal(xpPerOrb(0, 4), 0.7);
    assert.ok(Math.abs(xpPerOrb(3, 2) - 1.6 * 0.8) < 1e-12, 'XP Boost still adds its 20% a level');
    assert.equal(xpPerOrb(0, 0), 1, 'nobody standing counts as one');
});

test('co-op: a party of 2-4 reaches the level a solo run does, all run long', () => {
    for (const orbs of [100, 400, 1000, 2700]) {
        const solo = levelsAfter(orbs, 1, xpPerOrb(0, 1));
        for (const party of [2, 3, 4]) {
            const lv = levelsAfter(orbs, party, xpPerOrb(0, party));
            assert.ok(Math.abs(lv - solo) <= 1, `${party} players after ${orbs} solo orbs: level ${lv}, solo ${solo}`);
        }
    }
});

test('canary: taking the whole orb in co-op levels a party faster than a solo run', () => {
    // two players: 25% more kills each, every orb whole
    const solo = levelsAfter(2700, 1, 1), duo = levelsAfter(2700, 2, 1), four = levelsAfter(2700, 4, 1);
    assert.ok(duo > solo, `two players ${duo}, solo ${solo}`);
    assert.ok(four > duo, `four players ${four}, two ${duo}`);
});
