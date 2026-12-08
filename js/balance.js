// How enemies scale over a run and with the party, and what a Polar Vortex does to enemy shots.
// Pure: tests/unit/balance.test.mjs runs it in Node.
import {
    ENEMY_SCALING_PER_WAVE, WAVE_SCALING_BOOST_1, WAVE_SCALING_BOOST_2,
    ENEMY_SPEED_RAMP_WAVE, ENEMY_SPEED_PER_WAVE, ENEMY_SPEED_BONUS_MAX,
    COOP_ENEMY_HEALTH_PER_PLAYER, POLAR_VORTEX_RADIUS, POLAR_VORTEX_HOLD_TIME, ITEM_MAGNET_BASE_RANGE
} from './constants.js';

/** Health and damage multiplier for an enemy spawned in `wave`: +10% a wave, +5% more from 15, +10% more from 25. */
export function enemyStatScale(wave) {
    let scale = 1 + (wave - 1) * ENEMY_SCALING_PER_WAVE;
    if (wave >= WAVE_SCALING_BOOST_1) scale += (wave - WAVE_SCALING_BOOST_1) * 0.05;
    if (wave >= WAVE_SCALING_BOOST_2) scale += (wave - WAVE_SCALING_BOOST_2) * 0.1;
    return scale;
}

/** Speed multiplier for an enemy spawned in `wave`: +4% a wave from wave 12, capped at +60%. */
export function enemySpeedScale(wave) {
    if (wave < ENEMY_SPEED_RAMP_WAVE) return 1;
    return 1 + Math.min(ENEMY_SPEED_BONUS_MAX, (wave - ENEMY_SPEED_RAMP_WAVE) * ENEMY_SPEED_PER_WAVE);
}

/** Players who count for co-op scaling: standing, not left (a downed or bled-out player doesn't). */
export function standingPlayers(players) {
    return (players || []).filter(p => p && !p.isDowned && p.health > 0 && !p.netLeft);
}

/** Enemy health multiplier for a party with `standing` players up: +60% for each beyond the first. */
export function coopHealthScale(standing) {
    return 1 + COOP_ENEMY_HEALTH_PER_PLAYER * Math.max(0, standing - 1);
}

/**
 * Whether an enemy shot hangs still in a level-3 Polar Vortex: inside the storm of a standing player who has it.
 * It flies on once that player has moved away and it is outside every such storm.
 */
export function vortexHoldsShot(bullet, players) {
    if (!bullet || bullet.isPlayer) return false;
    for (const p of players || []) {
        if (!p || !p.stasisBulletFreeze || p.isDowned || p.health <= 0) continue;
        const r = p.stasisRadius || POLAR_VORTEX_RADIUS;
        const dx = bullet.x - p.x;
        const dy = bullet.y - p.y;
        if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
}

/**
 * One tick of an enemy shot by the storms: the time scale it moves at (0 while held), counting how long it has been
 * held. Host and online client both run it, so a shot holds and fades alike on every screen.
 */
export function vortexShotScale(bullet, players, timeScale) {
    if (!vortexHoldsShot(bullet, players)) return timeScale;
    bullet.heldTime = (bullet.heldTime || 0) + timeScale;
    return 0;
}

/** A held shot fades once it has hung in the storms for POLAR_VORTEX_HOLD_TIME (4 s) all told. */
export function vortexShotSpent(bullet) {
    return (bullet.heldTime || 0) >= POLAR_VORTEX_HOLD_TIME;
}

/** How far a player's magnet pulls pickups (Magnet Range: +100%, +300%, then the whole map). */
export function magnetReach(player) {
    return ITEM_MAGNET_BASE_RANGE * (1 + ((player && player.magnetBonus) || 0));
}

/**
 * Which player a pickup at (x, y) flies to: the closest one whose magnet reaches it, else the closest
 * (so a teammate's map-wide magnet still pulls what lies nearer a player without one).
 * @param {Array<{p:Object, cx:number, cy:number}>} entries - candidate players and their centres
 */
export function magnetTarget(x, y, entries) {
    let closest = null, reaching = null, best = Infinity, bestReach = Infinity;
    for (const e of entries) {
        const d = (x - e.cx) ** 2 + (y - e.cy) ** 2;
        if (d < best) { best = d; closest = e; }
        const r = magnetReach(e.p);
        if (d < r * r && d < bestReach) { bestReach = d; reaching = e; }
    }
    return reaching || closest;
}
