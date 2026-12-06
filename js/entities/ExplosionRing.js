/**
 * An explosion's ring: it grows to its radius and fades. ParticleManager draws every ring as one instance of a
 * single instanced ring (with additive blending, its colour times its opacity adds the same light the colour at that
 * opacity did).
 */
export class ExplosionRing {
    constructor(x, y, color, maxRadius, duration = 20) {
        this.x = x;
        this.y = y;
        this.color = color;
        this.maxRadius = maxRadius;
        this.duration = duration;
        this.timer = 0;
        this.isRing = true;
        this.radius = 0;
        this.opacity = 0.8;
    }

    update() {
        this.timer++;
        const progress = this.timer / this.duration;
        const easeOut = 1 - Math.pow(1 - progress, 3); // Cubic ease out
        this.radius = this.maxRadius * easeOut;
        // Fade out
        this.opacity = 0.8 * (1 - progress);
    }

    isDead() {
        return this.timer >= this.duration;
    }
}
