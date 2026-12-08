import * as THREE from 'three';
import { Particle } from '../particles.js';
import { ExplosionRing } from './ExplosionRing.js';
import { groundH } from '../world/terrain.js';

/** Sparks the pool holds at first; it doubles when a burst needs more */
const SPARKS_AT_FIRST = 1024;

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _color = new THREE.Color();
/** Each spark colour parsed once: '#ff0000' -> THREE.Color */
const COLORS = new Map();
const colorOf = (c) => {
    let v = COLORS.get(c);
    if (!v) COLORS.set(c, v = new THREE.Color(c));
    return v;
};

/**
 * The sparks' look: one box, glowing (additive, HDR-bright so they feed the bloom pass). Each spark's colour is its
 * instance colour, dimmed as it burns out: with additive blending a colour times its life adds the same light as
 * the colour at that opacity, which is how they faded when each spark was a mesh of its own.
 */
export function sparkMaterial(extra = {}) {
    return new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        ...extra
    });
}

const _flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

/**
 * Manages visual particle effects in the game.
 * Handles creation, updates, and cleanup of particles.
 *
 * Every spark is an instance of one instanced box, and every explosion ring of one instanced ring: 2 draws for them
 * all. Each was a mesh with its own material, made and freed by the hundred a second once a late run's swarm meets
 * multishot, pierce and explosive shots: 400-1000+ draws and a material's upload each, growing with the run.
 */
export class ParticleManager {
    /**
     * @param {THREE.Scene} scene - The Three.js scene.
     */
    constructor(scene) {
        this.scene = scene;
        this.particles = []; // sparks and explosion rings
        this.geometry = new THREE.BoxGeometry(1, 1, 1);
        this.material = sparkMaterial();
        this.sparks = this.makePool(SPARKS_AT_FIRST);
        // Explosion rings: flat on the ground, inner radius 0.1 and outer 0.5 at scale 1 (scaled to the radius)
        this.ringGeometry = new THREE.RingGeometry(0.1, 0.5, 32);
        this.ringMaterial = sparkMaterial({ side: THREE.DoubleSide });
        this.rings = this.makePool(64, this.ringGeometry, this.ringMaterial, 'explosion-rings');
    }

    /** An instanced pool (sparks, or rings): in the scene from the start, so the run's warm-up compiles it */
    makePool(size, geometry = this.geometry, material = this.material, name = 'sparks') {
        const mesh = new THREE.InstancedMesh(geometry, material, size);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        // Instance colour from the start: three adds it at the first setColorAt, which changes the program
        mesh.setColorAt(0, _color.setRGB(1, 1, 1));
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; // its bounds are the box's: the sparks are map-wide
        mesh.count = 0;
        mesh.visible = false;       // an empty pool would still draw
        mesh.name = name;
        this.scene.add(mesh);
        return mesh;
    }

    /**
     * Creates a burst of particles at a specific location.
     * @param {number} x - The X coordinate.
     * @param {number} y - The Y coordinate.
     * @param {string} color - Hex color string.
     * @param {number} count - Number of particles to spawn.
     */
    create(x, y, color, count) {
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = Math.random() * 3 + 1;
            this.particles.push(new Particle(
                x, y, color,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed
            ));
        }
    }

    /**
     * Creates an expanding ring effect for explosions.
     * @param {number} x - X coordinate
     * @param {number} y - Y coordinate
     * @param {string} color - Hex color
     * @param {number} radius - Max radius of explosion
     */
    createExplosion(x, y, color, radius) {
        this.particles.push(new ExplosionRing(x, y, color, radius));
    }

    /**
     * Updates all active particles and removes dead ones, then places the sparks' instances.
     */
    update() {
        // Dead ones out in one pass: a splice each was quadratic, and an unlimited-pierce splash build
        // makes thousands of sparks a second
        const list = this.particles;
        let keep = 0;
        for (let i = 0; i < list.length; i++) {
            const p = list[i];
            p.update();
            if (!p.isDead()) list[keep++] = p;
        }
        list.length = keep;
        this.drawSparks();
        this.drawRings();
    }

    /** The pool in `key` grown to hold n (a bigger one with the same geometry and material: no new program) */
    fit(key, n) {
        const mesh = this[key];
        if (n <= mesh.instanceMatrix.count) return mesh;
        let size = mesh.instanceMatrix.count;
        while (size < n) size *= 2;
        this.scene.remove(mesh);
        mesh.dispose();
        this[key] = this.makePool(size, mesh.geometry, mesh.material, mesh.name);
        return this[key];
    }

    /** Shows the first n instances of a pool (an empty one is hidden: it would still draw) */
    show(mesh, n) {
        mesh.count = n;
        mesh.visible = n > 0;
        if (n > 0) {
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor.needsUpdate = true;
        }
    }

    drawRings() {
        let n = 0;
        for (const p of this.particles) if (p.isRing) n++;
        const mesh = this.fit('rings', n);
        let i = 0;
        for (const p of this.particles) {
            if (!p.isRing) continue;
            _pos.set(p.x, 6 + groundH(p.x, p.y), p.y); // slightly higher than the sparks (over the plains' swells)
            const s = p.radius * 2;
            mesh.setMatrixAt(i, _matrix.compose(_pos, _flat, _scale.set(s, s, 1)));
            mesh.setColorAt(i, _color.copy(colorOf(p.color)).multiplyScalar(Math.max(0, p.opacity)));
            i++;
        }
        this.show(mesh, i);
    }

    drawSparks() {
        let n = 0;
        for (const p of this.particles) if (p.isSpark) n++;
        const mesh = this.fit('sparks', n);
        let i = 0;
        for (const p of this.particles) {
            if (!p.isSpark) continue;
            // hovers a little above the ground, flickering in height as it always did
            _pos.set(p.x, 5 + Math.random() * 2 + groundH(p.x, p.y), p.y);
            _quat.setFromEuler(_euler.set(p.spin, p.spin, 0));
            const s = p.scale;
            _matrix.compose(_pos, _quat, _scale.set(s, s, s));
            mesh.setMatrixAt(i, _matrix);
            mesh.setColorAt(i, _color.copy(colorOf(p.color)).multiplyScalar(Math.max(0, p.life)));
            i++;
        }
        this.show(mesh, i);
    }

    /**
     * Clears all particles from the scene.
     */
    clear() {
        this.particles.length = 0;
        this.show(this.sparks, 0);
        this.show(this.rings, 0);
    }
}
