import { POLAR_VORTEX_RADIUS, ENEMY_DEATH_TOTAL_FRAMES } from '../constants.js';

export class EnemyManager {
    constructor(game) {
        this.game = game;
    }

    /**
     * Updates all enemies: movement, shooting, collision with player effects.
     * @param {number} effectiveScale - Time scale factor for movement
     * @param {Object} playerBounds - Cached bounds of the primary player (or relevant target)
     * @param {number} speedMod - Global speed modifier (e.g. from weather)
     */
    update(effectiveScale, playerBounds, speedMod) {
        const game = this.game;
        const enemies = game.enemies;
        const players = game.players;
        // Online peer: enemies move here too (from the host's spawns and
        // corrections), but only the host's enemies shoot
        const mirror = !!(game.net && !game.net.isHost);

        for (let i = enemies.length - 1; i >= 0; i--) {
            const enemy = enemies[i];

            // Dying enemies are inert corpses: tick the death animation,
            // remove once it completes, skip all AI.
            if (enemy.isDying) {
                enemy.deathTime += effectiveScale;
                if (enemy.deathTime >= ENEMY_DEATH_TOTAL_FRAMES) {
                    enemy.dispose(game.scene);
                    enemies.splice(i, 1);
                }
                continue;
            }

            // Player death sequence: live enemies freeze in place (no
            // movement, no shooting) while corpses above still animate out.
            // Velocity must be zeroed too — the instanced renderer keys the
            // walk-cycle animation off vx/vy, so stale values would leave
            // enemies walking in place.
            if (game.gameOverPending) {
                enemy.vx = 0;
                enemy.vy = 0;
                continue;
            }

            let currentSpeedMod = speedMod;

            // Stasis / Polar Vortex Logic (online: every player's vortex counts,
            // the first one an enemy stands in applies)
            const vortexPlayers = game.net ? players : [game.player];
            for (const vp of vortexPlayers) {
                if (!vp.stasisUnlocked) continue;
                if (game.net && (vp.isDowned || vp.health <= 0)) continue;
                const dx = (enemy.x + enemy.width / 2) - (vp.x + vp.width / 2);
                const dy = (enemy.y + enemy.height / 2) - (vp.y + vp.height / 2);
                const dist = Math.sqrt(dx * dx + dy * dy);

                // Use defined radius or fallback constant. 
                const effectiveRadius = (vp.stasisRadius || POLAR_VORTEX_RADIUS) + (enemy.width / 2);

                if (dist < effectiveRadius) {
                    currentSpeedMod *= (1 - vp.stasisSlow);
                    break;
                }
            }

            // Update Enemy Entity (Logic + Animation State)
            enemy.update(players, currentSpeedMod, effectiveScale);

            // canShoot() also advances the shooter's burst, so call it on peers too
            if (enemy.canShoot() && !mirror) {
                // Find nearest valid target (ignoring downed players)
                // Defaults to playerBounds (Primary Player) if no better target found to keep logic safe
                let targetX = playerBounds.centerX;
                let targetY = playerBounds.centerY;
                let minDistSq = Infinity;

                for (const p of players) {
                    if (p.health > 0 && !p.isDowned) {
                        const dx = p.x - enemy.x;
                        const dy = p.y - enemy.y;
                        const dSq = dx * dx + dy * dy;
                        if (dSq < minDistSq) {
                            minDistSq = dSq;
                            const pB = p.getBounds();
                            targetX = pB.centerX;
                            targetY = pB.centerY;
                        }
                    }
                }

                // Fire Bullet
                game.bulletManager.createEnemyBullet(enemy, targetX, targetY);
            }
        }
    }
}
