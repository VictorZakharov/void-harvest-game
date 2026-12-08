import { MAX_SKILL_LEVEL, EXTRA_CHOICE_MAX_LEVEL, POLAR_VORTEX_RADIUS, POLAR_VORTEX_SLOW_BASE, SKILL_FREEZE_CHANCE_PER_LEVEL, PLAYER_BASE_FIRE_RATE } from './constants.js';
import { ICONS } from './icons.js';
export { ICONS };

// What a skill shows at each level comes from skillLevelValues (below): its `levelValues` when its levels don't
// step evenly, else baseValue × level. The level-up card, the guide, Custom Game and the pause tooltips all read
// it, and tests/unit/skillValues.test.mjs checks it against what apply() does. `levelNotes` is an extra line the
// level-up card shows: one text for every level, or one per level (null for none).

/** The value a skill shows at levels 1..maxLevel (a number in its unit, or a word such as 'Unlimited'). */
export function skillLevelValues(skill) {
    if (skill.levelValues) return skill.levelValues;
    return Array.from({ length: skill.maxLevel || 1 }, (_, i) => skill.baseValue * (i + 1));
}

/** One level's value with its unit: 30% less damage, 2 charges; a word stands alone. */
export function formatSkillValue(skill, value) {
    if (typeof value === 'string') return value;
    const space = skill.unit.startsWith('%') ? '' : ' ';
    return `${value}${space}${skill.unit}`;
}

// Rapid Fire: the delay between shots in frames, level by level (rounded down as apply() does)
const FIRE_DELAYS = [1, 2, 3].reduce((d, _) => [...d, Math.max(1, Math.floor(d[d.length - 1] * 0.85))], [PLAYER_BASE_FIRE_RATE]);

export const ARMOR_REDUCTION_BY_LEVEL = [0.15, 0.30, 0.45]; // Armor: share of every hit's damage taken off
export const EXPLOSIVE_BY_LEVEL = [
    { ratio: 0.20, radius: 40 },
    { ratio: 0.35, radius: 50 },
    { ratio: 0.50, radius: 60 }
];
// Magnet Range: +100%, +300%, then every pickup on the map
export const MAGNET_BONUS_BY_LEVEL = [1, 3, Infinity];
export const DEFLECT_CHARGES_PER_LEVEL = 2;
export const POLAR_VORTEX_SLOW_BY_LEVEL = [1, 2, 3].map(l => POLAR_VORTEX_SLOW_BASE * (l + 1)); // 30%, 45%, 60%

// ==================== SKILLS SYSTEM ====================
export const SKILLS = [
    {
        id: 'damage',
        name: 'Increased Damage',
        description: 'Increases your total damage output by 50% (Additive).',
        baseValue: 50,
        unit: '%',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'offensive',
        icon: ICONS.damage,
        apply: (player) => {
            // "50/100/150" logic (Additive 50% per level)
            // Multiplicative equivalent: Current * (NewTotal / OldTotal)
            const currentLvl = player.skills.damage || 0;
            const oldMult = 1 + (0.5 * currentLvl);
            const newMult = 1 + (0.5 * (currentLvl + 1));

            player.damage = (player.damage / oldMult) * newMult;
            player.skills.damage = currentLvl + 1;
        }
    },
    {
        id: 'firerate',
        name: 'Rapid Fire',
        description: 'Shortens the time between shots.',
        baseValue: 15,
        levelValues: FIRE_DELAYS.slice(1).map(d => Math.round((1 - d / PLAYER_BASE_FIRE_RATE) * 100)), // 17 / 33 / 44%
        unit: '% less delay',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'offensive',
        icon: ICONS.firerate,
        apply: (player) => {
            player.fireRate = Math.max(1, Math.floor(player.fireRate * 0.85));
            player.skills.firerate = (player.skills.firerate || 0) + 1;
        }
    },
    {
        id: 'speed',
        name: 'Movement Speed',
        description: 'Increases your movement speed by 8%.',
        baseValue: 8,
        levelValues: [1, 2, 3].map(l => Math.round((1.08 ** l - 1) * 100)), // compounding: 8 / 17 / 26%
        unit: '%',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'survival',
        icon: ICONS.speed,
        apply: (player) => {
            player.speed *= 1.08;
            player.skills.speed = (player.skills.speed || 0) + 1;
        }
    },
    {
        id: 'health',
        name: 'Max Health',
        description: 'Increase your maximum health by 40 points.',
        baseValue: 40,
        unit: 'HP',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'defensive',
        icon: ICONS.health,
        apply: (player) => {
            player.maxHealth += 40;
            player.health += 40;
            player.skills.health = (player.skills.health || 0) + 1;
        }
    },
    {
        id: 'multishot',
        name: 'Multi-Shot',
        description: 'Adds an additional projectile to every shot.',
        baseValue: 1,
        unit: 'projectile',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'offensive',
        icon: ICONS.multishot,
        apply: (player) => {
            player.projectileCount++;
            player.skills.multishot = (player.skills.multishot || 0) + 1;
        }
    },
    {
        id: 'piercing',
        name: 'Piercing Shots',
        description: 'Projectiles pass through enemies; at level 3, through every enemy in their path.',
        baseValue: 1,
        levelValues: [1, 2, 'Unlimited'],
        unit: 'pierce',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'offensive',
        icon: ICONS.piercing,
        apply: (player) => {
            const lvl = (player.skills.piercing || 0) + 1;
            player.piercing = lvl >= 3 ? Infinity : player.piercing + 1; // level 3: no limit
            player.skills.piercing = lvl;
        }
    },
    {
        id: 'explosive',
        name: 'Explosive Rounds',
        description: "Hits explode, dealing a share of the hit's damage to enemies nearby.",
        baseValue: 20,
        levelValues: EXPLOSIVE_BY_LEVEL.map(l => Math.round(l.ratio * 100)),
        unit: '% Dmg',
        maxLevel: 3,
        category: 'offensive',
        icon: ICONS.explosive,
        apply: (player) => {
            const currentLvl = player.skills.explosive || 0;
            const nextLvl = currentLvl + 1;

            player.skills.explosive = nextLvl;

            // 20% / 35% / 50% of the hit's damage, in a 40 / 50 / 60 radius
            const lv = EXPLOSIVE_BY_LEVEL[Math.min(nextLvl, EXPLOSIVE_BY_LEVEL.length) - 1];
            player.splashDamageRatio = lv.ratio;
            player.splashRadius = lv.radius;
        }
    },
    {
        id: 'range',
        name: 'Extended Range',
        description: 'Projectiles fly further, and your aim tightens to match: the same cone of fire, further out.',
        baseValue: 50,
        levelValues: [1, 2, 3].map(l => Math.round((1.5 ** l - 1) * 100)), // compounding: 50 / 125 / 238%
        levelNotes: 'Your aim tightens to match: the same cone of fire, further out',
        unit: '%',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'offensive',
        icon: ICONS.range,
        apply: (player) => {
            player.range *= 1.5;
            // Same cone of fire, further out: every spread angle shrinks by the range's growth
            for (const k of ['currentSpread', 'minSpread', 'maxSpread', 'spreadPerShot', 'spreadRecovery']) {
                player[k] /= 1.5;
            }
            player.skills.range = (player.skills.range || 0) + 1;
        }
    },
    {
        id: 'regen',
        name: 'Passive Heal',
        description: 'Restore 2 health points every second.',
        baseValue: 2,
        unit: 'HP/sec',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'defensive',
        icon: ICONS.regen,
        apply: (player) => {
            player.healthRegen += 2;
            player.skills.regen = (player.skills.regen || 0) + 1;
        }
    },
    {
        id: 'freeze',
        name: 'Freeze Chance',
        description: `Projectiles have a ${Math.round(SKILL_FREEZE_CHANCE_PER_LEVEL * 100)}% chance to freeze enemies in place.`,
        baseValue: Math.round(SKILL_FREEZE_CHANCE_PER_LEVEL * 100),
        unit: '%',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'survival',
        icon: ICONS.freeze,
        apply: (player) => {
            player.freezeChance += SKILL_FREEZE_CHANCE_PER_LEVEL;
            player.skills.freeze = (player.skills.freeze || 0) + 1;
        }
    },
    {
        id: 'extrachoice',
        name: 'Extra Choice',
        description: 'Adds one additional skill option to the level-up screen.',
        baseValue: 1,
        unit: 'slot',
        maxLevel: EXTRA_CHOICE_MAX_LEVEL,
        category: 'survival',
        icon: ICONS.extrachoice,
        apply: (player) => {
            player.extraChoice = true;
            player.skills.extrachoice = 1;
        }
    },
    {
        id: 'armor',
        name: 'Armor',
        description: 'Every hit you take does less damage. At level 3, ice shots no longer slow or freeze you.',
        baseValue: 15,
        levelValues: ARMOR_REDUCTION_BY_LEVEL.map(r => Math.round(r * 100)),
        levelNotes: [null, null, 'Ice shots no longer slow or freeze you'],
        unit: '% less damage',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'defensive',
        icon: ICONS.armor,
        apply: (player) => {
            const lvl = Math.min((player.skills.armor || 0) + 1, ARMOR_REDUCTION_BY_LEVEL.length);
            player.armor = ARMOR_REDUCTION_BY_LEVEL[lvl - 1];
            player.skills.armor = lvl;
            if (lvl >= ARMOR_REDUCTION_BY_LEVEL.length) player.iceImmune = true;
        }
    },
    {
        id: 'magnet',
        name: 'Magnet Range',
        description: 'Pulls XP orbs and pickups in from further away; at level 3, from anywhere on the map.',
        baseValue: 100,
        levelValues: [100, 300, 'Whole map'],
        unit: '%',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'survival',
        icon: ICONS.magnet,
        apply: (player) => {
            const lvl = Math.min((player.skills.magnet || 0) + 1, MAGNET_BONUS_BY_LEVEL.length);
            player.magnetBonus = MAGNET_BONUS_BY_LEVEL[lvl - 1];
            player.skills.magnet = lvl;
        }
    },
    {
        id: 'luck',
        name: 'Lucky Drops',
        description: 'Each kill is 5% more likely to drop a health pickup.',
        baseValue: 5,
        unit: '%',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'survival',
        icon: ICONS.luck,
        apply: (player) => {
            player.dropBonus = (player.dropBonus || 0) + 0.05;
            player.skills.luck = (player.skills.luck || 0) + 1;
        }
    },
    {
        id: 'light',
        name: 'Light Radius',
        description: 'Increases your flashlight and cursor light size by 50%.',
        baseValue: 50,
        unit: '%',
        maxLevel: MAX_SKILL_LEVEL,
        category: 'survival',
        icon: ICONS.light,
        apply: (player) => {
            player.lightRadiusBonus = (player.lightRadiusBonus || 0) + 0.5;
            player.skills.light = (player.skills.light || 0) + 1;
            if (player.updateLights) player.updateLights();
        }
    },
    {
        id: 'p2_light',
        name: 'Personal Light',
        description: 'Activates a personal light source around you.',
        baseValue: 1,
        unit: 'Toggle',
        maxLevel: 1,
        category: 'survival',
        icon: ICONS.light,
        // Only for Player 2 (ID 1)
        allowedPlayerId: 1,
        apply: (player) => {
            player.hasPersonalLight = true;
            player.skills.p2_light = 1;
        }
    },
    {
        id: "stasis",
        name: "Polar Vortex",
        description: `A freezing storm surrounds you, slowing nearby enemies within ${POLAR_VORTEX_RADIUS} units. At Level 3, enemy projectiles freeze in mid-air inside it, fly on once you move away, and fade after 4 seconds held.`,
        baseValue: 30,
        levelValues: POLAR_VORTEX_SLOW_BY_LEVEL.map(v => Math.round(v * 100)),
        levelNotes: [null, null, 'Enemy shots freeze in mid-air inside it, and fade after 4 s'],
        unit: "%",
        maxLevel: 3,
        category: 'defensive',
        icon: ICONS.stasis,
        apply: (player) => {
            player.skills.stasis = (player.skills.stasis || 0) + 1;
            player.stasisSlow = POLAR_VORTEX_SLOW_BY_LEVEL[Math.min(player.skills.stasis, 3) - 1];
            player.stasisUnlocked = true;
            if (player.skills.stasis >= 3) {
                player.stasisBulletFreeze = true; // enemy shots hang in the storm (js/balance.js vortexHoldsShot)
            }
        }
    },
    {
        id: 'shield',
        name: 'Energy Shield',
        description: 'Blocks 1 hit of damage. Recharges every 10 seconds.',
        baseValue: 1,
        unit: 'Block',
        maxLevel: 1,
        category: 'defensive',
        icon: ICONS.shield,
        apply: (player) => {
            player.shieldUnlocked = true;
            player.skills.shield = 1;
        }
    },
    {
        id: 'deflect',
        name: 'Deflect',
        description: 'Energy shields that turn enemy projectiles from the front back at their shooters, however far away.',
        baseValue: DEFLECT_CHARGES_PER_LEVEL,
        unit: 'charges',
        levelNotes: 'Sends shots back at their shooters, however far away',
        maxLevel: 3,
        category: 'defensive',
        icon: ICONS.shield,
        apply: (player) => {
            player.deflectUnlocked = true;

            const level = (player.skills.deflect || 0) + 1;
            player.skills.deflect = level;

            // Charges System
            player.deflectMaxCharges = level * DEFLECT_CHARGES_PER_LEVEL; // 2 / 4 / 6

            // Recharge Rate: Constant 1.0s (60 frames)
            // Level only helps retaining more charges
            player.deflectRechargeInterval = 60;

            // Fill charges immediately on upgrade
            player.deflectCharges = player.deflectMaxCharges;
            player.deflectRechargeTimer = player.deflectRechargeInterval;
        }
    }
];

// ==================== META PROGRESSION ====================
export const META_UPGRADES = [
    {
        id: 'start_damage',
        name: 'Base Damage I',
        description: 'Start every run with +10% damage.',
        cost: 10,
        maxLevel: 5,
        icon: ICONS.damage,
        apply: (player, level) => { player.damage *= (1 + 0.1 * level); }
    },
    {
        id: 'start_health',
        name: 'Base Health I',
        description: 'Start every run with +10 maximum HP.',
        cost: 15,
        maxLevel: 5,
        icon: ICONS.health,
        apply: (player, level) => {
            player.maxHealth += 10 * level;
            player.health = player.maxHealth;
        }
    },
    {
        id: 'start_speed',
        name: 'Base Speed I',
        description: 'Start every run with +5% movement speed.',
        cost: 20,
        maxLevel: 3,
        icon: ICONS.speed,
        apply: (player, level) => { player.speed *= (1 + 0.05 * level); }
    },
    {
        id: 'xp_gain',
        name: 'XP Boost',
        description: 'Permanently gain 20% more XP from all sources.',
        cost: 20,
        maxLevel: 3,
        icon: ICONS.xp,
        apply: () => { } // Applied when gaining XP in XPManager
    }
];
