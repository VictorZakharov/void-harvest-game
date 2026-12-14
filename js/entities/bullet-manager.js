import { BulletInstancedRenderer } from './BulletInstancedRenderer.js';
import { Bullet } from './Bullet.js';
import { PARTICLE_COUNT_HIT, PLAYER_GUN_OFFSET, CANVAS_WIDTH, CANVAS_HEIGHT, ICE_SLOW_AMOUNT, ICE_SLOW_TIME } from '../constants.js';
import { vortexShotScale, vortexShotSpent } from '../balance.js';
import { EnemyInstancedAnimation } from './EnemyInstancedAnimation.js';
import { audio } from '../audio/index.js';
import { activeField } from '../world/obstacles.js';

/**
 * Manages all projectiles in the game, including player and enemy bullets.
 * Handles creation, updates, collision detection, and cleanup of bullets.
 */
export class BulletManager {
    /**
     * @param {THREE.Scene} scene - The Three.js scene to add bullet meshes to.
     * @param {Object} stats - The game stats object for tracking shots fired and damage.
     * @param {SpatialHash} spatialHash - Spatial hash for optimized collision detection.
     * @param {Object} callbacks - Dictionary of callback functions.
     * @param {Function} callbacks.createParticles - Function to spawn particles (x, y, color, count).
     * @param {Function} callbacks.createExplosion - Function to spawn explosion ring (x, y, color, radius).
     * @param {Function} callbacks.onGameOver - Function to trigger game over state.
     * @param {Function} callbacks.onCameraShake - Function to trigger camera shake (amount).
     * @param {Function} [callbacks.onEnemyDeath] - Optional callback when an enemy is killed by a bullet.
     * @param {Function} [callbacks.onEnemyHit] - Optional callback when an enemy is hit (enemy, damage).
     */
    constructor(scene, stats, spatialHash, callbacks) {
        this.scene = scene;
        this.stats = stats;
        this.spatialHash = spatialHash;
        this.callbacks = callbacks;
        this.bullets = [];
        // Draws every shot (1-2 draws a colour for any number of them)
        this.renderer = new BulletInstancedRenderer(scene);

        // Online co-op host: js/net records spawns/removals so peers can
        // replay bullets without a per-frame position stream
        this.onSpawn = null;
        this.onRemove = null;
    }

    _add(bullet) {
        this.bullets.push(bullet);
        if (this.onSpawn) this.onSpawn(bullet);
    }

    _removeAt(i) {
        const bullet = this.bullets[i];
        this.bullets.splice(i, 1);
        if (this.onRemove) this.onRemove(bullet);
    }

    /**
     * Creates bullets fired by the player.
     * Handles multishot, spread, and damage calculations based on player stats.
     * @param {Player} player - The player entity firing the bullets.
     */
    createPlayerBullets(player) {
        const bounds = player.getBounds();
        const gunOffsetX = PLAYER_GUN_OFFSET;
        const rightGunY = 10;
        const leftGunY = -10; // Mirror for left hand

        const cos = Math.cos(player.angle);
        const sin = Math.sin(player.angle);

        let effectiveDamage = player.damage;

        const createBulletAt = (angleOffset, sideOffset) => {
            const rotatedX = gunOffsetX * cos - sideOffset * sin;
            const rotatedY = gunOffsetX * sin + sideOffset * cos;

            const startX = bounds.centerX + rotatedX;
            const startY = bounds.centerY + rotatedY;

            const bullet = new Bullet(
                startX, startY, player.angle + angleOffset, player.bulletSpeed,
                effectiveDamage, true, player.piercing, player.range, null, false,
                {
                    freezeChance: player.freezeChance,
                    splashRadius: player.splashRadius,
                    splashDamageRatio: player.splashDamageRatio
                },
                player.color // Apply player's unique color to projectile
            );
            bullet.ownerId = player.id;
            this._add(bullet);
            this.stats.shotsFired++;
        };

        if (player.projectileCount === 1) {
            const spreadOffset = (Math.random() - 0.5) * 2 * player.currentSpread;
            createBulletAt(spreadOffset, rightGunY); // Always right hand for single shot
            player.currentSpread = Math.min(player.maxSpread, player.currentSpread + player.spreadPerShot);
        } else {
            const spreadStep = 0.15; // Slightly tighter spread per bullet since they are separated physically
            for (let i = 0; i < player.projectileCount; i++) {
                // Alternate sides: Even -> Right, Odd -> Left
                const isRight = (i % 2 === 0);
                const sideOffset = isRight ? rightGunY : leftGunY;

                const baseOffset = (i - (player.projectileCount - 1) / 2) * spreadStep;
                const jitter = (Math.random() - 0.5) * 2 * player.currentSpread;
                createBulletAt(baseOffset + jitter, sideOffset);
            }
            player.currentSpread = Math.min(player.maxSpread, player.currentSpread + player.spreadPerShot);
        }
        audio.sfx.shoot(player.projectileCount);
    }

    /**
     * Creates a bullet fired by an enemy towards a target.
     * @param {Enemy} enemy - The enemy entity firing the bullet.
     * @param {number} targetX - The X coordinate of the target.
     * @param {number} targetY - The Y coordinate of the target.
     */
    createEnemyBullet(enemy, targetX, targetY) {
        const bounds = enemy.getBounds();
        // Use enemy's current angle (which includes spread/jitter) for shooters
        // Fallback to targeting calculation for others or if angle isn't set
        let angle = enemy.angle;
        if (angle === undefined) {
            angle = Math.atan2(targetY - bounds.centerY, targetX - bounds.centerX);
        }

        let startX = bounds.centerX;
        let startY = bounds.centerY;

        if (enemy.type === 'shooter' || enemy.type === 'ice') {
            // Calculate exact Muzzle Position from Visual Model
            const muzzle = EnemyInstancedAnimation.getMuzzlePosition(enemy);
            startX = muzzle.x;
            startY = muzzle.z; // Game Z is 2D Y

            // Note: angle is already set correctly (straight or aimed)
            // We just updated the start point.

            // Recalculate angle from muzzle to target IF NOT DUMMY
            // Dummies should shoot straight ahead (controlled by their angle)
            if (!enemy.isDummy) {
                angle = Math.atan2(targetY - startY, targetX - startX);
            }

            // Apply spread to the bullet angle (Visuals only, does not rotate enemy body)
            const spread = 0.25; // Approx 14 degrees
            angle += (Math.random() - 0.5) * spread;
        }

        // Create Enemy Bullet
        const bullet = new Bullet(
            startX, startY, angle, 4, enemy.isDummy ? 0 : enemy.damage, false, 0, 600, enemy.type, enemy.isDummy,
            { forceFreeze: (enemy.type === 'ice') }
        );

        // Adjust for Bullet Center vs Top-Left
        // Bullet.js renders at x + width/2. We want center to be at startX.
        bullet.x -= bullet.width / 2;
        bullet.y -= bullet.height / 2;

        // Sync bullet visual height with gun muzzle height
        if (enemy.type === 'shooter' || enemy.type === 'ice') {
            const muzzle = EnemyInstancedAnimation.getMuzzlePosition(enemy);
            bullet.yHeight = muzzle.y;

            // Re-apply center correction using robust muzzle pos
            bullet.x = muzzle.x - bullet.width / 2;
            bullet.y = muzzle.z - bullet.height / 2;
        }

        this._add(bullet);
        audio.sfx.enemyShot(enemy.type, startX, startY);
    }

    /**
     * A player's shot strikes `enemy`: damage, freeze, splash, stats.
     * `hit` is the bullet, or (online) a hit a teammate's game judged,
     * carrying their damage, splash and the freeze they rolled.
     * @param {Enemy} enemy
     * @param {{damage:number, x:number, y:number, splashRadius?:number, splashDamageRatio?:number,
     *   forceFreeze?:boolean, freezeChance?:number, freeze?:boolean}} hit
     */
    applyPlayerHit(enemy, hit) {
        this.stats.shotsHit++;
        this.stats.damageDealt += hit.damage;
        if (enemy.takeDamage(hit.damage)) {
            if (this.callbacks.onEnemyDeath) this.callbacks.onEnemyDeath(enemy);
        } else {
            // Freeze: standard chance OR forced (a deflected ice shot)
            const freeze = hit.freeze !== undefined
                ? hit.freeze
                : (hit.forceFreeze || (hit.freezeChance > 0 && Math.random() < hit.freezeChance));
            if (freeze) {
                enemy.freeze(120); // 2 seconds at 60fps
                audio.sfx.freeze(enemy.x, enemy.y);
                this.callbacks.createParticles(enemy.x, enemy.y, '#00ffff', 15);
            } else {
                this.callbacks.createParticles(enemy.x, enemy.y, '#ffff00', PARTICLE_COUNT_HIT);
                audio.sfx.hit(enemy.x, enemy.y);
            }
        }

        // Splash Damage
        if (hit.splashRadius > 0) {
            const rangeSq = hit.splashRadius * hit.splashRadius;
            const splashDmg = hit.damage * hit.splashDamageRatio;

            // Visuals for explosion at impact point
            // Add slight jitter to separate simultaneous hits visually
            const ex = hit.x + (Math.random() - 0.5) * 15;
            const ey = hit.y + (Math.random() - 0.5) * 15;

            this.callbacks.createParticles(ex, ey, '#ff5500', 8);
            audio.sfx.explosion(ex, ey);
            if (this.callbacks.createExplosion) {
                this.callbacks.createExplosion(ex, ey, '#ff5500', hit.splashRadius);
            }

            // Optimize: Query enemies in splash radius
            const splashEnemies = this.spatialHash.query(
                ex - hit.splashRadius,
                ey - hit.splashRadius,
                hit.splashRadius * 2,
                hit.splashRadius * 2
            );

            for (const other of splashEnemies) {
                if (other === enemy || other.health <= 0) continue;

                const dx = other.x - enemy.x;
                const dy = other.y - enemy.y;
                if (dx * dx + dy * dy <= rangeSq) {
                    this.stats.damageDealt += splashDmg;
                    if (other.takeDamage(splashDmg) && this.callbacks.onEnemyDeath) {
                        this.callbacks.onEnemyDeath(other);
                    }
                    this.callbacks.createParticles(other.x, other.y, '#ff8800', 3);
                }
            }
        }

        if (this.callbacks.onEnemyHit) this.callbacks.onEnemyHit(enemy, hit.damage);
    }

    /** Whether an enemy shot strikes `player` from the front (the Deflect arc, 120°). */
    static isFrontalHit(player, bullet) {
        const incomingAngle = Math.atan2(bullet.vy, bullet.vx) + Math.PI;
        let diff = incomingAngle - player.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        return Math.abs(diff) <= Math.PI / 3;
    }

    /** Whether `player` deflects this enemy shot (Deflect skill, charges, frontal arc). */
    static canDeflect(player, bullet) {
        return !!(player.deflectUnlocked && player.deflectCharges > 0 && BulletManager.isFrontalHit(player, bullet));
    }

    /**
     * Deflect: turns the enemy shot into `player`'s own shot, aimed at the
     * nearest enemy in the 120° arc toward where it came from, however far away, and flies far enough to reach it.
     */
    deflectBullet(bullet, player) {
        player.deflectCharges--;

        const checkAngle = Math.atan2(bullet.vy, bullet.vx);
        const sourceAngle = checkAngle + Math.PI;
        const halfArc = (120 * Math.PI / 180) / 2;
        const deflectRange = Math.max(CANVAS_WIDTH, CANVAS_HEIGHT); // the whole arena
        const nearby = this.spatialHash.query(
            player.x - deflectRange,
            player.y - deflectRange,
            deflectRange * 2,
            deflectRange * 2
        );

        let nearest = null;
        let minDst = Infinity;
        for (const e of nearby) {
            if (e.health <= 0) continue;
            const dx = (e.x + 0.5 * e.width) - bullet.x;
            const dy = (e.y + 0.5 * e.height) - bullet.y;
            let angleDiff = Math.atan2(dy, dx) - sourceAngle;
            while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
            while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
            if (Math.abs(angleDiff) > halfArc) continue;
            const d2 = dx * dx + dy * dy;
            if (d2 < minDst) {
                minDst = d2;
                nearest = e;
            }
        }

        // Default: reflect straight back
        let targetAngle = sourceAngle;
        let reach = 0;
        if (nearest) {
            const bx = bullet.x + bullet.width / 2;
            const by = bullet.y + bullet.height / 2;
            const ex = nearest.x + nearest.width / 2;
            const ey = nearest.y + nearest.height / 2;
            targetAngle = Math.atan2(ey - by, ex - bx);
            reach = Math.hypot(ex - bx, ey - by) + nearest.width;
        }

        // Convert to a player bullet
        bullet.isPlayer = true;
        bullet.angle = targetAngle;
        bullet.speed *= 1.5;
        bullet.vx = Math.cos(targetAngle) * bullet.speed;
        bullet.vy = Math.sin(targetAngle) * bullet.speed;
        if (bullet.enemyType === 'ice') {
            bullet.damage = 0;
            bullet.forceFreeze = true;
        } else {
            bullet.damage = player.damage;
        }
        bullet.piercing = player.piercing;
        bullet.freezeChance = player.freezeChance;
        bullet.splashRadius = player.splashRadius;
        bullet.splashDamageRatio = player.splashDamageRatio;
        // Flies a full new range, and at least far enough to reach its target
        bullet.distanceTraveled = 0;
        bullet.maxDistance = Math.max(bullet.maxDistance, reach);

        // Online: peers drop the enemy shot and replay it as a player shot
        if (this.onRemove) this.onRemove(bullet);
        bullet.ownerId = player.id;
        bullet.color = player.color;
        if (this.onSpawn) this.onSpawn(bullet);

        this.callbacks.createParticles(bullet.x, bullet.y, '#00ffff', 5);
        audio.sfx.deflect(bullet.x, bullet.y);
    }

    /** An enemy shot strikes `player`: ice slows, others deal damage. */
    applyEnemyShot(bullet, player) {
        if (bullet.enemyType === 'ice') {
            // Ice bullets deal no damage, only slow stacks (DoT in Player.js); Armor level 3 shrugs them off
            if (!bullet.fromDummy && !player.iceImmune) {
                player.slowEffects.push({ amount: ICE_SLOW_AMOUNT, timer: ICE_SLOW_TIME });
                audio.sfx.playerHurt('ice');
            }
            this.callbacks.createParticles(player.x, player.y, '#66ccff', 8);
        } else {
            this.stats.damageReceived.bullet += bullet.damage;
            if (player.takeDamage(bullet.damage, bullet.enemyType || 'bullet')) {
                this.callbacks.onGameOver();
            }
            this.callbacks.createParticles(player.x, player.y, '#ff0000', PARTICLE_COUNT_HIT);
        }
    }

    /** Removes `bullet` (found by identity), telling the online host's listeners. */
    remove(bullet) {
        const i = this.bullets.indexOf(bullet);
        if (i >= 0) this._removeAt(i);
    }

    /**
     * Updates all active bullets and handles collision detection.
     * @param {Player} player - The player entity (for enemy bullet collisions).
     * @param {Enemy[]} enemies - List of active enemies (for player bullet collisions).
     * @param {number} [timeScale=1.0] - Global game time scale.
     * @param {boolean} [friendlyFire=false] - Whether player bullets can hurt players.
     */
    update(players, enemies, timeScale = 1.0, friendlyFire = false) {
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const bullet = this.bullets[i];

            // Polar Vortex level 3: an enemy shot hangs still inside the storm (any player's),
            // flies on once it is outside every storm, and fades after 4 s held
            const playerList = Array.isArray(players) ? players : [players];
            const currentScale = vortexShotScale(bullet, playerList, timeScale);

            const fromX = bullet.x, fromY = bullet.y;
            bullet.update(currentScale);

            if (bullet.isOutOfBounds() || vortexShotSpent(bullet)) {
                if (vortexShotSpent(bullet)) this.callbacks.createParticles(bullet.x, bullet.y, '#aaddff', 4);
                this._removeAt(i);
                continue;
            }

            // Rocks, pillars and trees stop shots, ours and theirs
            const field = activeField();
            const blocked = field && field.segmentHit(fromX, fromY, bullet.x, bullet.y);
            if (blocked) {
                this.callbacks.createParticles(blocked.x, blocked.y, bullet.isPlayer ? '#ffd27a' : '#ff8866', 4);
                this._removeAt(i);
                continue;
            }

            if (bullet.isPlayer) {
                // --- Friendly Fire Check ---
                // If enabled, check if bullet hits OTHER players
                if (friendlyFire) {
                    let hitTeammate = false;
                    const playerList = Array.isArray(players) ? players : [players];
                    for (const p of playerList) {
                        // Standard Friendly Fire: Check collision against all active players.
                        // This allows PvP testing and simulates dangerous combat environments.

                        // Check collision
                        if (p.health > 0 && !p.isDowned) {
                            // Simple box/circle check
                            // Bullet is center x,y
                            const dx = bullet.x - (p.x + p.width / 2);
                            const dy = bullet.y - (p.y + p.height / 2);
                            const distSq = dx * dx + dy * dy;
                            const hitRad = (p.width / 2) + 5; // Player radius approx


                            if (distSq < hitRad * hitRad) {
                                // Hit Player!
                                p.takeDamage(bullet.damage, 'friendly');
                                this.callbacks.createParticles(p.x + p.width / 2, p.y + p.height / 2, '#ff0000', 5);

                                // Destroy Bullet
                                this._removeAt(i);
                                hitTeammate = true;
                                break;
                            }
                        }
                    }
                    // the bullet is gone: test it against no enemy (a hit there would remove another bullet at i)
                    if (hitTeammate) continue;
                } // End Friendly Fire


                // Optimize: Query only nearby enemies using Spatial Hash
                const nearbyEnemies = this.spatialHash.query(bullet.x, bullet.y, bullet.width || 8, bullet.height || 8);

                for (const enemy of nearbyEnemies) {
                    if (enemy.health > 0 && !bullet.hitEnemies.has(enemy) && bullet.collidesWith(enemy)) {
                        bullet.hitEnemies.add(enemy);

                        // Online host: a teammate's shot is only a picture
                        // here; their own game judges it and sends the hit
                        if (!bullet.cosmetic) this.applyPlayerHit(enemy, bullet);

                        if (bullet.onHit()) {
                            this._removeAt(i);
                            break; // Stop checking enemies for this bullet
                        }
                    }
                }
            } else {
                // Enemy bullet
                for (const player of playerList) {
                    // Skip downed or dead players - bullets pass through them
                    if (player.isDowned || player.health <= 0) continue;
                    // Online host: a teammate's own game judges the shots at them
                    if (player.netRemote) continue;

                    if (bullet.collidesWith(player)) {
                        // Deflect: frontal hits with charges left come back as player shots
                        if (BulletManager.canDeflect(player, bullet)) {
                            this.deflectBullet(bullet, player);
                            break;
                        }
                        this.applyEnemyShot(bullet, player);
                        this._removeAt(i);
                        this.callbacks.onCameraShake(8);
                        break;
                    }
                }
            }
        }
    }

    /**
     * Updates the visual mesh positions of all bullets to match their logical state.
     * Should be called in the render loop.
     */
    updateMeshes() {
        this.renderer.update(this.bullets);
    }

    /**
     * Removes all bullets from the scene and clears the internal list.
     * Useful for game resets or restarting.
     */
    clear() {
        this.bullets.length = 0;
        this.renderer.clear();
    }
}
