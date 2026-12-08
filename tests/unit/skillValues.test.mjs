// What a skill shows is what it does. The level-up card, the guide, Custom Game and the pause tooltips all show
// skillLevelValues (js/skills.js); here each skill is applied level by level to a fresh player and the stat it
// changes, read in the skill's own unit, must match the value shown for that level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKILLS, skillLevelValues, formatSkillValue } from '../../js/skills.js';
import {
    PLAYER_BASE_DAMAGE, PLAYER_BASE_FIRE_RATE, PLAYER_BASE_SPEED, PLAYER_BASE_HEALTH, BULLET_BASE_RANGE
} from '../../js/constants.js';

// A player as js/entities/Player.js starts one: the fields skills touch
const freshPlayer = () => ({
    id: 0, skills: {},
    damage: PLAYER_BASE_DAMAGE, fireRate: PLAYER_BASE_FIRE_RATE, speed: PLAYER_BASE_SPEED,
    maxHealth: PLAYER_BASE_HEALTH, health: PLAYER_BASE_HEALTH,
    projectileCount: 1, piercing: 0, splashDamageRatio: 0, splashRadius: 0, range: BULLET_BASE_RANGE,
    healthRegen: 0, freezeChance: 0, extraChoice: false, armor: 0, iceImmune: false,
    magnetBonus: 0, dropBonus: 0, lightRadiusBonus: 0, hasPersonalLight: false,
    stasisSlow: 0, stasisUnlocked: false, stasisBulletFreeze: false,
    shieldUnlocked: false, deflectUnlocked: false, deflectCharges: 0, deflectMaxCharges: 0,
    currentSpread: 0.02, minSpread: 0.02, maxSpread: 0.35, spreadPerShot: 0.08, spreadRecovery: 0.005
});

const pct = x => Math.round(x * 100);
const word = x => (x === Infinity ? 'unlimited' : x);
// Each skill's stat, read in the unit it is shown in. A skill missing here fails the last test.
const MEASURE = {
    damage: p => pct(p.damage / PLAYER_BASE_DAMAGE - 1),
    firerate: p => pct(1 - p.fireRate / PLAYER_BASE_FIRE_RATE),
    speed: p => pct(p.speed / PLAYER_BASE_SPEED - 1),
    health: p => p.maxHealth - PLAYER_BASE_HEALTH,
    multishot: p => p.projectileCount - 1,
    piercing: p => word(p.piercing),
    explosive: p => pct(p.splashDamageRatio),
    range: p => pct(p.range / BULLET_BASE_RANGE - 1),
    regen: p => p.healthRegen,
    freeze: p => pct(p.freezeChance),
    extrachoice: p => (p.extraChoice ? 1 : 0),
    armor: p => pct(p.armor),
    magnet: p => word(pct(p.magnetBonus)),
    luck: p => pct(p.dropBonus),
    light: p => pct(p.lightRadiusBonus),
    p2_light: p => (p.hasPersonalLight ? 1 : 0),
    stasis: p => pct(p.stasisSlow),
    shield: p => (p.shieldUnlocked ? 1 : 0),
    deflect: p => p.deflectMaxCharges
};
// A word shown in place of a number stands for the unlimited value
const shownAs = v => (typeof v === 'string' ? 'unlimited' : v);

/** The skills whose shown values don't match apply(), with what each level shows and does. */
function mismatches(valuesOf) {
    const bad = [];
    for (const skill of SKILLS) {
        const p = freshPlayer();
        const shown = valuesOf(skill);
        assert.equal(shown.length, skill.maxLevel, `${skill.id}: one value per level`);
        for (let level = 1; level <= skill.maxLevel; level++) {
            skill.apply(p);
            const did = MEASURE[skill.id](p);
            if (did !== shownAs(shown[level - 1])) bad.push(`${skill.id} level ${level}: shows ${shown[level - 1]}, does ${did}`);
        }
    }
    return bad;
}

test('every skill shows, level by level, the value apply() gives', () => {
    assert.deepEqual(mismatches(skillLevelValues), []);
});

test('canary: the old base × level display is caught (Rapid Fire, Explosive Rounds, Range, Magnet...)', () => {
    const old = skill => Array.from({ length: skill.maxLevel }, (_, i) => skill.baseValue * (i + 1));
    const bad = mismatches(old);
    for (const id of ['firerate', 'speed', 'explosive', 'range', 'magnet', 'piercing']) {
        assert.ok(bad.some(b => b.startsWith(`${id} `)), `${id} not caught: ${bad.join('; ')}`);
    }
});

test('every skill has a measure here, so a new skill cannot skip this check', () => {
    assert.deepEqual(SKILLS.map(s => s.id).filter(id => !MEASURE[id]), []);
});

test('values read with their unit: 30% less damage, 4 charges, a word alone', () => {
    const skill = id => SKILLS.find(s => s.id === id);
    assert.equal(formatSkillValue(skill('armor'), 30), '30% less damage');
    assert.equal(formatSkillValue(skill('deflect'), 4), '4 charges');
    assert.equal(formatSkillValue(skill('magnet'), 'Whole map'), 'Whole map');
});
