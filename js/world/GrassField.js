import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { insideBoundary } from './obstacles.js';
import { groundH } from './terrain.js';

/**
 * Real grass on the plains: clumps of curved blades, one per cell of a world grid, standing in a disc round the
 * players as far as their light reaches (a painted texture alone read as a carpet or camouflage, never turf).
 * Each cell's clump comes from a hash of the cell, so the grass stays put as the disc follows the players; the
 * instances are rewritten only when the players have moved half a cell. Nothing grows under a solid or past
 * the field's edge. Like the cattails, the blades' normals point straight up, so each takes the light of the
 * ground it stands in, and both windings are front-facing (a DoubleSide material turned the backs black).
 */

const CELL = 14; // world units between clumps
const REACH = 500; // the disc's radius: past the light the ground is dark anyway
const MAX = Math.ceil(Math.PI * (REACH / CELL + 1) ** 2);

/** Hash of an integer cell and a salt to 0..1. */
function hash(i, j, salt) {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** One clump of grass, about unit height: a few blades fanned out and curving over, darker at their feet. */
function clumpGeo(seed) {
    let s = seed;
    const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const greens = [0x5a7a36, 0x688a40, 0x50703a, 0x788a4a, 0x62803a].map(c => new THREE.Color(c)); // (darker than the ground read as stubble)
    const foot = new THREE.Color(0x3a4c28);
    const parts = [];
    const n = 7 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rand() * 0.8, len = 0.6 + rand() * 0.45, w = 0.07 + rand() * 0.03;
        const tilt = 0.2 + rand() * 0.35, bend = 0.5 + rand() * 0.6, SEG = 2;
        const pos = [], col = [], idx = [];
        const c = greens[Math.floor(rand() * greens.length)];
        let x = 0, y = 0;
        for (let k = 0; k <= SEG; k++) {
            const t = k / SEG, half = w * (1 - t * 0.9) / 2;
            pos.push(x, y, -half, x, y, half);
            const shade = foot.clone().lerp(c, Math.min(1, t * 1.6));
            col.push(shade.r, shade.g, shade.b, shade.r, shade.g, shade.b);
            const ang = tilt + bend * t * t, step = len / SEG;
            x += Math.sin(ang) * step; y += Math.cos(ang) * step;
            if (k < SEG) { const b = k * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b, b + 2, b + 1, b + 1, b + 2, b + 3); }
        }
        const blade = new THREE.BufferGeometry();
        blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        blade.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        blade.setIndex(idx);
        blade.rotateY(-a);
        const d = rand() * 0.08;
        blade.translate(Math.cos(a) * d, 0, Math.sin(a) * d);
        parts.push(blade);
    }
    const g = mergeGeometries(parts);
    const nrm = new Float32Array(g.attributes.position.count * 3);
    for (let k = 1; k < nrm.length; k += 3) nrm[k] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    return g;
}

export class GrassField {
    constructor(scene) {
        this.scene = scene;
        this.meshes = [];
        this.field = null;
        this.at = null; // the cell the disc was last laid round
    }

    /** Grass for this biome (the plains only), over this run's field. */
    build(biomeId, field) {
        this.clear();
        this.field = field;
        if (biomeId !== 'neutral') return;
        const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
        // two clump shapes, half the cells each
        for (const seed of [11, 29]) {
            const mesh = new THREE.InstancedMesh(clumpGeo(seed), mat, MAX);
            mesh.count = 0;
            mesh.frustumCulled = false; // the disc is round the players, always in view
            mesh.receiveShadow = true; // (lit blades inside a tree's or a boulder's shadow read as pasted on)
            mesh.userData.kind = 'grass';
            this.scene.add(mesh);
            this.meshes.push(mesh);
        }
    }

    clear() {
        for (const m of this.meshes) {
            this.scene.remove(m);
            m.geometry.dispose();
            if (m === this.meshes[0]) m.material.dispose();
            m.dispose();
        }
        this.meshes = [];
        this.at = null;
    }

    /** Lays the disc round the players' middle when they have moved half a cell. */
    update(players) {
        if (!this.meshes.length || !players || !players.length) return;
        let fx = 0, fy = 0, n = 0;
        for (const p of players) { if (!p) continue; fx += p.x + (p.width || 0) / 2; fy += p.y + (p.height || 0) / 2; n++; }
        if (!n) return;
        fx /= n; fy /= n;
        if (this.at && Math.abs(fx - this.at.x) < CELL / 2 && Math.abs(fy - this.at.y) < CELL / 2) return;
        this.at = { x: fx, y: fy };
        this.lay(fx, fy);
    }

    lay(fx, fy) {
        const solids = this.field ? this.field.solids : [];
        const b = this.field ? this.field.boundary : null;
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
        const count = this.meshes.map(() => 0);
        const ci = Math.round(fx / CELL), cj = Math.round(fy / CELL), r = Math.ceil(REACH / CELL);
        for (let j = cj - r; j <= cj + r; j++) {
            for (let i = ci - r; i <= ci + r; i++) {
                const x = (i + hash(i, j, 1)) * CELL, y = (j + hash(i, j, 2)) * CELL;
                const dx = x - fx, dy = y - fy;
                if (dx * dx + dy * dy > REACH * REACH) continue;
                if (hash(i, j, 3) < 0.12) continue; // a few gaps
                if (b && !insideBoundary(b, x, y, 0, 24)) continue;
                let hidden = false;
                for (const s of solids) {
                    const sx = x - s.x, sy = y - s.y, rr = (s.r || 0) + 3;
                    if (sx * sx + sy * sy < rr * rr) { hidden = true; break; }
                }
                if (hidden) continue;
                const k = hash(i, j, 4) < 0.5 ? 0 : 1, mesh = this.meshes[k];
                const s = 13 + hash(i, j, 5) * 10, h = s * (0.8 + hash(i, j, 6) * 0.5);
                q.setFromAxisAngle(up, hash(i, j, 7) * Math.PI * 2);
                m4.compose(v.set(x, groundH(x, y), y), q, sc.set(s, h, s));
                mesh.setMatrixAt(count[k]++, m4);
            }
        }
        this.meshes.forEach((m, k) => { m.count = count[k]; m.instanceMatrix.needsUpdate = true; });
    }
}
