import * as THREE from 'three';
import { getHeartGeometry, getEssenceCoreGeometry, getPyramidGeometry, ARC_COUNT, ARC_FLOATS } from './Item.js';

/** Pickups each pool holds at first; a pool doubles when there are more */
const AT_FIRST = 256;

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

/** The pickups' looks: [geometry, colour, glow once lit] by type */
const LOOKS = {
    xp: [getEssenceCoreGeometry, 0x00ff44, 0x00ff00],
    health: [getHeartGeometry, 0xff2244, 0xff0000],
    weapon: [getPyramidGeometry, 0x0088ff, 0x0088ff]
};

/**
 * Draws every pickup on the ground from its pose (Item.updateMesh): for each type an instanced pool in the dark and
 * one lit (a lit pickup glows at half its colour), the essences' lightning as one set of line segments and their
 * bright tips as one set of points. At most 8 draws for any number of pickups.
 *
 * Each pickup was a mesh of its own (an essence 3: core, arcs and tips, each with its own material). A run's drops
 * pile up where the player doesn't walk, and by minute 6-7 the 150-200 on the ground cost 200 draws, 1.4 ms of the
 * frame's script and 1.8 ms of its GPU time.
 */
export class ItemInstancedRenderer {
    /** @param {THREE.Scene} scene */
    constructor(scene) {
        this.scene = scene;
        this.pools = {};
        for (const [type, [geometry, color, glow]] of Object.entries(LOOKS)) {
            this.pools[type] = {
                dark: this.makePool(geometry(), new THREE.MeshLambertMaterial({ color }), `items-${type}`),
                lit: this.makePool(geometry(), new THREE.MeshLambertMaterial({ color, emissive: glow, emissiveIntensity: 0.5 }), `items-${type}-lit`)
            };
        }

        // The essences' lightning: bolts in world space, each pickup's brightness pulse as its vertex colour (with
        // additive blending a colour times the pulse adds the light the colour at that opacity did)
        this.arcMaterial = new THREE.LineBasicMaterial({
            color: 0xaaffcc,
            vertexColors: true,
            transparent: true,
            opacity: 1,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false // arcs bloom once ignited
        });
        this.tipMaterial = new THREE.PointsMaterial({
            color: 0xccffdd,
            size: 4,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
            sizeAttenuation: true
        });
        this.arcs = null;
        this.tips = null;
        this.makeLightning(AT_FIRST);
    }

    makePool(geometry, material, name, size = AT_FIRST) {
        const mesh = new THREE.InstancedMesh(geometry, material, size);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; // its bounds are the template's: the pickups are map-wide
        mesh.count = 0;
        mesh.visible = false;       // an empty pool would still draw
        mesh.name = name;
        this.scene.add(mesh);
        return mesh;
    }

    /** The lightning's buffers, for `size` essences */
    makeLightning(size) {
        if (this.arcs) {
            for (const o of [this.arcs, this.tips]) { this.scene.remove(o); o.geometry.dispose(); }
        }
        const arcGeo = new THREE.BufferGeometry();
        arcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(size * ARC_FLOATS), 3).setUsage(THREE.DynamicDrawUsage));
        arcGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(size * ARC_FLOATS), 3).setUsage(THREE.DynamicDrawUsage));
        const tipGeo = new THREE.BufferGeometry();
        tipGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(size * ARC_COUNT * 3), 3).setUsage(THREE.DynamicDrawUsage));
        this.arcs = new THREE.LineSegments(arcGeo, this.arcMaterial);
        this.tips = new THREE.Points(tipGeo, this.tipMaterial);
        for (const o of [this.arcs, this.tips]) {
            o.frustumCulled = false;
            o.visible = false;
            o.geometry.setDrawRange(0, 0);
            this.scene.add(o);
        }
        this.arcs.name = 'items-arcs';
        this.tips.name = 'items-tips';
        this.lightningSize = size;
    }

    /** Every object it draws with (the lab hides them to time what the pickups cost) */
    get objects() {
        const out = [this.arcs, this.tips];
        for (const p of Object.values(this.pools)) out.push(p.dark, p.lit);
        return out;
    }

    /** A pool big enough for n (a bigger one with the same geometry and material: no new program) */
    fit(pools, key, n) {
        const mesh = pools[key];
        if (n <= mesh.instanceMatrix.count) return mesh;
        let size = mesh.instanceMatrix.count;
        while (size < n) size *= 2;
        this.scene.remove(mesh);
        mesh.dispose();
        pools[key] = this.makePool(mesh.geometry, mesh.material, mesh.name, size);
        return pools[key];
    }

    /** Places every pickup from its pose. @param {Item[]} items */
    update(items) {
        // How many of each, to size the pools
        const counts = {};
        let lit = 0;
        for (const it of items) {
            const key = `${it.type}-${it.isDiscovered ? 'lit' : 'dark'}`;
            counts[key] = (counts[key] || 0) + 1;
            if (it.type === 'xp' && it.isDiscovered) lit++;
        }
        if (lit > this.lightningSize) {
            let size = this.lightningSize;
            while (size < lit) size *= 2;
            this.makeLightning(size);
        }

        const filled = {};
        const arcPos = this.arcs.geometry.attributes.position.array;
        const arcCol = this.arcs.geometry.attributes.color.array;
        const tipPos = this.tips.geometry.attributes.position.array;
        let a = 0, t = 0;
        for (const it of items) {
            const pools = this.pools[it.type] || this.pools.weapon;
            const side = it.isDiscovered ? 'lit' : 'dark';
            const key = `${it.type}-${side}`;
            const mesh = this.fit(pools, side, counts[key]);
            const i = filled[key] || 0;
            filled[key] = i + 1;
            const pose = it.pose;
            _pos.set(pose.x, pose.y, pose.z);
            _quat.setFromAxisAngle(_up, pose.rotationY);
            mesh.setMatrixAt(i, _matrix.compose(_pos, _quat, _scale.setScalar(pose.scale)));

            if (it.arcs && it.isDiscovered) {
                const src = it.arcs, glow = pose.arcOpacity;
                for (let k = 0; k < ARC_FLOATS; k += 3) {
                    arcPos[a + k] = src[k] + pose.x;
                    arcPos[a + k + 1] = src[k + 1] + pose.y;
                    arcPos[a + k + 2] = src[k + 2] + pose.z;
                    arcCol[a + k] = arcCol[a + k + 1] = arcCol[a + k + 2] = glow;
                }
                a += ARC_FLOATS;
                const tips = it.tips;
                for (let k = 0; k < tips.length; k += 3) {
                    tipPos[t + k] = tips[k] + pose.x;
                    tipPos[t + k + 1] = tips[k + 1] + pose.y;
                    tipPos[t + k + 2] = tips[k + 2] + pose.z;
                }
                t += tips.length;
            }
        }

        for (const [type, pools] of Object.entries(this.pools)) {
            for (const side of ['dark', 'lit']) {
                const mesh = pools[side];
                const n = filled[`${type}-${side}`] || 0;
                mesh.count = n;
                mesh.visible = n > 0;
                if (n > 0) mesh.instanceMatrix.needsUpdate = true;
            }
        }
        this.arcs.geometry.setDrawRange(0, a / 3);
        this.tips.geometry.setDrawRange(0, t / 3);
        this.arcs.visible = this.tips.visible = a > 0;
        if (a > 0) {
            const g = this.arcs.geometry.attributes;
            g.position.addUpdateRange(0, a);
            g.color.addUpdateRange(0, a);
            g.position.needsUpdate = g.color.needsUpdate = true;
            const tp = this.tips.geometry.attributes.position;
            tp.addUpdateRange(0, t);
            tp.needsUpdate = true;
        }
    }

    /** Draws nothing (a new run) */
    clear() {
        this.update([]);
    }
}
