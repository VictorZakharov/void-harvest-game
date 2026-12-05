import { PLAYER_GUN_OFFSET } from '../constants.js';
import { visibilityAt } from '../visibility.js';

/** How far past the range the candidate search reaches: half the largest enemy, with room to spare. */
const REACH_PAD = 64;

export class TargetingSystem {
    /**
     * @param {SpatialHash} spatialHash the enemies, by place
     * @param {() => {x: number, z: number, r: number}[]} lights the lights
     *   enemies show in on this screen (visibility.js lightSources): your
     *   cursor light and every teammate's. Autoshoot fires at what you see,
     *   so it must ask the same lights the enemies are drawn by.
     */
    constructor(spatialHash, lights) {
        this.spatialHash = spatialHash;
        this.lights = lights;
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
        let lights = null; // asked once, for the first enemy in reach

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

            // 2. Check Light Visibility: shown on this screen, in any light.
            // (Only your own cursor light counted before: online, an enemy
            // lit by a teammate beside you was drawn but never fired at,
            // while autoshoot went for a farther one in your own light.)
            if (!lights) lights = this.lights();
            if (visibilityAt(lights, e.x + e.width / 2, e.y + e.height / 2) <= 0) continue;

            // Sort by distance (nearest priority)
            if (pDistSq < minDst) {
                minDst = pDistSq;
                nearest = e;
            }
        }

        return nearest;
    }
}
