/**
 * Draws a layout from obstacles.js: one InstancedMesh per prop kind, built
 * from small procedural low-poly geometries with vertex colours (snow caps,
 * moss, sandstone bands). Solids cast and take the cursor light's shadow;
 * decor and ground zones take it only. Nothing here is emissive, so nothing
 * reaches the bloom threshold.
 *
 * A prop between the camera and a player is cut away in a dithered circle
 * (fixed screen-door pattern, no flicker), so tall pillars and pines never
 * hide who you are steering.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './obstacles.js';

const SNOW = new THREE.Color(0xf2f6ff);

/** Gives a geometry a flat vertex colour picked per vertex by `pick(x, y, z, ny)`. */
function paint(geo, pick) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    // Colour per face (three vertices) from its centre, for crisp low-poly bands.
    for (let i = 0; i < pos.count; i += 3) {
        const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
        const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
        const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
        const ny = (nor.getY(i) + nor.getY(i + 1) + nor.getY(i + 2)) / 3;
        c.copy(pick(cx, cy, cz, ny));
        for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    return g;
}

/** Moves each distinct vertex position by a hash of itself, so shared corners stay joined. */
function jitter(geo, amount, seed, keepBottom = true) {
    const pos = geo.attributes.position;
    const rand = rng(seed);
    const moved = new Map();
    for (let i = 0; i < pos.count; i++) {
        const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
        let d = moved.get(key);
        if (!d) {
            d = [(rand() - 0.5) * amount, (rand() - 0.5) * amount, (rand() - 0.5) * amount];
            moved.set(key, d);
        }
        const y = pos.getY(i);
        pos.setXYZ(i, pos.getX(i) * (1 + d[0]), keepBottom && y <= 0.001 ? y : y * (1 + d[1]), pos.getZ(i) * (1 + d[2]));
    }
    pos.needsUpdate = true;
    return geo;
}

/** A unit-radius rock sitting on y=0, about `tall` high. */
function rockGeo(seed, tall, colors) {
    let g = new THREE.IcosahedronGeometry(1, 1);
    jitter(g, 0.35, seed, false);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        pos.setY(i, Math.max(-0.25, y) * tall + 0.25 * tall); // flat bottom, sunk a little
    }
    return paint(g, (x, y, z, ny) => {
        // Caps (moss, snow) on the upward faces, patchy unless the cap is full cover
        const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233 + y * 37.719) * 43758.5453) % 1;
        if (colors.cap && ny > (colors.capNy ?? 0.45) && y > tall * 0.5 && h < (colors.capShare ?? 1)) return colors.cap;
        return ((Math.floor((x + z) * 3) & 1) ? colors.a : colors.b);
    });
}

function pillarGeo(broken) {
    const stone = new THREE.Color(0x9a9286);
    const dark = new THREE.Color(0x6f685f);
    const moss = new THREE.Color(0x4f6a38);
    const parts = [];
    const base = new THREE.BoxGeometry(2.3, 0.12, 2.3);
    base.translate(0, 0.06, 0);
    parts.push(paint(base, () => dark));
    const shaft = new THREE.CylinderGeometry(0.85, 1, 1, 8, 4, false);
    shaft.translate(0, 0.5, 0);
    if (broken) {
        // A jagged snapped top
        const pos = shaft.attributes.position;
        const rand = rng(7);
        for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.99) pos.setY(i, 0.82 + rand() * 0.3);
    }
    parts.push(paint(shaft, (x, y) => (y < 0.25 ? moss : (Math.floor(y * 6) & 1 ? stone : stone.clone().multiplyScalar(0.92)))));
    if (!broken) {
        const cap = new THREE.BoxGeometry(2.2, 0.14, 2.2);
        cap.translate(0, 1.07, 0);
        parts.push(paint(cap, () => stone));
    }
    return mergeGeometries(parts);
}

function pineGeo() {
    const bark = new THREE.Color(0x4a3628);
    const needle = new THREE.Color(0x355c42);
    const needleDark = new THREE.Color(0x284836);
    const parts = [];
    const trunk = new THREE.CylinderGeometry(0.22, 0.32, 0.35, 6);
    trunk.translate(0, 0.175, 0);
    parts.push(paint(trunk, () => bark));
    const tiers = [[1.0, 0.2, 0.42], [0.78, 0.42, 0.38], [0.52, 0.62, 0.36]];
    for (const [r, y, h] of tiers) {
        const cone = new THREE.ConeGeometry(r, h, 7, 1);
        jitter(cone, 0.12, Math.round(r * 100), false);
        cone.translate(0, y + h / 2, 0);
        parts.push(paint(cone, (x, yy, z) => {
            // Snow settles on each tier's upper half, in patches
            const up = (yy - y) / h;
            const n = Math.abs(Math.sin(x * 91.7 + z * 47.3 + yy * 13.1) * 43758.5453) % 1;
            if ((up > 0.5 && n < 0.75) || n < 0.12) return SNOW;
            return x + z > 0 ? needle : needleDark;
        }));
    }
    return mergeGeometries(parts);
}

function mesaGeo(seed) {
    const g = new THREE.CylinderGeometry(0.88, 1, 1, 11, 5, false);
    g.translate(0, 0.5, 0);
    const pos = g.attributes.position;
    const rand = rng(seed);
    const ang = new Map();
    for (let i = 0; i < pos.count; i++) {
        const a = Math.round(Math.atan2(pos.getZ(i), pos.getX(i)) * 100);
        if (!ang.has(a)) ang.set(a, 0.82 + rand() * 0.3);
        const k = ang.get(a);
        pos.setX(i, pos.getX(i) * k);
        pos.setZ(i, pos.getZ(i) * k);
    }
    const bands = [0xb5653a, 0xc98a55, 0xa25633, 0xd29d68, 0x9c5531].map(c => new THREE.Color(c));
    const top = new THREE.Color(0xc79b62);
    return paint(g, (x, y, z, ny) => (ny > 0.7 ? top : bands[Math.min(4, Math.floor(y * 5))]));
}

function cactusGeo() {
    const green = new THREE.Color(0x3f6b34);
    const light = new THREE.Color(0x52833f);
    const tint = (x) => (x > 0 ? light : green);
    const parts = [];
    const trunk = new THREE.CylinderGeometry(0.85, 1, 1, 8);
    trunk.translate(0, 0.5, 0);
    parts.push(paint(trunk, tint));
    const cap = new THREE.SphereGeometry(0.85, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.translate(0, 1, 0);
    parts.push(paint(cap, tint));
    // Two arms: an elbow out, then up
    for (const [side, y0, h] of [[1, 0.38, 0.32], [-1, 0.55, 0.26]]) {
        const out = new THREE.CylinderGeometry(0.45, 0.45, 1.1, 6);
        out.rotateZ(Math.PI / 2);
        out.translate(side * 1.2, y0, 0);
        parts.push(paint(out, tint));
        const up = new THREE.CylinderGeometry(0.45, 0.5, h, 6);
        up.translate(side * 1.7, y0 + h / 2, 0);
        parts.push(paint(up, tint));
        const tip = new THREE.SphereGeometry(0.45, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2);
        tip.translate(side * 1.7, y0 + h, 0);
        parts.push(paint(tip, tint));
    }
    return mergeGeometries(parts);
}

function tuftGeo() {
    const parts = [];
    const greens = [0x3d6b2f, 0x4f7f37, 0x35592a].map(c => new THREE.Color(c));
    for (let i = 0; i < 5; i++) {
        const blade = new THREE.ConeGeometry(0.12, 1, 3);
        const a = (i / 5) * Math.PI * 2;
        blade.rotateZ(Math.cos(a) * 0.35);
        blade.rotateX(Math.sin(a) * 0.35);
        blade.translate(Math.cos(a) * 0.25, 0.45, Math.sin(a) * 0.25);
        parts.push(paint(blade, () => greens[i % 3]));
    }
    return mergeGeometries(parts);
}

function pebbleGeo(color) {
    const g = new THREE.DodecahedronGeometry(1, 0);
    g.scale(1, 0.55, 0.8);
    g.translate(0, 0.2, 0);
    const c = new THREE.Color(color);
    return paint(g, () => c);
}

function moundGeo() {
    const g = new THREE.SphereGeometry(1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(1, 0.35, 1);
    return paint(g, () => SNOW);
}

function shardGeo() {
    const parts = [];
    const ice = new THREE.Color(0xa9d8f5);
    for (const [x, z, h, tilt] of [[0, 0, 1, 0.1], [0.35, 0.1, 0.65, 0.45], [-0.3, 0.2, 0.55, -0.5]]) {
        const s = new THREE.ConeGeometry(0.18, h, 4);
        s.rotateZ(tilt);
        s.translate(x, h / 2, z);
        parts.push(paint(s, () => ice));
    }
    return mergeGeometries(parts);
}

function bonesGeo() {
    const bone = new THREE.Color(0xe6dcc6);
    const parts = [];
    const rib = (a, len) => {
        const c = new THREE.CylinderGeometry(0.07, 0.07, len, 5);
        c.rotateZ(Math.PI / 2);
        c.rotateY(a);
        c.translate(0, 0.07, 0);
        return paint(c, () => bone);
    };
    parts.push(rib(0.3, 1.6), rib(-0.9, 1.1));
    const skull = new THREE.SphereGeometry(0.22, 6, 4);
    skull.scale(1, 0.8, 1.2);
    skull.translate(0.75, 0.16, 0.25);
    parts.push(paint(skull, () => bone));
    return mergeGeometries(parts);
}

/**
 * A flat, ragged disc of radius about 1 at y=0 (ice sheet, quicksand pit),
 * in concentric bands from `inner` to `outer`; every other band is shaded
 * by `stripe` (quicksand's swirl, ice's pressure rings).
 */
function patchGeo(seed, inner, outer, bands = 5, stripe = 0.9) {
    const segs = 28;
    const rand = rng(seed);
    const rim = [];
    for (let i = 0; i < segs; i++) rim.push(0.92 + rand() * 0.16); // averages the zone's own radius
    const ring = [];
    for (let b = 0; b <= bands; b++) {
        const t = b / bands;
        const wob = [];
        for (let i = 0; i < segs; i++) wob.push(t === 0 || t === 1 ? 1 : 0.94 + rand() * 0.12);
        ring.push({ t, wob });
    }
    const pos = [];
    const col = [];
    const c = new THREE.Color();
    const at = (b, i) => {
        const k = i % segs;
        const a = (k / segs) * Math.PI * 2;
        const r = ring[b].t * rim[k] * ring[b].wob[k];
        return [Math.cos(a) * r, Math.sin(a) * r];
    };
    for (let b = 0; b < bands; b++) {
        c.copy(inner).lerp(outer, (b + 0.5) / bands);
        if (b % 2) c.multiplyScalar(stripe);
        for (let i = 0; i < segs; i++) {
            const p0 = at(b, i), p1 = at(b, i + 1), q0 = at(b + 1, i), q1 = at(b + 1, i + 1);
            // Wound to face up (+y) once x,z = (cos, sin)
            pos.push(p0[0], 0, p0[1], p1[0], 0, p1[1], q1[0], 0, q1[1]);
            pos.push(p0[0], 0, p0[1], q1[0], 0, q1[1], q0[0], 0, q0[1]);
            for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.computeVertexNormals();
    return g;
}

/** Shared cut-away uniforms: up to two players' centres. */
const cut = {
    uCutFocus: { value: [new THREE.Vector3(0, -1e5, 0), new THREE.Vector3(0, -1e5, 0)] },
    uCutRadius: { value: 80 }
};

function cutAway(mat) {
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uCutFocus = cut.uCutFocus;
        shader.uniforms.uCutRadius = cut.uCutRadius;
        shader.vertexShader = `varying vec3 vCutWorld;\n${shader.vertexShader}`.replace(
            '#include <project_vertex>',
            `#include <project_vertex>
            vec4 cutWp = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
                cutWp = instanceMatrix * cutWp;
            #endif
            vCutWorld = (modelMatrix * cutWp).xyz;`
        );
        shader.fragmentShader = `varying vec3 vCutWorld;
            uniform vec3 uCutFocus[2];
            uniform float uCutRadius;
            float cutBayer(vec2 p) {
                ivec2 q = ivec2(mod(p, 4.0));
                int i = q.x + q.y * 4;
                int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
                return (float(m[i]) + 0.5) / 16.0;
            }
            ${shader.fragmentShader}`.replace(
            'void main() {',
            `void main() {
                for (int i = 0; i < 2; i++) {
                    vec3 ab = uCutFocus[i] - cameraPosition;
                    float t = dot(vCutWorld - cameraPosition, ab) / max(dot(ab, ab), 1.0);
                    if (t > 0.0 && t < 0.96) {
                        float d = distance(vCutWorld, cameraPosition + ab * t);
                        float k = 1.0 - smoothstep(uCutRadius * 0.55, uCutRadius, d);
                        if (k > cutBayer(gl_FragCoord.xy)) discard;
                    }
                }`
        );
    };
    mat.customProgramCacheKey = () => 'vh-obstacle-cut';
    return mat;
}

/** Prop kinds: geometry, material and how one instance is placed. */
function kinds(biomeId) {
    const rough = (extra = {}) => cutAway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true, ...extra }));
    const plain = (extra = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true, ...extra });
    const grey = { a: new THREE.Color(0x77736b), b: new THREE.Color(0x6a665f) };
    const out = {};
    if (biomeId === 'snow') {
        const snowRock = { a: new THREE.Color(0x67707c), b: new THREE.Color(0x626a76), cap: SNOW, capNy: 0.62 };
        out.boulder = { geos: [rockGeo(11, 0.75, snowRock), rockGeo(12, 0.6, snowRock)], mat: rough(), solid: true, place: s => [s.r * 1.08, s.r * 1.0, s.r * 1.08] };
        out.pine = { geos: [pineGeo()], mat: rough(), solid: true, place: s => [s.r * 2.3, s.h, s.r * 2.3] };
        out.mound = { geos: [moundGeo()], mat: plain(), place: d => [28 * d.s, 28 * d.s, 22 * d.s] };
        out.shard = { geos: [shardGeo()], mat: plain({ roughness: 0.3 }), place: d => [18 * d.s, 15 * d.s, 18 * d.s] };
        out.ice = { geos: [patchGeo(3, new THREE.Color(0x5f8fb0), new THREE.Color(0x86b3cf), 4, 0.93)], mat: plain({ roughness: 0.38, metalness: 0, flatShading: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), zone: true };
    } else if (biomeId === 'desert') {
        const red = { a: new THREE.Color(0xa0603c), b: new THREE.Color(0x8e5335) };
        out.mesa = { geos: [mesaGeo(21), mesaGeo(22)], mat: rough(), solid: true, place: s => [s.r * 1.08, s.h, s.r * 1.08] };
        out.rock = { geos: [rockGeo(23, 0.7, red), rockGeo(24, 0.55, red)], mat: rough(), solid: true, place: s => [s.r * 1.08, s.r, s.r * 1.08] };
        out.cactus = { geos: [cactusGeo()], mat: rough(), solid: true, place: s => [s.r * 0.75, s.h, s.r * 0.75] };
        out.bones = { geos: [bonesGeo()], mat: plain(), place: d => [22 * d.s, 22 * d.s, 22 * d.s] };
        out.pebble = { geos: [pebbleGeo(0x9b7a55)], mat: plain(), place: d => [7 * d.s, 7 * d.s, 7 * d.s] };
        out.quicksand = { geos: [patchGeo(5, new THREE.Color(0x5a3f22), new THREE.Color(0x9c7a48), 7, 0.82)], mat: plain({ flatShading: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), zone: true };
    } else {
        const mossy = { a: grey.a, b: grey.b, cap: new THREE.Color(0x45582f), capShare: 0.45 };
        out.boulder = { geos: [rockGeo(31, 0.72, mossy), rockGeo(32, 0.58, mossy)], mat: rough(), solid: true, place: s => [s.r * 1.08, s.r, s.r * 1.08] };
        out.pillar = { geos: [pillarGeo(false), pillarGeo(true)], mat: rough(), solid: true, pick: s => (s.h < 70 ? 1 : 0), place: s => [s.r, s.h, s.r] };
        out.tuft = { geos: [tuftGeo()], mat: plain(), place: d => [16 * d.s, 18 * d.s, 16 * d.s] };
        out.pebble = { geos: [pebbleGeo(0x7d786f)], mat: plain(), place: d => [7 * d.s, 7 * d.s, 7 * d.s] };
    }
    return out;
}

export class ObstacleView {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.group.name = 'obstacles';
        scene.add(this.group);
    }

    /** Builds the meshes for a layout (replacing any earlier ones). */
    build(biomeId, layout) {
        this.clear();
        const defs = kinds(biomeId);
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const up = new THREE.Vector3(0, 1, 0);
        const p = new THREE.Vector3();
        const sc = new THREE.Vector3();
        const col = new THREE.Color();
        const shade = rng(layout.solids.length * 7919 + layout.decor.length);

        const add = (def, items, isZone) => {
            def.geos.forEach((geo, gi) => {
                const mine = items.filter(it => (def.pick ? def.pick(it) : (items.indexOf(it) % def.geos.length)) === gi);
                if (!mine.length) { geo.dispose(); return; }
                const mesh = new THREE.InstancedMesh(geo, def.mat, mine.length);
                mine.forEach((it, i) => {
                    q.setFromAxisAngle(up, it.rot || 0);
                    if (isZone) { p.set(it.x, 0.6, it.y); sc.set(it.r, 1, it.r); }
                    else { p.set(it.x, 0, it.y); sc.fromArray(def.place(it)); }
                    m.compose(p, q, sc);
                    mesh.setMatrixAt(i, m);
                    const v = 0.9 + shade() * 0.2;
                    mesh.setColorAt(i, col.setRGB(v, v, v));
                });
                mesh.instanceMatrix.needsUpdate = true;
                if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
                mesh.computeBoundingSphere();
                mesh.castShadow = !!def.solid;
                mesh.receiveShadow = true;
                mesh.frustumCulled = false; // spans the field; per-instance culling isn't worth it at these counts
                this.group.add(mesh);
            });
        };

        const by = (list, kind) => list.filter(o => o.kind === kind);
        for (const [kind, def] of Object.entries(defs)) {
            if (def.zone) add(def, by(layout.zones, kind), true);
            else if (def.solid) add(def, by(layout.solids, kind), false);
            else add(def, by(layout.decor, kind), false);
        }
    }

    /** Keeps the cut-away circle on the local players (call per drawn frame). */
    update(players) {
        let n = 0;
        for (const pl of players || []) {
            if (n >= 2) break;
            if (!pl || pl.netRemote) continue;
            cut.uCutFocus.value[n++].set(pl.x + pl.width / 2, 24, pl.y + pl.height / 2);
        }
        for (; n < 2; n++) cut.uCutFocus.value[n].set(0, -1e5, 0);
    }

    clear() {
        for (const child of [...this.group.children]) {
            this.group.remove(child);
            child.geometry.dispose();
            if (child.material) child.material.dispose();
            if (child.dispose) child.dispose();
        }
    }
}
