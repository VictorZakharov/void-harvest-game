import * as THREE from 'three';
import {
    CANVAS_WIDTH, CANVAS_HEIGHT,
    BULLET_BASE_RANGE, BULLET_SIZE
} from '../constants.js';
import { SpriteGenerator } from '../sprites.js';
import { Entity } from './Entity.js';

export class Bullet extends Entity {
    constructor(x, y, angle, speed, damage, isPlayer = true, piercing = 0, range = BULLET_BASE_RANGE, enemyType = null, fromDummy = false, stats = {}, color = null) {
        const bulletSize = BULLET_SIZE * 2; // Convert to sprite size
        super(x, y, bulletSize, bulletSize);
        this.angle = angle;
        this.speed = speed;
        this.damage = damage;
        this.isPlayer = isPlayer;
        this.color = color; // Optional color override for visual distinction
        this.piercing = piercing;
        this.maxPiercing = piercing;
        this.distanceTraveled = 0;
        this.maxDistance = range;
        this.enemyType = enemyType; // Store enemy type for ice bullets
        this.fromDummy = fromDummy; // Flag for dummy bullets
        this.yHeight = isPlayer ? 20 : 42; // Higher spawn for enemies to match visual gun height
        this.sprite = SpriteGenerator.createBulletSprite(
            isPlayer ? 'player' : (enemyType === 'ice' ? 'ice' : 'enemy')
        );
        this.hitEnemies = new Set(); // Track which enemies this bullet has already hit

        // Store Player Stats on Bullet
        this.freezeChance = stats.freezeChance || 0;
        this.splashRadius = stats.splashRadius || 0;
        this.splashDamageRatio = stats.splashDamageRatio || 0;
        this.forceFreeze = stats.forceFreeze || false;

        this.vx = Math.cos(angle) * speed;
        this.vy = Math.sin(angle) * speed;

        // How it is drawn: BulletInstancedRenderer draws every shot of a colour together
        let look = this.isPlayer ? '#ffff00' : (this.enemyType === 'ice' ? '#66ccff' : '#ff0000');
        if (this.isPlayer && this.color) look = this.color; // a player's own colour
        this.look = look;
    }

    update(timeScale = 1.0) {
        this.x += this.vx * timeScale;
        this.y += this.vy * timeScale;
        this.distanceTraveled += this.speed * timeScale;
    }

    isOutOfBounds() {
        return this.x < -50 || this.x > CANVAS_WIDTH + 50 ||
            this.y < -50 || this.y > CANVAS_HEIGHT + 50 ||
            this.distanceTraveled > this.maxDistance;
    }

    onHit() {
        this.piercing--;
        return this.piercing < 0;
    }

    draw(ctx) {
        // Replaced by 3D
    }

    /**
     * The tracer's and (a player's shot) the floor glow's materials for a colour, made once a colour. A tracer is a
     * long thin box, HDR-bright (toneMapped:false) so the bloom pass makes it glow; a player's shot also lights the
     * floor under it with a glow plane.
     * @returns {{ tracer: THREE.Material, glow: THREE.Material|null }}
     */
    static materialsFor(colorStr, isPlayer) {
        if (!Bullet.geometry) {
            // Tracer Geometry: Long thin box. Length 40, Width 2, Height 2.
            Bullet.geometry = new THREE.BoxGeometry(40, 2, 2);
            // Floor Glow Geometry: Horizontal plane
            Bullet.glowGeometry = new THREE.PlaneGeometry(1, 1);
            Bullet.materials = {};
            Bullet.glowMaterials = {};
        }
        const colorHex = new THREE.Color(colorStr).getHex();
        if (!Bullet.materials[colorStr]) {
            Bullet.materials[colorStr] = new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 1.0,
                blending: THREE.NormalBlending,
                toneMapped: false
            });
        }
        if (isPlayer && !Bullet.glowMaterials[colorStr]) {
            const map = SpriteGenerator.createGradientTexture(64, colorStr);
            Bullet.glowMaterials[colorStr] = new THREE.MeshBasicMaterial({
                map: new THREE.CanvasTexture(map),
                color: colorHex,
                transparent: true,
                opacity: 0.6,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                toneMapped: false
            });
        }
        return { tracer: Bullet.materials[colorStr], glow: isPlayer ? Bullet.glowMaterials[colorStr] : null };
    }

    /** Drawn by BulletInstancedRenderer from x, y, yHeight and angle */
    updateMesh() {}
}
