import * as THREE from 'three';
import { Bullet } from './Bullet.js';
import { SEAT_COLORS } from '../net/util.js';
import { groundH } from '../world/terrain.js';

/** Shots each pool holds at first; a pool doubles when there are more */
const AT_FIRST = 256;

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const _scale = new THREE.Vector3();
const _glowScale = new THREE.Vector3(140, 50, 1);
const _one = new THREE.Vector3(1, 1, 1);
const _matrix = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Draws every shot: for each colour an instanced pool of tracers and (players' shots) one of floor glows, with the
 * materials a shot of that colour always had. 1-2 draws a colour for any number of shots.
 *
 * Each shot was a group of meshes of its own, so draws went up with fire rate, multishot and the shooters on screen
 * (200+ shots, 200-400 draws, in a late swarm).
 */
export class BulletInstancedRenderer {
    /** @param {THREE.Scene} scene */
    constructor(scene) {
        this.scene = scene;
        /** @type {Map<string, {tracer: THREE.InstancedMesh, glow: THREE.InstancedMesh|null}>} */
        this.pools = new Map();
        // The colours a run shoots, made now so the run's shader warm-up compiles their programs: players' (their
        // default and each seat's colour) and the shooters' and ice foes'
        for (const c of ['#ffff00', ...SEAT_COLORS]) this.poolsFor(c, true);
        this.poolsFor('#ff0000', false);
        this.poolsFor('#66ccff', false);
    }

    makePool(geometry, material, name, size = AT_FIRST) {
        const mesh = new THREE.InstancedMesh(geometry, material, size);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; // its bounds are the template's: the shots are map-wide
        mesh.count = 0;
        mesh.visible = false;       // an empty pool would still draw
        mesh.name = name;
        this.scene.add(mesh);
        return mesh;
    }

    poolsFor(look, isPlayer) {
        let p = this.pools.get(look);
        if (p && (p.glow || !isPlayer)) return p;
        const m = Bullet.materialsFor(look, isPlayer);
        if (!p) {
            p = { tracer: this.makePool(Bullet.geometry, m.tracer, `shots-${look}`), glow: null };
            this.pools.set(look, p);
        }
        if (isPlayer) p.glow = this.makePool(Bullet.glowGeometry, m.glow, `shots-${look}-glow`);
        return p;
    }

    /** Every object it draws with */
    get objects() {
        const out = [];
        for (const p of this.pools.values()) { out.push(p.tracer); if (p.glow) out.push(p.glow); }
        return out;
    }

    /** The pool big enough for n (a bigger one with the same geometry and material: no new program) */
    fit(p, key, n) {
        const mesh = p[key];
        if (n <= mesh.instanceMatrix.count) return mesh;
        let size = mesh.instanceMatrix.count;
        while (size < n) size *= 2;
        this.scene.remove(mesh);
        mesh.dispose();
        p[key] = this.makePool(mesh.geometry, mesh.material, mesh.name, size);
        return p[key];
    }

    /** Places every shot. @param {Bullet[]} bullets */
    update(bullets) {
        const tracers = new Map(), glows = new Map();
        for (const b of bullets) {
            tracers.set(b.look, (tracers.get(b.look) || 0) + 1);
            if (b.isPlayer) glows.set(b.look, (glows.get(b.look) || 0) + 1);
        }
        for (const [look, n] of tracers) {
            const p = this.poolsFor(look, glows.has(look));
            this.fit(p, 'tracer', n);
            if (glows.has(look)) this.fit(p, 'glow', glows.get(look));
        }

        const filled = new Map();
        for (const b of bullets) {
            const p = this.pools.get(b.look);
            const at = filled.get(b.look) || [0, 0];
            filled.set(b.look, at);
            // The tracer faces its way (the canvas's y runs down, so the turn is -angle)
            const bx = b.x + b.width / 2, bz = b.y + b.height / 2;
            _pos.set(bx, b.yHeight + groundH(bx, bz), bz); // its height is over the ground, on the plains' swells too
            _quat.setFromAxisAngle(_up, -b.angle);
            p.tracer.setMatrixAt(at[0]++, _matrix.compose(_pos, _quat, _one));
            if (b.isPlayer && p.glow) {
                // The floor glow just above the ground (9.5 under the shot), lying flat
                _pos.y -= 9.5;
                p.glow.setMatrixAt(at[1]++, _matrix.compose(_pos, _quat.multiply(_flat), _scale.copy(_glowScale)));
            }
        }
        for (const [look, p] of this.pools) {
            const [nt, ng] = filled.get(look) || [0, 0];
            for (const [mesh, n] of [[p.tracer, nt], [p.glow, ng]]) {
                if (!mesh) continue;
                mesh.count = n;
                mesh.visible = n > 0;
                if (n > 0) mesh.instanceMatrix.needsUpdate = true;
            }
        }
    }

    /** Draws nothing (a new run) */
    clear() {
        this.update([]);
    }
}
