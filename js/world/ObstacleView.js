/**
 * Draws a layout from obstacles.js: one InstancedMesh per prop kind, built
 * from small procedural low-poly geometries with vertex colours (snow caps,
 * moss, sandstone bands). Solids cast and take the cursor light's shadow;
 * decor and ground zones take it only. Nothing here is emissive, so nothing
 * reaches the bloom threshold.
 *
 * A prop between the camera and a player is cut away in a dithered circle
 * (fixed screen-door pattern, no flicker), so tall trees and pines never
 * hide who you are steering.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './obstacles.js';
import { TextureGenerator } from '../texture-generator.js';

// under the bloom threshold where the cursor light is brightest (pure white snow lit up glowed)
const SNOW = new THREE.Color(0xd6dde8);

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

/** A boulder's colours: its stone (light and dark ends of the mottle) and what gathers on its upward faces. */
const PLAINS_ROCK = { stone: new THREE.Color(0x6c7064), dark: new THREE.Color(0x4f524a), cap: new THREE.Color(0x4c5e35), capFrom: 0.45, capShare: 0.85, patchy: true };
const SNOW_ROCK = { stone: new THREE.Color(0x4c515a), dark: new THREE.Color(0x33373e), cap: SNOW, capFrom: 0.55, capShare: 1, patchy: false }; // dark granite under one clean cap of snow on its top (patches read as lit facets; a cap from halfway down as a snowball)
const RED_ROCK = { stone: new THREE.Color(0xa86a44), dark: new THREE.Color(0x7c4630), cap: null };

/** Smooth value noise in 3D, 0..1, on a unit lattice (as Last Stand's patterns.valueNoise3). */
function valueNoise3(x, y, z, salt) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const sm = t => t * t * (3 - 2 * t);
    const sx = sm(x - ix), sy = sm(y - iy), sz = sm(z - iz);
    const at = (dx, dy, dz) => hash3(ix + dx, iy + dy, iz + dz + 977 * salt);
    const mix = (a, b, t) => a + (b - a) * t;
    const row = (dy, dz) => mix(at(0, dy, dz), at(1, dy, dz), sx);
    return mix(mix(row(0, 0), row(1, 0), sy), mix(row(0, 1), row(1, 1), sy), sz);
}

/**
 * A plains boulder on y=0, about unit radius, made as Last Stand makes its forest's: an icosphere pushed in and
 * out by smooth noise in two sizes (lumps, then chips), its foot flattened onto the ground, tilted a little and a
 * touch squat, every face its own normal as split stone has. Its colour is smooth noise too, a mossy grey with moss
 * gathering on the faces that look up (clusters, hulls and per-point jitter read as potatoes, gems and snowmen).
 */
function boulderGeo(seed, look = PLAINS_ROCK) {
    const g = new THREE.IcosahedronGeometry(1, 2);
    const pos = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const lump = valueNoise3(v.x * 1.6, v.y * 1.6, v.z * 1.6, seed) - 0.5;
        const chip = valueNoise3(v.x * 4, v.y * 4, v.z * 4, seed + 1) - 0.5;
        v.multiplyScalar(1 + 0.5 * lump + 0.14 * chip);
        if (v.y < -0.3) v.y = -0.3 + (v.y + 0.3) * 0.25;
        pos.setXYZ(i, v.x, v.y, v.z);
    }
    const rand = rng(seed);
    g.rotateX((rand() - 0.5) * 0.5);
    g.rotateZ((rand() - 0.5) * 0.5);
    g.scale(1, 0.8, 1);
    g.translate(0, 0.25, 0); // the flattened foot a little under the ground
    const c = new THREE.Color();
    return paint(g, (x, y, z, ny) => {
        // broad mottling across the stone, darker low down where the ground shades it
        const m = valueNoise3(x * 2.2, y * 2.2, z * 2.2, seed + 5);
        c.copy(look.dark).lerp(look.stone, 0.35 + m * 0.65).multiplyScalar(y < 0.15 ? 0.85 : 1);
        // a cover (moss, snow) where the faces look up, in soft patches unless it covers them all
        const patch = look.patchy ? THREE.MathUtils.smoothstep(valueNoise3(x * (look.patchScale || 3), y * (look.patchScale || 3), z * (look.patchScale || 3), seed + 9), 0.35, 0.65) : 1;
        const k = THREE.MathUtils.smoothstep(ny, look.capFrom, look.capFrom + 0.3) * patch;
        return look.cap ? c.lerp(look.cap, k * look.capShare) : c;
    });
}

/**
 * A broad-leaf tree, height 1 in its true proportions (placed at one scale on all axes): a tapered trunk
 * forking into two limbs, under a crown of a few lumpy leaf clusters, lighter on top and dark beneath.
 */
function treeGeo(seed) {
    const rand = rng(seed);
    const bark = new THREE.Color(0x4e3a2a);
    const leaf = [0x3f6e2e, 0x4a7d34, 0x365f28].map(c => new THREE.Color(c));
    const shade = new THREE.Color(0x203a18);
    const parts = [];
    const trunk = new THREE.CylinderGeometry(0.075, 0.13, 0.55, 7);
    trunk.translate(0, 0.275, 0);
    parts.push(paint(trunk, () => bark));
    for (const side of [-1, 1]) {
        const limb = new THREE.CylinderGeometry(0.035, 0.06, 0.28, 6);
        limb.translate(0, 0.14, 0);
        limb.rotateZ(side * 0.55);
        limb.translate(0, 0.47, 0);
        parts.push(paint(limb, () => bark));
    }
    // the crown: one big cluster and four smaller round it, each a jittered low-poly ball
    const blobs = [[0, 0.78, 0, 0.3]];
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + rand() * 0.8;
        blobs.push([Math.cos(a) * 0.22, 0.66 + rand() * 0.14, Math.sin(a) * 0.22, 0.19 + rand() * 0.06]);
    }
    blobs.forEach(([x, y, z, r], i) => {
        const g = new THREE.IcosahedronGeometry(1, 1);
        jitter(g, 0.25, seed * 10 + i, false);
        g.scale(r, r * 0.85, r);
        g.translate(x, y, z);
        const c = leaf[i % leaf.length];
        parts.push(paint(g, (px, py, pz, ny) => (ny < -0.25 ? shade : c.clone().multiplyScalar(0.9 + hash3(px, py, pz) * 0.2))));
    });
    return mergeGeometries(parts);
}

/** A felled tree's stump, unit radius and height: bark round it, pale growth rings on a sawn, slanted top. */
function stumpGeo() {
    const bark = new THREE.Color(0x4e3a2a);
    const wood = new THREE.Color(0xa88a62);
    const ring = new THREE.Color(0x8a6e4a);
    const g = new THREE.CylinderGeometry(0.85, 1, 1, 10, 2);
    g.translate(0, 0.5, 0);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i), y = pos.getY(i);
        if (y > 0.99) pos.setY(i, 0.92 + x * 0.06 + z * 0.02); // sawn a little off level
        else if (y < 0.01) { pos.setX(i, x * 1.12); pos.setZ(i, z * 1.12); } // roots flaring at the foot
    }
    return paint(g, (x, y, z, ny) => {
        if (ny > 0.8) return (Math.floor(Math.hypot(x, z) * 5) & 1) ? ring : wood;
        return bark;
    });
}

/** Hash of a point to 0..1, for per-face choices that stay put. */
function hash3(x, y, z) {
    return Math.abs(Math.sin(x * 91.7 + z * 47.3 + y * 13.1) * 43758.5453) % 1;
}

/**
 * One pine tier: a drooping skirt of branches round the trunk. Its rim is a star (branch tips out, the
 * gaps between them in), the tips sag below the skirt's root, and its underside is a shallow cone, so a
 * tier reads as a whorl of boughs with depth and not a paper cone.
 */
function pineTier(r, y, h, segs, seed) {
    const rand = rng(seed);
    const twist = rand() * Math.PI;
    const pos = [];
    const top = [0, y + h, 0];
    const under = [0, y + h * 0.18, 0];
    const rim = [];
    for (let i = 0; i < segs * 2; i++) {
        const a = twist + (i / (segs * 2)) * Math.PI * 2;
        const tip = i % 2 === 0;
        const rr = r * (tip ? 0.95 + rand() * 0.12 : 0.62 + rand() * 0.08);
        const yy = y + (tip ? -h * 0.12 : h * 0.06);
        rim.push([Math.cos(a) * rr, yy, Math.sin(a) * rr]);
    }
    for (let i = 0; i < rim.length; i++) {
        const a = rim[i], b = rim[(i + 1) % rim.length];
        pos.push(...top, ...b, ...a); // upper face, wound to face out and up
        pos.push(...under, ...a, ...b); // underside
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
}

function pineGeo() {
    const bark = new THREE.Color(0x4a3628);
    const needle = new THREE.Color(0x2f5a3e);
    const needleDark = new THREE.Color(0x203f2d);
    const under = new THREE.Color(0x182e22);
    const parts = [];
    const trunk = new THREE.CylinderGeometry(0.07, 0.13, 0.4, 6);
    trunk.translate(0, 0.2, 0);
    parts.push(paint(trunk, () => bark));
    // five whorls, each smaller and higher, overlapping so no gap shows the trunk from above
    const tiers = [[1.0, 0.14, 0.26], [0.84, 0.3, 0.24], [0.67, 0.46, 0.22], [0.5, 0.61, 0.2], [0.32, 0.75, 0.25]];
    tiers.forEach(([r, y, h], ti) => {
        const segs = ti < 2 ? 9 : 7;
        parts.push(paint(pineTier(r, y, h, segs, 40 + ti), (x, yy, z, ny) => {
            if (ny < 0) return under;
            // Snow lies on the boughs' tops toward the trunk, in clumps; the tips and the shaded side stay green
            const out = Math.hypot(x, z) / r;
            const n = hash3(x, yy, z);
            if (out < 0.75 && n < 0.55 + ti * 0.06) return SNOW;
            return n < 0.5 ? needle : needleDark;
        }));
    });
    return mergeGeometries(parts);
}

/**
 * A butte: a talus slope at its foot, sheer cliffs, a caprock ledge and a flat top. Its outline is
 * eroded per angle (buttresses and gullies), the cliff's strata are few, low in contrast and warped, so it
 * reads as one weathered rock and not a stack of rings.
 */
function mesaGeo(seed) {
    // A cluster of tapered sandstone crags (round stacks with flat lids and ledges read as drums, cushions,
    // a layer cake): each is a few-sided spire, wide at its foot and narrow at its top, its outline ragged
    // per corner, its top a steep broken slope; scree blocks round the foot.
    const segs = 9; // few sides: angular faces, not a turned drum
    const rand = rng(seed);
    const pos = [];
    // (radius, height) up a crag, both shaken per corner and level
    // steep cliffs to a broad top (a spire narrowing to a quarter of its foot read as a tombstone)
    const levels = [[1, 0], [0.96, 0.22], [0.9, 0.62], [0.86, 0.93], [0.82, 1]];
    const crag = (cx, cz, size, tall) => {
        const twist = rand() * Math.PI;
        const corner = Array.from({ length: segs }, () => 0.8 + rand() * 0.4);
        const shake = levels.map(() => Array.from({ length: segs }, () => [(rand() - 0.5) * 0.18, (rand() - 0.5) * 0.08]));
        // the top a broken slope, steep one way
        const ta = rand() * Math.PI * 2, slope = 0.025 + rand() * 0.03; // near level
        const at = (k, i) => {
            const [r, y] = levels[k];
            const a = twist + (i / segs) * Math.PI * 2;
            const [dr, dy] = shake[k][i % segs];
            const rr = r * (corner[i % segs] + dr) * size;
            const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
            const top = k === levels.length - 1 ? Math.cos(a - ta) * slope : 0;
            return [cx + x, Math.max(0, (y + (k > 0 ? dy : 0) + top - slope) * tall), cz + z];
        };
        for (let k = 0; k < levels.length - 1; k++) {
            for (let i = 0; i < segs; i++) {
                const a = at(k, i), b = at(k, i + 1), c = at(k + 1, i), d = at(k + 1, i + 1);
                pos.push(...a, ...c, ...b, ...b, ...c, ...d);
            }
        }
        // the top: a fan from its middle, a little below the rim's high side
        const k = levels.length - 1;
        const mid = [cx, (1 - slope * 0.9) * tall, cz];
        for (let i = 0; i < segs; i++) pos.push(...mid, ...at(k, i + 1), ...at(k, i));
    };
    // one tall crag and smaller ones leaning on it; every crag's foot inside the circle that blocks
    const turn = rand() * Math.PI * 2;
    // one broad butte and two low spurs well below its top (crags of like height left a dark slot between)
    crag(0, 0, 0.62, 1);
    for (const [ang, dist, size, tall] of [[0, 0.42, 0.3, 0.45], [2.7, 0.44, 0.24, 0.28]]) {
        crag(Math.cos(turn + ang) * dist, Math.sin(turn + ang) * dist, size, tall);
    }
    // scree: a few fallen blocks at the foot
    for (let s = 0; s < 9; s++) {
        const a = turn + s * 0.7 + rand() * 0.5, d = 0.66 + rand() * 0.16, r = 0.05 + rand() * 0.05;
        // rubble: odd-shaped chunks, each squashed and turned its own way (flat dodecahedra read as hex discs)
        const blk = new THREE.IcosahedronGeometry(r, 0).toNonIndexed();
        blk.scale(0.7 + rand() * 0.6, 0.45 + rand() * 0.4, 0.7 + rand() * 0.6);
        blk.rotateY(rand() * Math.PI);
        blk.rotateZ((rand() - 0.5) * 0.6);
        blk.translate(Math.cos(a) * d, r * 0.35, Math.sin(a) * d);
        const p = blk.attributes.position.array;
        for (let i = 0; i < p.length; i++) pos.push(p[i]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const talus = new THREE.Color(0xb0703c);
    const cliffs = [0xd8843e, 0xc8732f, 0xe3964e].map(c => new THREE.Color(c)); // orange sandstone in bands, apart from the red rock (tan went olive under the blue sky fill)
    const top = new THREE.Color(0xdc9a58); // (redder read as the red rocks)
    const c = new THREE.Color();
    return paint(g, (x, y, z, ny) => {
        if (ny > 0.8 && y > 0.3) return c.copy(top).multiplyScalar(0.92 + hash3(x, y, z) * 0.14);
        if (ny > 0.55) return c.copy(top).multiplyScalar(0.85 + hash3(x, y, z) * 0.12);
        if (y < 0.06) return talus;
        // strata warped round the butte, three soft bands, each face a touch varied
        const a = Math.atan2(z, x);
        const band = Math.floor((y + Math.sin(a * 3 + seed) * 0.05) * 4.2) % 3;
        return c.copy(cliffs[band]).multiplyScalar(0.94 + hash3(x, y, z) * 0.1);
    });
}

/**
 * A ribbed column of `radius` from y0 to y1 with a domed top: a saguaro's trunk or arm. Its 12 sides
 * alternate in and out, so the ribs catch the light in stripes.
 */
function ribbed(radius, y0, y1) {
    const g = new THREE.CylinderGeometry(radius, radius * 1.05, y1 - y0, 16, 1, true); // one band: the ribs run its height
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const a = Math.atan2(pos.getZ(i), pos.getX(i));
        const k = Math.round((a / (Math.PI * 2)) * 16);
        const rib = (k & 1) ? 0.76 : 1; // deep grooves: at 0.9 the ribs didn't show
        pos.setX(i, pos.getX(i) * rib);
        pos.setZ(i, pos.getZ(i) * rib);
    }
    g.translate(0, (y0 + y1) / 2, 0);
    const dome = new THREE.SphereGeometry(radius, 16, 3, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.translate(0, y1, 0);
    return mergeGeometries([g.toNonIndexed(), dome.toNonIndexed()]);
}

/**
 * A saguaro, height 1 in its true proportions (placed at one scale on all axes: stretched to the prop's
 * height alone, its arms flattened into slabs against the trunk): a ribbed trunk, two arms that leave it
 * level, bend at a round elbow and rise.
 */
function cactusGeo() {
    const green = new THREE.Color(0x4a7a3a);
    const light = new THREE.Color(0x5f9447);
    const groove = new THREE.Color(0x355c2c);
    const ribs = (x, y, z) => {
        const k = Math.round((Math.atan2(z, x) / (Math.PI * 2)) * 32);
        if (k & 1) return groove; // between ribs
        return x > 0 ? light : green;
    };
    const parts = [paint(ribbed(0.1, 0, 1), ribs)];
    const plain = () => green;
    // arms reaching well out and rising most of the way up the trunk (short stubs read as a plain post)
    for (const [side, y0, h] of [[1, 0.34, 0.42], [-1, 0.46, 0.32]]) {
        const out = new THREE.CylinderGeometry(0.066, 0.074, 0.2, 8, 1, true);
        out.rotateZ(side * Math.PI / 2);
        out.translate(side * 0.18, y0, 0);
        parts.push(paint(out, plain));
        const elbow = new THREE.SphereGeometry(0.068, 8, 4);
        elbow.translate(side * 0.27, y0, 0);
        parts.push(paint(elbow, plain));
        const up = paint(ribbed(0.068, y0, y0 + h), ribs);
        up.translate(side * 0.27, 0, 0);
        parts.push(up);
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

/**
 * Bleached remains half sunk in the sand (two crossed sticks and a ball read as a target marker):
 * variant 0 a whole skeleton (a horned skull, a bowed spine of vertebrae, a ribcage arching out of the
 * ground both sides), variant 1 scattered bones (the skull, a knobbed thigh bone, two loose ribs). About
 * 2 across.
 */
function bonesGeo(variant) {
    const bone = new THREE.Color(0xe6dcc4);
    const shade = new THREE.Color(0xc2b597); // undersides only a little darker: near-black ones read as charred
    const hole = new THREE.Color(0x3a2e24);
    const parts = [];
    const tint = (g, c = bone) => paint(g, (x, y, z, ny) => (ny < -0.5 ? shade : c));
    const tube = (pts, r, segs = 5) => tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), segs, r, 5, false));
    const ball = (x, y, z, r, c = bone) => {
        const b = new THREE.SphereGeometry(r, 6, 4);
        b.translate(x, y, z);
        return tint(b, c);
    };
    const merged = (g) => mergeGeometries(g.map(q => (q.index ? q.toNonIndexed() : q)));
    // A steer's skull, snout along +x: a broad brow at the back, a long narrow snout, horns sweeping out
    // sideways from the brow and turning up at the tips (forward horns read as a crab's pincers).
    const skull = (x, z, turn, k = 1) => {
        const g = [];
        const brow = new THREE.SphereGeometry(0.2, 7, 5);
        brow.scale(0.9, 0.6, 1.1);
        g.push(tint(brow));
        const snout = new THREE.CylinderGeometry(0.11, 0.17, 0.46, 6);
        snout.rotateZ(-Math.PI / 2);
        snout.scale(1, 0.55, 1);
        snout.translate(0.3, -0.02, 0);
        g.push(tint(snout));
        for (const side of [-1, 1]) {
            g.push(tube([[-0.06, 0.05, side * 0.16], [-0.1, 0.1, side * 0.45], [-0.04, 0.22, side * 0.7], [0.08, 0.42, side * 0.78]], 0.065, 8));
            g.push(ball(0.1, 0.07, side * 0.12, 0.06, hole)); // eye socket
        }
        g.push(ball(0.53, 0.0, 0, 0.05, hole)); // nose
        const m = merged(g);
        m.scale(k, k, k);
        m.rotateY(turn);
        m.translate(x, 0.05, z);
        return m;
    };
    // A long bone from a to b: one big ball head at a, a pair of small knobs at b (two pairs read as a
    // cartoon dog bone).
    const longBone = (x0, z0, x1, z1, r = 0.045) => {
        const dx = x1 - x0, dz = z1 - z0, n = Math.hypot(dx, dz), px = -dz / n, pz = dx / n;
        const g = [tube([[x0, 0.03, z0], [x1, 0.03, z1]], r, 2)];
        g.push(ball(x0 - dx / n * 0.05, 0.05, z0 - dz / n * 0.05, r * 2.3));
        for (const k of [-1, 1]) g.push(ball(x1 + dx / n * 0.02 + px * k * r, 0.03, z1 + dz / n * 0.02 + pz * k * r, r * 1.4));
        return g;
    };
    // Vertebrae with wings out to the sides (balls on a string read as beads or a caterpillar).
    const spineOf = (n, x0, step, h, into) => {
        const sp = [];
        for (let i = 0; i < n; i++) sp.push([x0 - i * step, h + Math.sin(i / Math.max(1, n - 1) * Math.PI) * 0.06, Math.sin(i * 0.6) * 0.03]);
        into.push(tube(sp, 0.045, n * 2));
        for (const [x, y, z] of sp) {
            const v = new THREE.BoxGeometry(0.1, 0.1, 0.1);
            v.translate(x, y + 0.02, z);
            into.push(tint(v));
            into.push(tube([[x, y + 0.02, z - 0.14], [x, y + 0.05, z], [x, y + 0.02, z + 0.14]], 0.025, 2));
            into.push(tube([[x, y, z], [x - 0.05, y + 0.12, z]], 0.022, 1));
        }
        return sp;
    };
    if (variant === 0) {
        // A whole carcass, about two player heights long: a ribcage arching up out of the sand like a
        // barrel and sweeping back toward the tail (straight ribs at one angle read as a fishbone), a
        // pelvis, the legs splayed out to the sides, the skull thrown off to one side.
        const sp = spineOf(10, 0.8, 0.19, 0.04, parts);
        for (let i = 1; i < 7; i++) {
            const [x, y] = sp[i], k = 1.05 - (i - 1) * 0.1;
            for (const side of [-1, 1]) {
                parts.push(tube([[x, y, 0], [x - 0.02, y + 0.24 * k, side * 0.2 * k], [x - 0.1, y + 0.32 * k, side * 0.46 * k], [x - 0.22, 0.12 * k, side * 0.66 * k], [x - 0.3, -0.06, side * 0.72 * k]], 0.055, 8));
            }
        }
        // the pelvis: two broad wings across the spine near the tail
        const [px, py] = sp[8];
        for (const side of [-1, 1]) {
            const wing = new THREE.SphereGeometry(0.2, 6, 4);
            wing.scale(0.9, 0.35, 1.3);
            wing.rotateY(side * 0.5);
            wing.translate(px, py + 0.04, side * 0.22);
            parts.push(tint(wing));
        }
        // the legs, splayed out from shoulder and hip
        parts.push(...longBone(0.45, 0.65, 0.75, 1.3, 0.06), ...longBone(0.4, -0.65, 0.6, -1.35, 0.06));
        parts.push(...longBone(px, 0.45, px - 0.2, 1.15, 0.06), ...longBone(px - 0.05, -0.45, px - 0.4, -1.1, 0.06));
        parts.push(skull(1.35, 0.3, 0.5, 1.1));
    } else {
        // Scattered, at the same size as the whole carcass's bones: the skull, a leg bone, a few
        // vertebrae still strung together and two loose ribs, close together.
        parts.push(skull(0.35, -0.25, 2.4, 0.95));
        parts.push(...longBone(-0.55, 0.3, -0.05, 0.5));
        for (const [x, z] of [[-0.1, 0.05], [-0.3, -0.05], [-0.15, -0.25]]) {
            const v = new THREE.DodecahedronGeometry(0.09);
            v.translate(x, 0.04, z);
            parts.push(tint(v));
        }
        parts.push(tube([[-0.55, 0.0, -0.2], [-0.4, 0.07, -0.42], [-0.1, 0.03, -0.5]], 0.04, 6));
        parts.push(tube([[0.3, 0.0, 0.35], [0.5, 0.07, 0.25], [0.6, 0.02, 0.02]], 0.04, 6));
    }
    return merged(parts);
}

/**
 * An ice sheet, radius about 1, flat on the ground: one smooth sheet with a ragged edge, its look all in
 * iceTexture (plates with dark gaps between them read as broken paving, not ice). UVs are planar, so each
 * instance's turn shows the texture a different way round.
 */
function iceGeo(seed) {
    const segs = 40;
    const edge = (a) => 0.9 + hash3(Math.cos(a) * 9, seed, Math.sin(a) * 9) * 0.18;
    const pos = [], uv = [];
    const rings = [0, 0.5, 0.85, 1];
    const at = (k, i) => {
        const a = (i / segs) * Math.PI * 2, r = rings[k] * edge(a);
        return [Math.cos(a) * r, Math.sin(a) * r];
    };
    const vert = (k, i) => {
        const [x, z] = at(k, i);
        pos.push(x, 0, z);
        uv.push(x * 0.5 + 0.5, 0.5 - z * 0.5);
    };
    for (let k = 0; k < rings.length - 1; k++) {
        for (let i = 0; i < segs; i++) {
            if (k > 0) { vert(k, i); vert(k, i + 1); vert(k + 1, i + 1); } // wound to face up
            vert(k, i); vert(k + 1, i + 1); vert(k + 1, i);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
}

/**
 * A frozen pond's face, painted once: deep blue-green where the ice is thick, paler toward a frosted rim,
 * cloudy patches and a few trapped bubbles, white hairline cracks (fractured ice turns white along the
 * break) with a faint frosted halo, and fine skate-like scratches.
 */
function iceTexture() {
    const size = 512, c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const rand = rng(77);
    const mid = size / 2;
    const deep = ctx.createRadialGradient(mid, mid, 0, mid, mid, mid);
    deep.addColorStop(0, '#2f6f8f');
    deep.addColorStop(0.55, '#4a8fb0');
    deep.addColorStop(0.82, '#86bfd8');
    deep.addColorStop(0.93, '#cfe8f3');
    deep.addColorStop(1, '#eef7fb');
    ctx.fillStyle = deep;
    ctx.fillRect(0, 0, size, size);
    // cloudy frost and darker deep patches
    for (let i = 0; i < 26; i++) {
        const x = rand() * size, y = rand() * size, r = 20 + rand() * 70, light = rand() < 0.6;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, light ? 'rgba(220,240,250,0.22)' : 'rgba(20,60,90,0.25)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // scratches
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(235,248,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 160; i++) {
        const x = rand() * size, y = rand() * size, a = rand() * Math.PI, l = 10 + rand() * 40;
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (rand() - 0.5) * 8, y + Math.sin(a) * l * 0.5 + (rand() - 0.5) * 8, x + Math.cos(a) * l, y + Math.sin(a) * l);
    }
    ctx.stroke();
    // cracks: jagged runs from inside the sheet, branching; a frosted halo, then the white line
    const runs = [];
    const crack = (x, y, a, len, depth) => {
        const pts = [[x, y]];
        for (let d = 0; d < len; d += 6 + rand() * 8) {
            a += (rand() - 0.5) * 0.7;
            x += Math.cos(a) * 9; y += Math.sin(a) * 9;
            pts.push([x, y]);
            if (depth < 2 && rand() < 0.07) crack(x, y, a + (rand() < 0.5 ? 1 : -1) * (0.6 + rand() * 0.6), len * 0.4, depth + 1);
        }
        runs.push({ pts, w: depth === 0 ? 1.8 : depth === 1 ? 1.1 : 0.7 });
    };
    for (let i = 0; i < 7; i++) {
        const a = rand() * Math.PI * 2, r = rand() * 60;
        crack(mid + Math.cos(a) * r, mid + Math.sin(a) * r, a + (rand() - 0.5) * 0.8, 120 + rand() * 120, 0);
    }
    for (const [style, extra] of [['rgba(225,242,252,0.18)', 4], ['rgba(245,252,255,0.85)', 0]]) {
        ctx.strokeStyle = style;
        for (const r of runs) {
            ctx.lineWidth = r.w + extra;
            ctx.beginPath();
            r.pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.stroke();
        }
    }
    // trapped bubbles
    for (let i = 0; i < 40; i++) {
        const x = mid + (rand() - 0.5) * size * 0.7, y = mid + (rand() - 0.5) * size * 0.7, r = 1 + rand() * 2.5;
        ctx.fillStyle = 'rgba(240,250,255,0.5)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
}

/**
 * A quicksand pool, radius about 1, flat on the ground: the ground's own sand (its texture, lined up with
 * the ground's) wet, darker and greyer toward the middle, fading into the dry ground at its ragged rim.
 * The colours here only tint the ground's texture (quicksandMaterial).
 */
function pitGeo(seed) {
    // ring radii, close together at the rim (the crust's crisp inner edge)
    const ringAt = [0, 0.15, 0.3, 0.45, 0.6, 0.7, 0.76, 0.8, 0.92, 0.97, 1];
    const segs = 48, rings = ringAt.length - 1;
    const rand = rng(seed);
    // a soft wavy rim: a few slow waves round it (a random wobble a segment made a spiky star)
    const waves = [2, 3, 5].map(k => ({ k, a: 0.03 + rand() * 0.04, ph: rand() * Math.PI * 2 }));
    const wob = Array.from({ length: segs }, (_, i) => 0.95 + waves.reduce((s, w) => s + w.a * Math.sin(w.k * (i / segs) * Math.PI * 2 + w.ph), 0));
    const pos = [], col = [];
    // wet sand: darker and greyer (a grey-blue tint takes the sand's orange down), the dunes still showing;
    // a dark warm tint alone read as a shadow
    // (linear factors on the sand's own colour: a hex tint is turned linear, and 0x6c6c72 took the sand to 15%)
    const wet = new THREE.Color().setRGB(0.6, 0.6, 0.63, THREE.LinearSRGBColorSpace);
    const crust = new THREE.Color().setRGB(1.35, 1.3, 1.2, THREE.LinearSRGBColorSpace); // the dried crust round its edge, paler than the sand
    const dry = new THREE.Color(0xffffff);
    const c = new THREE.Color();
    const at = (b, i) => {
        const a = (i / segs) * Math.PI * 2;
        const r = ringAt[b] * wob[i % segs];
        return [Math.cos(a) * r, 0, Math.sin(a) * r];
    };
    const vert = (b, i) => {
        pos.push(...at(b, i));
        const t = ringAt[b];
        // the wet middle,
        // then a pale crust ring with a crisp inner edge, so it reads as a pool's rim and not a shadow's soft edge,
        // fading out into the dry ground
        if (t < 0.76) c.copy(wet).multiplyScalar(t < 0.3 ? 0.92 + t * 0.27 : 1);
        else if (t < 0.8) c.copy(wet).lerp(crust, (t - 0.76) / 0.04);
        else c.copy(crust).lerp(dry, THREE.MathUtils.smoothstep(t, 0.92, 1));
        col.push(c.r, c.g, c.b);
    };
    for (let b = 0; b < rings; b++) {
        for (let i = 0; i < segs; i++) {
            if (b > 0) { vert(b, i); vert(b, i + 1); vert(b + 1, i + 1); } // wound to face up
            vert(b, i); vert(b + 1, i + 1); vert(b + 1, i);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    return g;
}

/**
 * The quicksand's material: the ground's maps sampled at the world position the ground samples there
 * (a 10000-unit plane centred on 0, its maps repeated 16 times: game.init3D, texture-generator.js), so
 * the dunes run on across the pool; a little smoother than dry sand, for a wet sheen.
 */
function quicksandMaterial(maps) {
    const mat = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.6, metalness: 0, // a soft wet sheen (0.42 drew glassy streaks) catches the light, which a shadow never does (0.32 read as a glossy puddle)
        map: maps.map, normalMap: maps.normalMap, normalScale: new THREE.Vector2(0.3, 0.3), // wet sand settles smooth: the ripples faint (a shadow keeps them all)
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });
    mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader.replace(
            '#include <project_vertex>',
            `#include <project_vertex>
            vec4 qsWp = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
                qsWp = instanceMatrix * qsWp;
            #endif
            qsWp = modelMatrix * qsWp;
            vec2 qsUv = vec2((qsWp.x + 5000.0) / 625.0, (5000.0 - qsWp.z) / 625.0);
            vMapUv = qsUv;
            vNormalMapUv = qsUv;`
        );
        // wet sand is grey: the sand's colour taken out where the tint darkens it (a tint alone kept it orange)
        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            float qsWet = clamp((1.0 - vColor.g) * 2.2, 0.0, 1.0);
            float qsLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            diffuseColor.rgb = mix(diffuseColor.rgb, qsLum * vec3(0.94, 0.97, 1.06), qsWet * 0.5); // half: fully grey read as another material`
        );
    };
    mat.userData.sharedMaps = true;
    mat.customProgramCacheKey = () => 'vh-quicksand';
    return mat;
}


/** A soft round darkening under each solid where it meets the ground (the shadow map alone left feet lit). */
function contactShadowTexture() {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const d = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
            const a = Math.max(0, 1 - d);
            const i = (y * size + x) * 4;
            data[i] = data[i + 1] = data[i + 2] = 0;
            data[i + 3] = Math.round(255 * a * a);
        }
    }
    const t = new THREE.DataTexture(data, size, size);
    t.needsUpdate = true;
    return t;
}

/** Shared cut-away uniforms: up to two players' centres. */
export const cut = {
    // xyz: a player's centre; w: 1 while that slot is in use (an unused slot cuts nothing)
    uCutFocus: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] },
    uCutRadius: { value: 80 }
};

function cutAway(mat) {
    // Front faces into the shadow map: three's default (back faces) put the bottoms of props
    // standing on the ground at the ground's own depth, so the shadow began a gap away from the base
    mat.shadowSide = THREE.FrontSide;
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
            uniform vec4 uCutFocus[2];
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
                    if (uCutFocus[i].w < 0.5) continue;
                    vec3 ab = uCutFocus[i].xyz - cameraPosition;
                    float t = dot(vCutWorld - cameraPosition, ab) / max(dot(ab, ab), 1.0);
                    if (t > 0.0 && t < 0.96) {
                        float d = distance(vCutWorld, cameraPosition + ab * t);
                        float k = 1.0 - smoothstep(uCutRadius * 0.55, uCutRadius, d);
                        if (k > cutBayer(gl_FragCoord.xy)) discard;
                    }
                }`
        ).replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            // a dim fill of the prop's own colour: the cursor light alone left every face turned from it
            // pitch black (read as holes and missing chunks); far under the bloom threshold, and capped so
            // snow far from the light stays dim (in full it read as glowing paper)
            totalEmissiveRadiance += diffuseColor.rgb * min(1.0, 0.25 / max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 1e-3))) * 0.16; // scaled whole: capping each channel turned orange olive`
        );
    };
    mat.customProgramCacheKey = () => 'vh-obstacle-cut';
    return mat;
}

/** Prop kinds: geometry, material and how one instance is placed. */
function kinds(biomeId) {
    const rough = (extra = {}) => cutAway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true, ...extra }));
    const plain = (extra = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true, ...extra });
    const out = {};
    if (biomeId === 'snow') {
        out.boulder = { geos: [boulderGeo(11, SNOW_ROCK), boulderGeo(12, SNOW_ROCK), boulderGeo(13, SNOW_ROCK)], mat: rough(), solid: true, place: s => [s.r, s.r, s.r] };
        out.pine = { geos: [pineGeo()], mat: rough(), solid: true, place: s => [s.r * 2.3, s.h, s.r * 2.3] };
        out.mound = { geos: [moundGeo()], mat: plain(), place: d => [28 * d.s, 28 * d.s, 22 * d.s] };
        out.shard = { geos: [shardGeo()], mat: plain({ roughness: 0.3 }), place: d => [18 * d.s, 15 * d.s, 18 * d.s] };
        // smooth and glossy: the cursor light glints off it, as off ice
        out.ice = { geos: [iceGeo(3)], mat: new THREE.MeshStandardMaterial({ map: iceTexture(), roughness: 0.3 /* 0.12 blew the glint out into a glowing blob */, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), zone: true };
    } else if (biomeId === 'desert') {
        out.mesa = { geos: [mesaGeo(21), mesaGeo(22)], mat: rough(), solid: true, place: s => [s.r * 1.25, s.h * 0.95, s.r * 1.25] }; // the butte's foot meets the collision circle; a little lower than wide (as tall read as a block)
        out.rock = { geos: [boulderGeo(23, RED_ROCK), boulderGeo(24, RED_ROCK), boulderGeo(25, RED_ROCK)], mat: rough(), solid: true, place: s => [s.r, s.r, s.r] };
        out.cactus = { geos: [cactusGeo()], mat: rough(), solid: true, place: s => [s.h, s.h, s.h] }; // trunk radius 0.1 of its height: 7-12 inside the 16 it blocks
        out.bones = { geos: [bonesGeo(0), bonesGeo(1)], mat: plain(), place: d => [34 * d.s, 34 * d.s, 34 * d.s] };
        out.pebble = { geos: [pebbleGeo(0x9b7a55)], mat: plain(), place: d => [7 * d.s, 7 * d.s, 7 * d.s] };
        out.quicksand = { geos: [pitGeo(5)], mat: quicksandMaterial(TextureGenerator.generateGroundMaps('desert')), zone: true };
    } else {
        out.boulder = { geos: [boulderGeo(37), boulderGeo(31), boulderGeo(43)], mat: rough(), solid: true, place: s => [s.r * 1.0, s.r, s.r * 1.0] };
        out.tree = { geos: [treeGeo(41), stumpGeo()], mat: rough(), solid: true, pick: s => (s.h < 60 ? 1 : 0), place: s => (s.h < 60 ? [s.r, s.h, s.r] : [s.h, s.h, s.h]) }; // trunk radius 0.13 of its height: 12-18 inside the 20-26 it blocks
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
        this.cut = cut; // the lab's look check reads and sets these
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
                mesh.userData = { kind: def.kind, items: mine }; // the lab's look checks find a prop's instance here
                this.group.add(mesh);
            });
        };

        // contact shadows: one soft dark disc under every solid, a single draw
        if (layout.solids.length) {
            const disc = new THREE.PlaneGeometry(2, 2);
            disc.rotateX(-Math.PI / 2);
            const mat = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), color: 0x000000, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
            const mesh = new THREE.InstancedMesh(disc, mat, layout.solids.length);
            layout.solids.forEach((s, i) => {
                p.set(s.x, 0.8, s.y);
                sc.setScalar(s.r * 1.35);
                m.compose(p, q.identity(), sc);
                mesh.setMatrixAt(i, m);
            });
            mesh.instanceMatrix.needsUpdate = true;
            mesh.frustumCulled = false;
            mesh.renderOrder = 1;
            mesh.userData = { kind: 'contact', items: layout.solids };
            this.group.add(mesh);
        }

        const by = (list, kind) => list.filter(o => o.kind === kind);
        for (const [kind, def] of Object.entries(defs)) {
            def.kind = kind;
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
            cut.uCutFocus.value[n++].set(pl.x + pl.width / 2, 24, pl.y + pl.height / 2, 1);
        }
        for (; n < 2; n++) cut.uCutFocus.value[n].set(0, 0, 0, 0);
    }

    clear() {
        for (const child of [...this.group.children]) {
            this.group.remove(child);
            child.geometry.dispose();
            if (child.material) {
                if (child.material.map && !child.material.userData.sharedMaps) child.material.map.dispose(); // the quicksand's are the ground's
                child.material.dispose();
            }
            if (child.dispose) child.dispose();
        }
    }
}
