// What an XP orb is worth with the XP Boost meta upgrade (js/xp.js), and how many orbs the first levels take.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xpPerOrb, addXp } from '../../js/xp.js';
import { INITIAL_XP_REQUIRED, XP_LEVEL_MULTIPLIER } from '../../js/constants.js';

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
