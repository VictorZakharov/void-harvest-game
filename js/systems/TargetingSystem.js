import { PLAYER_GUN_OFFSET } from '../constants.js';

/** How far past the range the candidate search reaches: half the largest enemy, with room to spare. */
const REACH_PAD = 64;

export class TargetingSystem {
    constructor(spatialHash, lightingManager) {
        this.spatialHash = spatialHash;
        this.lightingManager = lightingManager;
    }

    /**
     * Finds the best target for a player based on range and visibility.
     * @param {Player} player - The player looking for a target.
     * @param {number} rangeOverride - Optional range override (uses player.range if null).
     * @returns {Enemy|null} The nearest valid target or null.
     */
    findTarget(player, rangeOverride = null) {
        const range = rangeOverride || player.range || 600;

        // Optimization: Query SpatialHash for candidates around player
        // Note: SpatialHash uses 2D coords (x, y) which match Entity x, y.
        // `shot` is the bullets' reach (they leave the gun ahead of the
        // player, then fly the range); the box reaches past it by the
        // largest enemy's size, since an enemy counts once its body is in reach
        const shot = range + PLAYER_GUN_OFFSET;
        const reach = shot + REACH_PAD;
        const candidates = this.spatialHash.query(
            player.x - reach,
            player.y - reach,
            reach * 2 + player.width,
            reach * 2 + player.height
        );

        let nearest = null;
        let minDst = Infinity;

        for (const e of candidates) {
            if (e.health <= 0 || e.isDummy) continue;

            // 1. Check Weapon Range: whether the bullets reach the nearest
            // edge of its body. Measured centre to centre against the bare
            // range, shooters and ice enemies (which stop to fire at
            // SHOOTER_STOP_RANGE, and hold still through aim, burst and
            // cooldown) stood just out of it: autoshoot never fired at them
            // while they fired at you
            const pdx = (e.x + e.width / 2) - (player.x + player.width / 2);
            const pdy = (e.y + e.height / 2) - (player.y + player.height / 2);
            const pDistSq = pdx * pdx + pdy * pdy;
            const edge = Math.sqrt(pDistSq) - Math.min(e.width, e.height) / 2;

            if (edge > shot) continue;

            // 2. Check Light Visibility (Must be lit by any source)
            if (!this.lightingManager.isPointLit(e.x + e.width / 2, e.y + e.height / 2)) continue;

            // Sort by distance (nearest priority)
            if (pDistSq < minDst) {
                minDst = pDistSq;
                nearest = e;
            }
        }

        return nearest;
    }
}
