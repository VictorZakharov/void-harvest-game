// Run balance (js/balance.js, js/skills.js, js/constants.js): enemy scaling, co-op health, the XP curve, the
// Polar Vortex shot hold and the skills whose values this balance pass changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enemyStatScale, enemySpeedScale, coopHealthScale, standingPlayers, vortexHoldsShot } from '../../js/balance.js';
import { SKILLS } from '../../js/skills.js';
import { INITIAL_XP_REQUIRED, XP_LEVEL_MULTIPLIER, POLAR_VORTEX_RADIUS } from '../../js/constants.js';

const skill = id => SKILLS.find(s => s.id === id);
// The fields the balanced skills touch, as Player sets them
const newPlayer = () => ({
    skills: {}, armor: 0, iceImmune: false, maxHealth: 100, health: 100, healthRegen: 0,
    splashDamageRatio: 0, splashRadius: 0, range: 300,
    currentSpread: 0.02, minSpread: 0.02, maxSpread: 0.35, spreadPerShot: 0.08, spreadRecovery: 0.005
});
const pick = (p, id, times = 1) => { for (let i = 0; i < times; i++) skill(id).apply(p); return p; };

test('enemy stats: x1 at wave 1, x2.4 at 15, x3.9 at 25, x7.65 at 40', () => {
    for (const [w, x] of [[1, 1], [15, 2.4], [25, 3.9], [40, 7.65]]) {
        assert.ok(Math.abs(enemyStatScale(w) - x) < 1e-9, `wave ${w}: ${enemyStatScale(w)}`);
    }
});

test('enemy speed: +4% a wave from 12, capped at +60% (wave 27 on)', () => {
    assert.equal(enemySpeedScale(11), 1);
    assert.ok(Math.abs(enemySpeedScale(20) - 1.32) < 1e-9);
    assert.ok(Math.abs(enemySpeedScale(27) - 1.6) < 1e-9);
    assert.equal(enemySpeedScale(40), 1.6);
    // canary: the old uncapped ramp is past the cap by wave 40
    assert.ok(1 + (40 - 12) * 0.04 > enemySpeedScale(40));
});

test('co-op: +60% enemy health per standing player beyond the first; downed and left players do not count', () => {
    assert.equal(coopHealthScale(1), 1);
    assert.equal(coopHealthScale(2), 1.6);
    assert.ok(Math.abs(coopHealthScale(4) - 2.8) < 1e-9);
    assert.equal(coopHealthScale(0), 1);
    const party = [
        { health: 50 }, { health: 80, isDowned: true }, { health: 0 }, { health: 70, netLeft: true }, { health: 10 }
    ];
    assert.equal(standingPlayers(party).length, 2);
});

test('XP curve: a full run reaches about level 20, not 13', () => {
    // XP for a run killing 80% of spawns, by the spawn rates and mixes of js/entities/enemy-spawner.js
    const XP = { basic: 1, fast: 2, tank: 5, shooter: 3, ice: 4 };
    const mix = w => w >= 20 ? { tank: .35, shooter: .25, ice: .2, fast: .15, basic: .05 }
        : w >= 15 ? { tank: .3, shooter: .25, ice: .2, fast: .15, basic: .1 }
        : w >= 10 ? { tank: .2, shooter: .25, ice: .2, fast: .2, basic: .15 }
        : w >= 8 ? { tank: .1, shooter: .2, ice: .15, fast: .25, basic: .3 }
        : w >= 7 ? { tank: .1, shooter: .25, fast: .3, basic: .35 }
        : w >= 5 ? { shooter: .25, fast: .3, basic: .45 }
        : w >= 3 ? { fast: .35, basic: .65 } : { basic: 1 };
    const levelAfterRun = (mult) => {
        let xp = 0, need = INITIAL_XP_REQUIRED, level = 1;
        for (let w = 1; w <= 40; w++) {
            const spawns = 900 / Math.max(20, 90 - 2 * (w - 1));
            const m = mix(w);
            for (const k in m) xp += spawns * m[k] * XP[k] * 0.8;
            while (xp >= need) { xp -= need; need = Math.floor(need * mult); level++; }
        }
        return level;
    };
    const level = levelAfterRun(XP_LEVEL_MULTIPLIER);
    assert.ok(level >= 18 && level <= 23, `level ${level}`);
    assert.ok(levelAfterRun(1.5) <= 14, 'canary: the old x1.5 curve stops around level 13');
});

test('Armor takes 15 / 30 / 45% off every hit, and level 3 makes ice shots harmless', () => {
    const p = newPlayer();
    assert.deepEqual([1, 2, 3].map(() => pick(p, 'armor').armor), [0.15, 0.30, 0.45]);
    assert.equal(p.iceImmune, true);
    assert.equal(pick(newPlayer(), 'armor', 2).iceImmune, false);
});

test('Max Health +40, Passive Heal +2/s, Explosive Rounds 20 / 35 / 50%', () => {
    assert.equal(pick(newPlayer(), 'health', 3).maxHealth, 220);
    assert.equal(pick(newPlayer(), 'regen', 3).healthRegen, 6);
    const p = newPlayer();
    assert.deepEqual([1, 2, 3].map(() => pick(p, 'explosive').splashDamageRatio), [0.2, 0.35, 0.5]);
    assert.equal(p.splashRadius, 60);
});

test('Extended Range keeps the cone of fire: spread x range is unchanged', () => {
    const p = newPlayer();
    const before = { min: p.minSpread * p.range, max: p.maxSpread * p.range, step: p.spreadPerShot * p.range };
    pick(p, 'range', 3);
    assert.ok(Math.abs(p.range - 300 * 1.5 ** 3) < 1e-9);
    assert.ok(Math.abs(p.minSpread * p.range - before.min) < 1e-9);
    assert.ok(Math.abs(p.maxSpread * p.range - before.max) < 1e-9);
    assert.ok(Math.abs(p.spreadPerShot * p.range - before.step) < 1e-9);
});

test('Polar Vortex slows 30 / 45 / 60%; at level 3 it holds enemy shots inside the storm only', () => {
    const p = { ...newPlayer(), x: 0, y: 0 };
    assert.deepEqual([1, 2, 3].map(() => pick(p, 'stasis').stasisSlow.toFixed(2)), ['0.30', '0.45', '0.60']);
    const inside = { x: POLAR_VORTEX_RADIUS - 10, y: 0, isPlayer: false };
    const outside = { x: POLAR_VORTEX_RADIUS + 10, y: 0, isPlayer: false };
    assert.equal(vortexHoldsShot(inside, [p]), true);
    assert.equal(vortexHoldsShot(outside, [p]), false, 'the player moved away: it flies on');
    assert.equal(vortexHoldsShot({ ...inside, isPlayer: true }, [p]), false, 'our own shots fly');
    assert.equal(vortexHoldsShot(inside, [{ ...p, isDowned: true }]), false);
    const lvl2 = pick({ ...newPlayer(), x: 0, y: 0 }, 'stasis', 2);
    assert.equal(vortexHoldsShot(inside, [lvl2]), false, 'canary: level 2 does not hold shots');
});

test('Magnet Range: +100%, +300%, then the whole map; a pickup flies to the closest player whose magnet reaches it', async () => {
    const { magnetReach, magnetTarget } = await import('../../js/balance.js');
    const p = { ...newPlayer(), magnetBonus: 0 };
    assert.deepEqual([1, 2, 3].map(() => magnetReach(pick(p, 'magnet'))), [160, 320, Infinity]);
    const near = { p: { magnetBonus: 0 }, cx: 0, cy: 0 };
    const far = { p: { magnetBonus: Infinity }, cx: 3000, cy: 0 };
    assert.equal(magnetTarget(500, 0, [near, far]), far, 'beyond the near player\'s 80, the map-wide magnet pulls it');
    assert.equal(magnetTarget(50, 0, [near, far]), near, 'within reach of both: the closer one');
    // canary: plain closest-player choice leaves it to the near player, who can't pull it
    assert.equal(magnetTarget(500, 0, [near, { ...far, p: { magnetBonus: 0 } }]), near);
});

test('Piercing Shots: 1, 2, then unlimited; Deflect holds 2 / 4 / 6 charges', () => {
    const p = { ...newPlayer(), piercing: 0 };
    assert.deepEqual([1, 2, 3].map(() => pick(p, 'piercing').piercing), [1, 2, Infinity]);
    const d = newPlayer();
    assert.deepEqual([1, 2, 3].map(() => pick(d, 'deflect').deflectMaxCharges), [2, 4, 6]);
    assert.equal(d.deflectCharges, 6, 'filled on pick');
});

test('a shot held in a level-3 vortex fades after 4 s held all told; one that flies never does', async () => {
    const { vortexShotScale, vortexShotSpent } = await import('../../js/balance.js');
    const { POLAR_VORTEX_HOLD_TIME } = await import('../../js/constants.js');
    const p = pick({ ...newPlayer(), x: 0, y: 0 }, 'stasis', 3);
    const held = { x: 50, y: 0, isPlayer: false };
    const flying = { x: 900, y: 0, isPlayer: false };
    let ticks = 0;
    while (!vortexShotSpent(held) && ticks < 10000) {
        assert.equal(vortexShotScale(held, [p], 1), 0, 'held still');
        assert.equal(vortexShotScale(flying, [p], 1), 1, 'flies at full speed');
        ticks++;
    }
    assert.equal(ticks, POLAR_VORTEX_HOLD_TIME, 'spent after exactly its hold time');
    assert.equal(POLAR_VORTEX_HOLD_TIME, 4 * 144, `4 real seconds: game time runs 144 a second (the HUD clock's 60 a "second" would be 1.7 s)`);
    assert.equal(vortexShotSpent(flying), false);
    // canary: a shot outside every storm is never counted as held
    assert.equal(flying.heldTime, undefined);
});
