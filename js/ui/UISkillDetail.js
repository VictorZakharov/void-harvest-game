import {
    PLAYER_BASE_FIRE_RATE, SKILL_FREEZE_CHANCE_PER_LEVEL, ITEM_MAGNET_BASE_RANGE, BULLET_BASE_RANGE,
    PLAYER_BASE_HEALTH, POLAR_VORTEX_RADIUS, HEALTH_DROP_BASE_RATE
} from '../constants.js';
import {
    ARMOR_REDUCTION_BY_LEVEL, EXPLOSIVE_BY_LEVEL, MAGNET_BONUS_BY_LEVEL, POLAR_VORTEX_SLOW_BY_LEVEL,
    DEFLECT_CHARGES_PER_LEVEL
} from '../skills.js';

const pct = v => Math.round(v * 100);
const at = (list, level) => list[Math.max(0, Math.min(level, list.length) - 1)];

/**
 * The pause screen's skill tooltips: what a skill gives at the level the player has. Values come from
 * js/skills.js and js/constants.js, so they follow any balance change.
 */
export class UISkillDetail {
    /**
     * Gets detailed information for a skill at a specific level.
     * @param {Object} skillDef - Skill definition object.
     * @param {number} level - Current skill level.
     * @returns {Object} { currentBonusText, scalingText, mechanicsText }
     */
    static get(skillDef, level) {
        let currentBonusText = '';
        let scalingText = '';
        let mechanicsText = '';

        switch (skillDef.id) {
            case 'damage':
                currentBonusText = `+${50 * level}% Damage`;
                scalingText = 'Base: 10 dmg (+50% a level, additive)';
                break;
            case 'firerate': {
                let frames = PLAYER_BASE_FIRE_RATE;
                for (let i = 0; i < level; i++) {
                    frames = Math.max(1, Math.floor(frames * 0.85));
                }
                const effectiveBonus = Math.round((PLAYER_BASE_FIRE_RATE / frames - 1) * 100);
                currentBonusText = `+${effectiveBonus}% Attack Speed`;
                scalingText = 'Rapid Fire: Reduces shot delay by 15% (compounding)';
                break;
            }
            case 'speed':
                currentBonusText = `+${Math.round((Math.pow(1.08, level) - 1) * 100)}% Move Speed`;
                scalingText = 'Base: 3 units (+8% compounding/lvl)';
                break;
            case 'health':
                currentBonusText = `+${40 * level} Max HP`;
                scalingText = `Total: ${PLAYER_BASE_HEALTH + 40 * level} (${PLAYER_BASE_HEALTH} Base + Bonus)`;
                break;
            case 'multishot':
                currentBonusText = `+${level} Projectile${level > 1 ? 's' : ''}`;
                scalingText = `Total: ${1 + level} (1 Base + Bonus)`;
                break;
            case 'piercing':
                currentBonusText = level >= 3 ? 'Unlimited Pierce' : `+${level} Pierce Count`;
                scalingText = level >= 3 ? 'Shots pass through every enemy in their path' : `Total: ${level} (0 Base + Bonus)`;
                break;
            case 'range':
                currentBonusText = `+${Math.round((Math.pow(1.5, level) - 1) * 100)}% Attack Range`;
                scalingText = `Base: ${BULLET_BASE_RANGE}px (+50% compounding/lvl)`;
                mechanicsText = 'Aim tightens to match: the same cone of fire, further out';
                break;
            case 'regen':
                currentBonusText = `+${2 * level} HP/sec`;
                scalingText = `Total: ${2 * level} HP/sec (0 Base + Bonus)`;
                break;
            case 'freeze': {
                const freezePct = Math.round(SKILL_FREEZE_CHANCE_PER_LEVEL * 100);
                currentBonusText = `${level * freezePct}% Freeze Chance`;
                scalingText = `Total: ${level * freezePct}% (0% Base + Bonus)`;
                mechanicsText = 'Freezes enemies in place';
                break;
            }
            case 'armor':
                currentBonusText = `${pct(at(ARMOR_REDUCTION_BY_LEVEL, level))}% Less Damage`;
                scalingText = `${ARMOR_REDUCTION_BY_LEVEL.map(pct).join('% / ')}% at levels 1 / 2 / 3`;
                mechanicsText = level >= 3 ? 'Ice shots no longer slow or freeze you' : 'Level 3: immune to ice shots';
                break;
            case 'luck': {
                const base = pct(HEALTH_DROP_BASE_RATE);
                currentBonusText = `+${level * 5}% Health Drop Rate`;
                scalingText = `Total: ${base + level * 5}% (${base}% Base + Bonus)`;
                break;
            }
            case 'magnet': {
                const bonus = at(MAGNET_BONUS_BY_LEVEL, level);
                currentBonusText = bonus === Infinity ? 'Whole Map Pickup Range' : `+${pct(bonus)}% Pickup Range`;
                scalingText = bonus === Infinity
                    ? 'Every pickup flies to you'
                    : `Total: ${Math.round(ITEM_MAGNET_BASE_RANGE * (1 + bonus))}px (${ITEM_MAGNET_BASE_RANGE}px Base)`;
                break;
            }
            case 'explosive': {
                const lv = at(EXPLOSIVE_BY_LEVEL, level);
                currentBonusText = `${pct(lv.ratio)}% Splash Damage`;
                scalingText = `Radius: ${lv.radius}px`;
                break;
            }
            case 'stasis':
                currentBonusText = `${pct(at(POLAR_VORTEX_SLOW_BY_LEVEL, level))}% Enemy Slow`;
                scalingText = `Radius: ${POLAR_VORTEX_RADIUS} units`;
                mechanicsText = level >= 3 ? 'Enemy shots freeze in mid-air inside it' : 'Level 3: holds enemy shots';
                break;
            case 'deflect':
                currentBonusText = `${DEFLECT_CHARGES_PER_LEVEL * level} Charges`;
                scalingText = 'One recharges every second';
                mechanicsText = 'Sends enemy shots back at their shooters, however far away';
                break;
            case 'shield':
                currentBonusText = 'Blocks 1 Hit';
                scalingText = 'Recharges every 10 seconds';
                break;
            case 'extrachoice':
                currentBonusText = `+${level} Skill Choice`;
                scalingText = `Total: ${3 + level} (3 Base + Bonus)`;
                break;
            case 'light': {
                const lightBonus = level * 50;
                currentBonusText = `+${lightBonus}% Light Radius`;
                scalingText = `Total: ${100 + lightBonus}% (100% Base + Bonus)`;
                break;
            }
            default:
                currentBonusText = `Level ${level} Effect`;
                scalingText = 'Unknown Scaling';
        }

        return { currentBonusText, scalingText, mechanicsText };
    }
}
