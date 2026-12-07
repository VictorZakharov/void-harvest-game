import {
    XP_ITEM_BASE_VALUE,
    SHOOTER_STOP_RANGE
} from '../constants.js';
import { SpriteGenerator } from '../sprites.js';
import { Entity } from './Entity.js';
import { activeField, QUICKSAND_SLOW } from '../world/obstacles.js';

/**
 * Represents an enemy entity with AI, stats, and movement logic.
 * Rendering is delegated to the EnemyVisuals component.
 */
export class Enemy extends Entity {
    constructor(x, y, type) {
        super(x, y, 32, 32);
        this.type = type;

        // Set stats based on type
        switch (type) {
            case 'basic':
                this.maxHealth = 30;
                this.speed = 1.5;
                this.damage = 10;
                this.xpValue = 1;
                this.soulsValue = 0;
                this.width = this.height = 32;
                break;
            case 'fast':
                this.maxHealth = 15;
                this.speed = 2.7; // Reduced from 3 to 0.9x
                this.damage = 5;
                this.xpValue = 2;
                this.soulsValue = 0;
                this.width = this.height = 28;
                break;
            case 'tank':
                this.maxHealth = 100;
                this.speed = 0.8;
                this.damage = 20;
                this.xpValue = 5;
                this.soulsValue = 1;
                this.width = this.height = 40;
                break;
            case 'shooter':
                this.maxHealth = 20;
                this.speed = 1;
                this.damage = 5;
                this.xpValue = 3;
                this.soulsValue = 0;
                this.shootTimer = 0;
                this.shootRate = 240; // Reduced from 120 (2x slower)
                this.width = this.height = 32;
                break;
            case 'ice':
                this.maxHealth = 25;
                this.speed = 0.9;
                this.damage = 5;
                this.xpValue = XP_ITEM_BASE_VALUE;
                this.soulsValue = 0;
                this.shootTimer = 0;
                this.shootRate = 180;
                this.width = this.height = 32;
                this.slowAmount = 0.25;
                this.slowDuration = 120;
                break;
        }

        this.sprite = SpriteGenerator.createEnemySprite(type, this.width);
        this.health = this.maxHealth;
        this.angle = 0;

        // Freeze effect state
        this.frozen = false;
        this.freezeTimer = 0;

        // Knockback handling state
        this.knockbackVy = 0;
        this.knockbackTimer = 0;

        // Death animation state (corpse topples, lies still, fades out)
        this.isDying = false;
        this.deathTime = 0;
        this.fallDirX = 0;
        this.fallDirZ = 0;
    }

    /**
     * Puts the enemy into its dying state: it stops acting, topples over,
     * and is removed by EnemyManager once the death animation completes.
     * @returns {boolean} False if the enemy was already dying.
     */
    startDeath() {
        if (this.isDying) return false;
        this.isDying = true;
        this.health = 0;
        this.deathTime = 0;
        this.frozen = false;
        this.vx = 0;
        this.vy = 0;

        // Fall mostly backward (away from facing) with some randomness
        const fallAngle = this.angle + Math.PI + (Math.random() - 0.5) * 1.2;
        this.fallDirX = Math.cos(fallAngle);
        this.fallDirZ = Math.sin(fallAngle);
        return true;
    }

    /**
     * Compatibility getter for external access to the 3D mesh.
     */


    /**
     * Updates enemy AI, movement, and logic.
     * @param {number} playerX - Player's X position.
     * @param {number} playerY - Player's Y position.
     * @param {number} speedModifier - Multiplier for movement speed.
     * @param {number} [timeScale=1.0] - Global game time scale.
     */
    /** Pushes this enemy out of any biome obstacle it walked or was knocked into. */
    collideObstacles() {
        const field = activeField();
        if (!field) return;
        const half = this.width / 2;
        const r = field.resolveCircle(this.x + half, this.y + this.height / 2, half * 0.85);
        if (r.hit) {
            this.x = r.x - half;
            this.y = r.y - this.height / 2;
        }
    }

    update(players, speedModifier = 1, timeScale = 1.0) {
        // Update freeze timer
        if (this.freezeTimer > 0) {
            this.freezeTimer -= timeScale;
            if (this.freezeTimer <= 0) {
                this.frozen = false;
                this.freezeTimer = 0;
            }
        }

        // Skip movement if frozen
        if (this.frozen) {
            return;
        }

        // Find nearest player
        let targetX = this.x;
        let targetY = this.y;
        let minDistSq = Infinity;
        let hasTarget = false;

        // Ensure players is an array (fallback compatibility)
        const playerList = Array.isArray(players) ? players : [players];

        for (const p of playerList) {
            // Skip dead/downed players
            if (p.health <= 0 || p.isDowned) continue;

            const dx = p.x - this.x;
            const dy = p.y - this.y;
            const dSq = dx * dx + dy * dy;

            if (dSq < minDistSq) {
                minDistSq = dSq;
                targetX = p.x;
                targetY = p.y;
                hasTarget = true;
            }
        }

        // If no active players found, maybe target the first one just to have a direction
        if (!hasTarget && playerList.length > 0) {
            targetX = playerList[0].x;
            targetY = playerList[0].y;
        }

        // Move towards target
        const dx = targetX - this.x;
        const dy = targetY - this.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        // Calculate angle
        if (!this.isDummy) {
            // Face towards player (moving round an obstacle turns it the way it walks, below)
            this.prevAngle = this.angle;
            this.angle = Math.atan2(dy, dx);
        }

        // Movement logic
        // Default to moving (unless dummy)
        let allowedToMove = !this.isDummy;

        // Shooter logic overrides movement
        if ((this.type === 'shooter' || this.type === 'ice') && this.shooterState !== undefined && this.shooterState !== 0) {
            allowedToMove = false;
        }

        if (dist > 0 && allowedToMove) {
            let currentSpeed = this.speed * speedModifier;
            let ux = dx / dist;
            let uy = dy / dist;
            // Biome obstacles: walk round what's in the way, wade through quicksand
            const field = activeField();
            if (field) {
                const cx = this.x + this.width / 2;
                const cy = this.y + this.height / 2;
                if (field.zoneAt(cx, cy) === 'quicksand') currentSpeed *= QUICKSAND_SLOW;
                const turn = field.steer(cx, cy, ux, uy, this.width / 2, dist);
                ux = turn.dx;
                uy = turn.dy;
            }
            this.vx = ux * currentSpeed;
            this.vy = uy * currentSpeed;
            // Face the way it walks (round an obstacle that isn't toward the player behind it: it read as
            // sliding sideways), turned toward it a little a tick, so a steer flicking either way or ending
            // doesn't snap the body round. Straight at the player it is the player's direction, as before.
            if (!this.isDummy) {
                const want = Math.atan2(uy, ux);
                let diff = want - this.prevAngle;
                diff = Math.atan2(Math.sin(diff), Math.cos(diff));
                const step = 0.07 * timeScale; // ~10 rad/s at 144 ticks a second
                this.angle = this.prevAngle + Math.max(-step, Math.min(step, diff));
            }
        } else {
            // Stop if too close, not allowed, or is dummy
            if (this.isDummy) {
                this.vx = 0;
                this.vy = 0;
            } else if (allowedToMove) {
                // Just resetting vx/vy if we shouldn't move
            }
        }

        // Apply knockback if active
        if (this.knockbackTimer > 0) {
            this.knockbackTimer -= timeScale;
            this.knockbackVx *= 0.9;
            this.knockbackVy *= 0.9;

            // Apply time-scaled knockback movement
            this.x += this.knockbackVx * timeScale;
            this.y += this.knockbackVy * timeScale;
            this.collideObstacles();
            return;
        }

        // Apply movement scaled by DT (timeScale)
        // vx/vy are speed * modifiers, so they represent "pixels per frame at 144fps" scaling
        this.x += this.vx * timeScale;
        this.y += this.vy * timeScale;
        this.collideObstacles();

        // Shooter and ice enemy logic
        // States: 
        // 0: Moving/Approaching (Default)
        // 1: Aiming (Stopped, Kneeling, Waiting)
        // 2: Shooting (Burst)
        // 3: Cooldown (Waiting to Aim again)

        if (this.type === 'shooter' || this.type === 'ice') {
            // Initialize state if missing
            if (this.shooterState === undefined) {
                this.shooterState = 0; // 0=Move, 1=Aim, 2=Shoot, 3=Cooldown
                this.stateTimer = 0;
                this.burstCount = 0;
                this.isKneeling = false;
            }

            // Dist check logic
            // Dummies always in range to ensure they fire
            const inRange = this.isDummy || (dist <= SHOOTER_STOP_RANGE);

            switch (this.shooterState) {
                case 0: // MOVING
                    if (inRange) {
                        this.shooterState = 1; // Start Aiming
                        this.stateTimer = 60; // 1 second aim time
                        this.isKneeling = true;
                        if (!this.isDummy) {
                            this.vx = 0;
                            this.vy = 0;
                        }
                    }
                    // Movement logic is handled above by general update if not handled here
                    // But we need to ensure we don't move if we just switched to Aiming
                    if (this.shooterState !== 0) {
                        this.vx = 0;
                        this.vy = 0;
                    }
                    else if (inRange) {
                        // Fallback safety, though the if(inRange) above should catch it
                        this.vx = 0;
                        this.vy = 0;
                    }
                    break;

                case 1: // AIMING
                    this.vx = 0;
                    this.vy = 0;
                    this.isKneeling = true;
                    this.stateTimer -= timeScale;

                    if (!inRange) {
                        // Player ran away, resume chase
                        this.shooterState = 0;
                        this.isKneeling = false;
                    } else if (this.stateTimer <= 0) {
                        // Aim finished, start shooting
                        this.shooterState = 2; // Shooting
                        this.burstCount = 0;
                        this.stateTimer = 0; // Ready to shoot immediately
                    }
                    break;

                case 2: // SHOOTING
                    this.vx = 0;
                    this.vy = 0;
                    this.isKneeling = true;
                    this.stateTimer -= timeScale;

                    // Shooting logic is handled in canShoot(), this state just manages the burst flow
                    // Validate shooting state before firing.
                    if (this.burstCount >= 3) {
                        this.shooterState = 3; // Cooldown
                        this.stateTimer = this.shootRate;
                    }
                    break;

                case 3: // COOLDOWN
                    this.vx = 0;
                    this.vy = 0;
                    this.isKneeling = true; // Stay kneeling in cooldown? Or stand up? 
                    // "kneel... aim... shoot... kneel happens instantly"
                    // If they stay in range, keeping them kneeling makes sense.

                    this.stateTimer -= timeScale;
                    if (!inRange) {
                        this.shooterState = 0;
                        this.isKneeling = false;
                    } else if (this.stateTimer <= 0) {
                        this.shooterState = 1; // Back to Aiming
                        this.stateTimer = 60;
                    }
                    break;
            }
        }
    }

    /**
     * Checks if the enemy is ready to fire a projectile.
     * @returns {boolean}
     */
    canShoot() {
        if (this.type === 'shooter' || this.type === 'ice') {
            if (this.shooterState === 2 && this.stateTimer <= 0) {
                this.burstCount++;
                this.stateTimer = 18; // Slow down burst (approx 0.3s between shots)

                return true;
            }
            return false;
        }
        return false;
    }

    /**
     * Applies damage to the enemy.
     * @param {number} amount - Amount of damage to apply.
     * @returns {boolean} True if the enemy has died.
     */
    takeDamage(amount) {
        this.health -= amount;
        return this.health <= 0;
    }

    /**
     * Triggers a knockback effect on the enemy.
     * @param {number} vx - Velocity X component of knockback.
     * @param {number} vy - Velocity Y component of knockback.
     * @param {number} duration - Frames of knockback duration.
     */
    applyKnockback(vx, vy, duration = 10) {
        this.knockbackVx = vx;
        this.knockbackVy = vy;
        this.knockbackTimer = duration;
    }

    /**
     * Freezes the enemy in place.
     * @param {number} duration - Frames to stay frozen.
     */
    freeze(duration = 120) {
        this.frozen = true;
        this.freezeTimer = Math.max(this.freezeTimer, duration);
    }

    dispose(scene) {
        // Visuals are now handled by EnemyInstancedRenderer and HealthBarSystem
    }
}
