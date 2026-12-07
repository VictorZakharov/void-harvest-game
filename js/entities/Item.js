import * as THREE from 'three';
import {
    ITEM_MAGNET_BASE_RANGE, ITEM_MOVE_SPEED,
    CANVAS_WIDTH, CANVAS_HEIGHT
} from '../constants.js';
import { SpriteGenerator } from '../sprites.js';
import { Entity } from './Entity.js';
import { activeField } from '../world/obstacles.js';
import { groundH } from '../world/terrain.js';

// Geometries are shared across all items of a type (positions/scales are per-mesh).
let heartGeometryCache = null;
export function getHeartGeometry() {
    if (heartGeometryCache) return heartGeometryCache;

    // Classic bezier heart outline (drawn tip-up in shape space, flipped below)
    const shape = new THREE.Shape();
    shape.moveTo(5, 5);
    shape.bezierCurveTo(5, 5, 4, 0, 0, 0);
    shape.bezierCurveTo(-6, 0, -6, 7, -6, 7);
    shape.bezierCurveTo(-6, 11, -3, 15.4, 5, 19);
    shape.bezierCurveTo(12, 15.4, 16, 11, 16, 7);
    shape.bezierCurveTo(16, 7, 16, 0, 10, 0);
    shape.bezierCurveTo(7, 0, 5, 5, 5, 5);

    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: 5,
        bevelEnabled: true,
        bevelThickness: 1.5,
        bevelSize: 1.5,
        bevelSegments: 2,
        curveSegments: 12
    });
    geometry.rotateZ(Math.PI); // lobes up, tip down
    geometry.center();
    geometry.scale(1.1, 1.1, 1.1);

    heartGeometryCache = geometry;
    return geometry;
}

let essenceCoreGeometryCache = null;
export function getEssenceCoreGeometry() {
    if (!essenceCoreGeometryCache) {
        essenceCoreGeometryCache = new THREE.IcosahedronGeometry(7, 1);
    }
    return essenceCoreGeometryCache;
}

let pyramidGeometryCache = null;
/** The weapon pickup: a cone with 3 sides (a pyramid) */
export function getPyramidGeometry() {
    if (!pyramidGeometryCache) pyramidGeometryCache = new THREE.ConeGeometry(12 * 1.6, 12 * 2.4, 3);
    return pyramidGeometryCache;
}

// Lightning arcs radiating from the essence core
export const ARC_COUNT = 5;         // simultaneous bolts per essence
const ARC_SEGMENTS = 5;      // jagged segments per bolt
export const ARC_FLOATS = ARC_COUNT * ARC_SEGMENTS * 2 * 3; // line-segment pairs * xyz

/**
 * A pickup on the ground: an XP essence, a health heart or a weapon. Its logic (toss, magnet, discovery) and its
 * pose; ItemManager's ItemInstancedRenderer draws every pickup together from that pose (a handful of draws for any
 * number of them), as the enemies are drawn.
 */
export class Item extends Entity {
    constructor(x, y, type) {
        super(x, y, 12, 12);
        this.type = type;
        this.sprite = SpriteGenerator.createItemSprite(type);
        this.magnetRange = ITEM_MAGNET_BASE_RANGE;
        this.magnetSpeed = ITEM_MOVE_SPEED;

        // Toss physics (item flies out of a dying enemy, arcs, then settles)
        this.tossVx = 0;
        this.tossVy = 0;
        this.tossTimer = 0;
        this.tossDuration = 0;

        // Illumination Memory: once lit, a pickup glows (and an essence crackles) from then on
        this.isDiscovered = false;
        // Determine color based on type to store properly
        switch (this.type) {
            case 'xp': this.color = 0x00ff00; break;
            case 'health': this.color = 0xff0000; break;
            case 'weapon': this.color = 0x0088ff; break;
            default: this.color = 0xffffff;
        }

        // The pose drawn (updateMesh): where, turned how, how big, and an essence's lightning
        this.pose = {
            x: 0, y: 0, z: 0,
            rotationY: 0,
            scale: 1,
            arcOpacity: 0.85
        };
        this.anim = {
            animTime: Math.random() * 100,
            arcTimer: 0,
            hoverHeight: type === 'xp' ? 9 : type === 'health' ? 14 : 5,
            rotationSpeed: type === 'health' ? 0.025 : (Math.random() * 0.1 + 0.05) / 3
        };
        if (type === 'xp') {
            // Lightning arcs (bolt pairs) and their bright tips, around the core (rebuilt every few frames for flicker)
            this.arcs = new Float32Array(ARC_FLOATS);
            this.tips = new Float32Array(ARC_COUNT * 3);
        }
        this.updateMesh();
    }

    /**
     * Launches the item horizontally toward `angle` with an airborne arc.
     * Magnetism is suppressed until it lands.
     */
    toss(angle, speed, duration = 26) {
        this.tossVx = Math.cos(angle) * speed;
        this.tossVy = Math.sin(angle) * speed;
        this.tossTimer = duration;
        this.tossDuration = duration;
    }

    update(playerX, playerY, playerMagnetBonus = 0, playerSpeed = 3, playerEntity = null, cursorX = null, cursorY = null, timeScale = 1.0, attract = true) {
        const dx = playerX - this.x;
        const dy = playerY - this.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        // Check for "Discovery" (Visual Memory)
        // Check if item is within Light Radius of the Cursor (Main Light Source)
        // OR close to player (Self Light fallback, usually smaller)
        if (!this.isDiscovered && playerEntity) {
            const lightRadius = playerEntity.getLightRadius();

            // Check cursor distance (Main Light)
            if (cursorX !== null && cursorY !== null) {
                const distToCursor = Math.sqrt((cursorX - this.x) ** 2 + (cursorY - this.y) ** 2);
                if (distToCursor < lightRadius) {
                    this.isDiscovered = true;
                }
            }

            // Check player distance (Self Light - smaller radius backup)
            if (!this.isDiscovered && dist < lightRadius * 0.6) {
                this.isDiscovered = true;
            }

            if (this.isDiscovered) {
                this.applyDiscoveredVisuals();
            }
        }

        // Fallback for logic without entity ref or cursor ref
        if (!this.isDiscovered && !playerEntity && dist < 500) {
            // Backward compat fallback
            this.isDiscovered = true;
            this.applyDiscoveredVisuals();
        }

        // Airborne toss: fly to the side with decaying speed, no magnetism yet
        if (this.tossTimer > 0) {
            this.tossTimer -= timeScale;
            this.x += this.tossVx * timeScale;
            this.y += this.tossVy * timeScale;
            const damp = Math.pow(0.94, timeScale);
            this.tossVx *= damp;
            this.tossVy *= damp;

            // Keep drops inside the arena so they stay reachable
            this.x = Math.max(0, Math.min(CANVAS_WIDTH - this.width, this.x));
            this.y = Math.max(0, Math.min(CANVAS_HEIGHT - this.height, this.y));
            // ...and out of rocks, so they never land inside one
            const field = activeField();
            if (field) {
                const half = this.width / 2;
                const r = field.resolveCircle(this.x + half, this.y + this.height / 2, half + 4);
                if (r.hit) {
                    this.x = r.x - half;
                    this.y = r.y - this.height / 2;
                    this.tossVx *= 0.3;
                    this.tossVy *= 0.3;
                }
            }
            return;
        }

        // Magnet effect with bonus range (suppressed for items no one can use,
        // e.g. health packs while every player is at full HP)
        if (!attract) return;
        const effectiveMagnetRange = this.magnetRange * (1 + playerMagnetBonus);
        if (dist < effectiveMagnetRange && dist > 0) {
            // Magnet pull speed is always 10% faster than player speed
            const effectiveMagnetSpeed = playerSpeed * 1.1;
            this.vx = (dx / dist) * effectiveMagnetSpeed * timeScale;
            this.vy = (dy / dist) * effectiveMagnetSpeed * timeScale;
            this.x += this.vx;
            this.y += this.vy;
        }
    }

    draw(ctx) {
        // Replaced by 3D
    }

    /** Nothing of its own on the GPU any more (the renderer's pools are shared) */
    dispose() {}

    /**
     * Rebuilds the lightning bolt geometry: each bolt shoots from the core
     * surface outward in a random direction with midpoint jitter.
     */
    regenerateArcs() {
        const pos = this.arcs;
        const tips = this.tips;
        let w = 0;

        for (let j = 0; j < ARC_COUNT; j++) {
            // Occasionally a bolt sits out a cycle for subtle variation
            const active = Math.random() > 0.12;

            // Random outward direction, biased toward the horizontal plane
            const theta = Math.random() * Math.PI * 2;
            const vy = (Math.random() - 0.5) * 1.2;
            const len = active ? 12 + Math.random() * 9 : 0;
            const dirX = Math.cos(theta), dirZ = Math.sin(theta);

            // Perpendicular (horizontal) for jitter
            const perpX = -dirZ, perpZ = dirX;

            let px = dirX * 6, py = vy * 3, pz = dirZ * 6; // start at core surface
            tips[j * 3] = px;
            tips[j * 3 + 1] = py;
            tips[j * 3 + 2] = pz;

            for (let s = 1; s <= ARC_SEGMENTS; s++) {
                const t = s / ARC_SEGMENTS;
                // Jitter fades to zero at the tip so bolts end in a point
                const amp = (s === ARC_SEGMENTS) ? 0 : (1 - t) * 4;
                const jag = (Math.random() - 0.5) * 2 * amp;
                const nx = dirX * (6 + len * t) + perpX * jag;
                const ny = vy * (3 + len * t * 0.6) + (Math.random() - 0.5) * amp;
                const nz = dirZ * (6 + len * t) + perpZ * jag;

                pos[w++] = px; pos[w++] = py; pos[w++] = pz;
                pos[w++] = nx; pos[w++] = ny; pos[w++] = nz;
                px = nx; py = ny; pz = nz;
            }

            if (active) {
                tips[j * 3] = px;
                tips[j * 3 + 1] = py;
                tips[j * 3 + 2] = pz;
            }
        }
    }

    /** The lit look: it glows from then on, and an essence's lightning shows */
    applyDiscoveredVisuals() {
        this.isDiscovered = true;
    }

    /** Advances its animation a frame and sets the pose drawn */
    updateMesh() {
        const ud = this.anim;
        const pose = this.pose;
        let hoverY = ud.hoverHeight;

        // Airborne arc while being tossed out of a corpse
        if (this.tossDuration > 0 && this.tossTimer > 0) {
            const p = 1 - this.tossTimer / this.tossDuration;
            hoverY += Math.sin(p * Math.PI) * 28;
        }

        if (this.type === 'xp') {
            ud.animTime += 1;
            const t = ud.animTime;

            // Pulse the core
            pose.scale = 1 + Math.sin(t * 0.08) * 0.15;

            // Crackle the lightning: rebuild bolts periodically (kept slow to avoid strobing)
            if (this.isDiscovered) {
                ud.arcTimer -= 1;
                if (ud.arcTimer <= 0) {
                    this.regenerateArcs();
                    ud.arcTimer = 10 + Math.floor(Math.random() * 8);
                }
                // Gentle brightness pulse instead of random flicker
                pose.arcOpacity = 0.75 + Math.sin(t * 0.15) * 0.1;
            }
        } else {
            pose.rotationY += ud.rotationSpeed;
            if (this.type === 'health') {
                ud.animTime += 1;
                hoverY += Math.sin(ud.animTime * 0.05) * 2.5;
            }
        }

        pose.x = this.x + this.width / 2;
        pose.z = this.y + this.height / 2;
        pose.y = hoverY + groundH(pose.x, pose.z); // over the plains' swells
    }
}
