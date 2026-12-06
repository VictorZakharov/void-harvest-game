import { PARTICLE_LIFETIME } from './constants.js';

/**
 * A spark of a hit or a death burst: where it is and how it burns out. Its look is drawn by ParticleManager, which
 * draws every spark as one instance of a single instanced box (one draw for all of them).
 */
export class Particle {
    constructor(x, y, color, vx, vy, lifetime = PARTICLE_LIFETIME) {
        this.x = x;
        this.y = y;
        this.vx = vx;
        this.vy = vy;
        this.color = color;
        this.lifetime = lifetime;
        this.maxLifetime = lifetime;
        this.size = Math.random() * 3 + 2;
        this.spin = 0; // the box tumbles as it flies
        this.isSpark = true;
    }

    update() {
        this.x += this.vx;
        this.y += this.vy;
        this.vx *= 0.95;
        this.vy *= 0.95;
        this.lifetime--;
        this.spin += 0.1;
    }

    /** 1 when lit, 0 when burnt out */
    get life() {
        return this.lifetime / this.maxLifetime;
    }

    /** Sparks shrink as they burn out */
    get scale() {
        return (0.3 + this.life * 0.7) * this.size;
    }

    draw(ctx) {
        // Replaced by 3D
    }

    isDead() {
        return this.lifetime <= 0;
    }
}
