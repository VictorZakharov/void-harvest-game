import {
    PLAYER_BASE_FIRE_RATE, ITEM_MAGNET_BASE_RANGE, BULLET_BASE_RANGE,
    PLAYER_BASE_HEALTH, POLAR_VORTEX_RADIUS, HEALTH_DROP_BASE_RATE
} from '../constants.js';
import { EXPLOSIVE_BY_LEVEL, skillLevelValues } from '../skills.js';

const at = (list, level) => list[Math.max(0, Math.min(level, list.length) - 1)];

/**
 * The pause screen's skill tooltips: what a skill gives at the level the player has. The skill's own numbers come
 * from skillLevelValues (js/skills.js), the same values the level-up card, the guide and Custom Game show and
 * tests/unit/skillValues.test.mjs checks against apply().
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
        const v = at(skillLevelValues(skillDef), level); // this skill's value at the player's level

        switch (skillDef.id) {
            case 'damage':
                currentBonusText = `+${v}% Damage`;
                scalingText = 'Base: 10 dmg (+50% a level, additive)';
                break;
            case 'firerate': {
                const frames = PLAYER_BASE_FIRE_RATE * (1 - v / 100);
                currentBonusText = `+${Math.round((PLAYER_BASE_FIRE_RATE / frames - 1) * 100)}% Attack Speed`;
                scalingText = `${v}% less time between shots`;
                break;
            }
            case 'speed':
                currentBonusText = `+${v}% Move Speed`;
                scalingText = 'Base: 3 units (+8% compounding/lvl)';
                break;
            case 'health':
                currentBonusText = `+${v} Max HP`;
                scalingText = `Total: ${PLAYER_BASE_HEALTH + v} (${PLAYER_BASE_HEALTH} Base + Bonus)`;
                break;
            case 'multishot':
                currentBonusText = `+${v} Projectile${v > 1 ? 's' : ''}`;
                scalingText = `Total: ${1 + v} (1 Base + Bonus)`;
                break;
            case 'piercing':
                currentBonusText = typeof v === 'string' ? `${v} Pierce` : `+${v} Pierce Count`;
                scalingText = typeof v === 'string' ? 'Shots pass through every enemy in their path' : `Total: ${v} (0 Base + Bonus)`;
                break;
            case 'range':
                currentBonusText = `+${v}% Attack Range`;
                scalingText = `Base: ${BULLET_BASE_RANGE}px (+50% compounding/lvl)`;
                mechanicsText = 'Aim tightens to match: the same cone of fire, further out';
                break;
            case 'regen':
                currentBonusText = `+${v} HP/sec`;
                scalingText = `Total: ${v} HP/sec (0 Base + Bonus)`;
                break;
            case 'freeze':
                currentBonusText = `${v}% Freeze Chance`;
                scalingText = `Total: ${v}% (0% Base + Bonus)`;
                mechanicsText = 'Freezes enemies in place';
                break;
            case 'armor':
                currentBonusText = `${v}% Less Damage`;
                scalingText = `${skillLevelValues(skillDef).join('% / ')}% at levels 1 / 2 / 3`;
                mechanicsText = level >= 3 ? 'Ice shots no longer slow or freeze you' : 'Level 3: immune to ice shots';
                break;
            case 'luck': {
                const base = Math.round(HEALTH_DROP_BASE_RATE * 100);
                currentBonusText = `+${v}% Health Drop Rate`;
                scalingText = `Total: ${base + v}% (${base}% Base + Bonus)`;
                break;
            }
            case 'magnet':
                currentBonusText = typeof v === 'string' ? `${v} Pickup Range` : `+${v}% Pickup Range`;
                scalingText = typeof v === 'string'
                    ? 'Every pickup flies to you'
                    : `Total: ${Math.round(ITEM_MAGNET_BASE_RANGE * (1 + v / 100))}px (${ITEM_MAGNET_BASE_RANGE}px Base)`;
                break;
            case 'explosive': {
                currentBonusText = `${v}% Splash Damage`;
                scalingText = `Radius: ${at(EXPLOSIVE_BY_LEVEL, level).radius}px`;
                break;
            }
            case 'stasis':
                currentBonusText = `${v}% Enemy Slow`;
                scalingText = `Radius: ${POLAR_VORTEX_RADIUS} units`;
                mechanicsText = level >= 3 ? 'Enemy shots freeze in mid-air inside it, fading after 4 s' : 'Level 3: holds enemy shots';
                break;
            case 'deflect':
                currentBonusText = `${v} Charges`;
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
                currentBonusText = `+${v}% Light Radius`;
                scalingText = `Total: ${100 + v}% (100% Base + Bonus)`;
                break;
            }
            default:
                currentBonusText = `Level ${level} Effect`;
                scalingText = 'Unknown Scaling';
        }

        return { currentBonusText, scalingText, mechanicsText };
    }
}
