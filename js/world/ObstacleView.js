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
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, boundaryRadius } from './obstacles.js';
import { TextureGenerator } from '../texture-generator.js';
import { groundH } from './terrain.js';
import { upLit } from './upLit.js';
import { EdgeArcs } from './EdgeArcs.js';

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
const LICHEN = new THREE.Color(0xa8a68a);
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
    const g = new THREE.IcosahedronGeometry(1, 1); // 80 faces: flat-shaded, a cut stone (180 drew 11k triangles for the canyon's rubble alone)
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
 * A plains boulder with no facets (split-stone faces read as a triangulated mesh on the grass): a finer
 * icosphere pushed out by three sizes of smooth noise, its vertices joined so the normals are smooth, coloured
 * per vertex (grey stone, darker low down, moss on the tops in soft patches). Weathered field stone, rounded.
 */
function smoothBoulderGeo(seed, look = PLAINS_ROCK) {
    let g = new THREE.IcosahedronGeometry(1, 3); // 320 faces (180 showed a polygon's outline and triangles in the snow's cap)
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g = mergeVertices(g);
    const pos = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const lump = valueNoise3(v.x * 1.3, v.y * 1.3, v.z * 1.3, seed) - 0.5;
        const mid = valueNoise3(v.x * 3, v.y * 3, v.z * 3, seed + 1) - 0.5;
        const fine = valueNoise3(v.x * 7, v.y * 7, v.z * 7, seed + 2) - 0.5;
        v.multiplyScalar(1 + 0.45 * lump + 0.16 * mid + 0.05 * fine); // (gentler read as soap)
        if (v.y < -0.3) v.y = -0.3 + (v.y + 0.3) * 0.25;
        pos.setXYZ(i, v.x, v.y, v.z);
    }
    const rand = rng(seed);
    g.rotateX((rand() - 0.5) * 0.5);
    g.rotateZ((rand() - 0.5) * 0.5);
    g.scale(1, 0.72, 1);
    g.translate(0, 0.22, 0);
    g.computeVertexNormals();
    const nor = g.attributes.normal;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ny = nor.getY(i);
        const m = valueNoise3(x * 2.2, y * 2.2, z * 2.2, seed + 5);
        const speck = valueNoise3(x * 9, y * 9, z * 9, seed + 6);
        c.copy(look.dark).lerp(look.stone, 0.3 + m * 0.6 + speck * 0.15);
        // hollows darker, as dirt and shade gather there; pale lichen specks on the stone
        const r0 = Math.hypot(x, (y - 0.22) / 0.72, z), dent = valueNoise3(x * 3, y * 3, z * 3, seed + 1);
        c.multiplyScalar(0.8 + dent * 0.35 + Math.min(0.1, r0 * 0.05));
        if (look.patchy !== false && valueNoise3(x * 14, y * 14, z * 14, seed + 7) > 0.78) c.lerp(LICHEN, 0.6); // (none in the snow: olive patches read as a bug)
        c.multiplyScalar(THREE.MathUtils.lerp(0.75, 1, THREE.MathUtils.smoothstep(y, -0.05, 0.4)));
        const patch = THREE.MathUtils.smoothstep(valueNoise3(x * 2.5, y * 2.5, z * 2.5, seed + 9), 0.4, 0.7);
        if (look.patchy === false) {
            // one clean cap of snow on top, and snow piled against the foot (a snowy rock is bare only on its sides)
            c.lerp(look.cap, THREE.MathUtils.smoothstep(ny + (patch - 0.5) * 0.25, 0.76, 0.8)); // a crisp lower edge (a soft one read as a smear) // the top only (from the sides down read as a snowball)
            c.lerp(look.cap, (1 - THREE.MathUtils.smoothstep(y, 0.02, 0.1)) * 0.8); // only the very foot
        } else c.lerp(look.cap, THREE.MathUtils.smoothstep(ny, 0.35, 0.85) * patch * 0.8);
        col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    return g;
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

/**
 * A pine, height 1. `far` for the forest's back rows: three whorls and no trunk (hidden behind the front rows),
 * 60 triangles to the near one's 122 (the edge drew 374 pines of 180 a frame, three times with the shadows).
 */
function pineGeo(far = false, field = false) {
    const bark = new THREE.Color(0x4a3628);
    const needle = new THREE.Color(0x2f5a3e);
    const needleDark = new THREE.Color(0x203f2d);
    const under = new THREE.Color(0x182e22);
    const parts = [];
    if (!far) {
        const trunk = new THREE.CylinderGeometry(0.07, 0.13, 0.4, 5, 1, true);
        trunk.translate(0, 0.2, 0);
        parts.push(paint(trunk, () => bark));
    }
    // whorls, each smaller and higher, overlapping so no gap shows the trunk from above
    const tiers = far ? [[1.0, 0.14, 0.34], [0.72, 0.4, 0.3], [0.4, 0.66, 0.34]]
        : [[1.0, 0.14, 0.26], [0.84, 0.3, 0.24], [0.67, 0.46, 0.22], [0.5, 0.61, 0.2], [0.32, 0.75, 0.25]];
    const segN = far ? [5, 5, 5] : field ? [9, 9, 7, 7, 7] : [6, 6, 6, 5, 5]; // (the field's few pines up close keep every bough)
    tiers.forEach(([r, y, h], ti) => {
        const segs = segN[ti];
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

/** A pine's shadow stand-in, height 1: two whorls of five boughs, 40 triangles (drawn into the shadow maps only). */
function pineShadowGeo() {
    const dark = new THREE.Color(0x203f2d);
    return mergeGeometries([pineTier(1.0, 0.14, 0.4, 5, 40), pineTier(0.62, 0.46, 0.5, 5, 41)].map(g => paint(g, () => dark))); // (painted: the attributes its material expects)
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
    const g = new THREE.CylinderGeometry(radius, radius * 1.05, y1 - y0, 12, 1, true); // one band: the ribs run its height
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const a = Math.atan2(pos.getZ(i), pos.getX(i));
        const k = Math.round((a / (Math.PI * 2)) * 12);
        const rib = (k & 1) ? 0.76 : 1; // deep grooves: at 0.9 the ribs didn't show
        pos.setX(i, pos.getX(i) * rib);
        pos.setZ(i, pos.getZ(i) * rib);
    }
    g.translate(0, (y0 + y1) / 2, 0);
    const dome = new THREE.SphereGeometry(radius, 12, 2, 0, Math.PI * 2, 0, Math.PI / 2);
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
        const k = Math.round((Math.atan2(z, x) / (Math.PI * 2)) * 24);
        if (k & 1) return groove; // between ribs
        return x > 0 ? light : green;
    };
    const parts = [paint(ribbed(0.1, 0, 1), ribs)];
    const plain = () => green;
    // arms reaching well out and rising most of the way up the trunk (short stubs read as a plain post)
    for (const [side, y0, h] of [[1, 0.34, 0.42], [-1, 0.46, 0.32]]) {
        const out = new THREE.CylinderGeometry(0.066, 0.074, 0.2, 6, 1, true);
        out.rotateZ(side * Math.PI / 2);
        out.translate(side * 0.18, y0, 0);
        parts.push(paint(out, plain));
        const elbow = new THREE.SphereGeometry(0.068, 6, 3);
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
    const greens = [0x5a8a3a, 0x6e9a44, 0x4f7d34].map(c => new THREE.Color(c)); // (darker read as black splats at night)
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

/** A patch of wild flowers, about unit radius: thin stems, each under a small bright bloom of one colour. */
function flowersGeo(color, seed) {
    const rand = rng(seed);
    const stem = new THREE.Color(0x3f6b2c), bloom = new THREE.Color(color), heart = new THREE.Color(0xe8c040);
    const parts = [];
    for (let i = 0; i < 9; i++) {
        const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * 0.9, h = 0.5 + rand() * 0.5;
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        const st = new THREE.CylinderGeometry(0.025, 0.035, h, 3);
        st.translate(x, h / 2, z);
        parts.push(paint(st, () => stem));
        const head = new THREE.IcosahedronGeometry(0.13, 0);
        head.scale(1, 0.55, 1);
        head.translate(x, h, z);
        parts.push(paint(head, (px, py, pz, ny) => (ny > 0.8 ? heart : bloom)));
    }
    return mergeGeometries(parts);
}

/** A low leafy bush, about unit radius and 0.7 tall: a few lumpy clusters, lighter on top and dark beneath. */
function bushGeo(seed) {
    const rand = rng(seed);
    const leaf = [0x4e7f34, 0x5a8c3a, 0x44702e].map(c => new THREE.Color(c));
    const shade = new THREE.Color(0x24401c);
    const parts = [];
    for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + rand(), d = i === 0 ? 0 : 0.45 + rand() * 0.2;
        const r = i === 0 ? 0.55 : 0.35 + rand() * 0.12;
        const g = new THREE.IcosahedronGeometry(1, 1);
        jitter(g, 0.22, seed * 7 + i, false);
        g.scale(r, r * 0.8, r);
        g.translate(Math.cos(a) * d, r * 0.65, Math.sin(a) * d);
        const c = leaf[i % leaf.length];
        parts.push(paint(g, (px, py, pz, ny) => (ny < -0.2 ? shade : c.clone().multiplyScalar(0.9 + hash3(px, py, pz) * 0.2))));
    }
    return mergeGeometries(parts);
}

const SNOW_GROUND = new THREE.Color(0xa6b0c4);
/** Snow heaped on the ground: white on top, the ground's own tone at its rim, so no edge shows. */
const heaped = (top) => (x, y) => SNOW_GROUND.clone().lerp(SNOW, THREE.MathUtils.smoothstep(y, 0, top));

/* ---- Snow biome props: what pokes through and lies under the snow ---- */

/** Dry grass poking through the snow, about unit radius: thin straw blades, splayed. */
function deadGrassGeo(seed) {
    const rand = rng(seed);
    // pale bleached straw, standing mostly upright, lit like the ground (dark bases and splayed, self-shaded
    // blades read as a black spider)
    const straw = [0xbcae88, 0xaa9c76, 0xc8ba94, 0xa49470].map(c => new THREE.Color(c));
    const parts = [];
    for (let i = 0; i < 16; i++) {
        const a = rand() * Math.PI * 2, d = 0.04 + rand() * 0.2, h = 0.4 + rand() * 0.55;
        const blade = new THREE.ConeGeometry(0.025, h, 3, 1, true);
        blade.translate(0, h / 2, 0);
        blade.rotateZ(0.15 + rand() * 0.45); // fanned out (upright, the tuft read as one sliver)
        blade.rotateY(-a);
        blade.translate(Math.cos(a) * d, -0.02, Math.sin(a) * d);
        const c = straw[i % straw.length];
        parts.push(paint(blade, (x, y) => c.clone().multiplyScalar(0.85 + y * 0.2)));
    }
    const g = mergeGeometries(parts);
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    return g;
}

/** A bare winter shrub, about unit radius and 0.9 tall: dark twigs forking up from one root, snow on the forks. */
function bareShrubGeo(seed) {
    const rand = rng(seed);
    const wood = new THREE.Color(0x3a2c22), woodLight = new THREE.Color(0x56443a);
    const parts = [];
    const twig = (x, y, z, len, r, tilt, yaw, depth) => {
        const g = new THREE.CylinderGeometry(r * 0.6, r, len, 3, 1, true); // (ends never seen)
        g.translate(0, len / 2, 0);
        g.rotateZ(tilt);
        g.rotateY(yaw);
        g.translate(x, y, z);
        parts.push(paint(g, (px, py, pz, ny) => (ny > 0.55 ? SNOW : (hash3(px * 9, py * 9, pz * 9) < 0.5 ? wood : woodLight))));
        if (depth > 0) {
            const tx = x + Math.sin(tilt) * len * Math.cos(-yaw) * -1, ty = y + Math.cos(tilt) * len, tz = z + Math.sin(tilt) * len * Math.sin(-yaw) * -1;
            for (let k = 0; k < 2; k++) twig(tx, ty, tz, len * (0.55 + rand() * 0.2), r * 0.6, tilt + (k ? 0.5 : -0.5) + (rand() - 0.5) * 0.3, yaw + (rand() - 0.5) * 1.2, depth - 1);
        }
    };
    for (let i = 0; i < 4; i++) twig((rand() - 0.5) * 0.15, 0, (rand() - 0.5) * 0.15, 0.4 + rand() * 0.2, 0.045, 0.2 + rand() * 0.35, (i / 4) * Math.PI * 2 + rand(), 2);
    return mergeGeometries(parts);
}

/** A fallen log half sunk in snow, 2 long: bark below, its top white where snow settled, drifts banked both sides, pale sawn ends. */
function snowLogGeo() {
    const bark = new THREE.Color(0x4a3628), barkDark = new THREE.Color(0x33261c), ring = new THREE.Color(0xa88a66);
    const parts = [];
    const body = new THREE.CylinderGeometry(0.22, 0.25, 2, 8, 2);
    body.rotateZ(Math.PI / 2);
    body.translate(0, 0.1, 0); // sunk: the snow has risen round it
    parts.push(paint(body, (x, y, z, ny) => {
        if (Math.abs(x) > 0.99) return ring;
        const lip = (hash3(Math.floor(x * 6), 1, 2) - 0.5) * 0.3; // the snow's edge wanders along the log
        return ny > 0.45 + lip ? SNOW : (hash3(x * 3, y, z) < 0.4 ? barkDark : bark);
    }));
    for (const side of [-1, 1]) { // drifts banked against it, low and long
        const drift = new THREE.SphereGeometry(1, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2);
        drift.scale(0.85, 0.13, 0.3);
        drift.translate(side * 0.06, 0, side * 0.2);
        parts.push(paint(drift, heaped(0.1)));
    }
    return mergeGeometries(parts);
}

/** A tree stump in snow, unit radius: a squat trunk flaring into roots, its sawn top under a lumpy cushion of snow. */
function snowStumpGeo() {
    const bark = new THREE.Color(0x45332a), barkDark = new THREE.Color(0x2e221a);
    const parts = [];
    const barkAt = (x, y, z, ny) => (ny > 0.82 ? SNOW : (hash3(Math.floor(Math.atan2(z, x) * 5), 3, 7) < 0.45 ? barkDark : bark)); // bark in vertical strips
    const body = new THREE.CylinderGeometry(0.36, 0.46, 0.5, 10, 2);
    jitter(body, 0.04, 21);
    body.translate(0, 0.25, 0);
    parts.push(paint(body, barkAt));
    for (let i = 0; i < 4; i++) { // roots running out and down into the snow
        const a = (i / 4) * Math.PI * 2 + 0.4 + (i % 2) * 0.3;
        const root = new THREE.CylinderGeometry(0.05, 0.15, 0.55, 5, 1, true);
        root.rotateZ(Math.PI / 2 - 0.45);
        root.translate(0.48, 0.1, 0);
        root.rotateY(-a);
        parts.push(paint(root, barkAt));
    }
    const cushion = new THREE.SphereGeometry(0.33, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2); // (wider overhung, a mushroom cap)
    jitter(cushion, 0.06, 22);
    cushion.scale(1, 0.3, 1);
    cushion.translate(0.04, 0.48, -0.03);
    parts.push(paint(cushion, () => SNOW));
    return mergeGeometries(parts);
}

/** A trail of an animal's prints across the snow, 2 long: small pressed hollows, in pairs, a little bluer. */
function tracksGeo(seed) {
    const rand = rng(seed);
    const hollow = new THREE.Color(0x76829a);
    const parts = [];
    let wob = 0;
    for (let i = 0; i < 12; i++) {
        wob += (rand() - 0.5) * 0.12;
        const x = -1 + i * (2 / 11), z = wob + (i % 2 ? 0.07 : -0.07);
        for (const dz of [-0.018, 0.018]) { // a hare's hind feet land side by side
            const print = new THREE.CircleGeometry(0.022, 4);
            print.rotateX(-Math.PI / 2);
            print.scale(1.6, 1, 1);
            print.translate(x, 0.02, z + dz);
            parts.push(paint(print, () => hollow));
        }
    }
    return mergeGeometries(parts);
}

/** What is left of a fence, 2 long: posts half buried and leaning, two rails between the first ones, one fallen, snow banked along the line. */
function fenceGeo(seed) {
    const rand = rng(seed);
    const wood = new THREE.Color(0x6a5846), woodDark = new THREE.Color(0x4a3c30);
    const woodAt = (x, y, z, ny) => (ny > 0.7 ? SNOW : (hash3(x * 7, y * 7, z * 7) < 0.4 ? woodDark : wood));
    const parts = [];
    const tops = [];
    for (let i = 0; i < 3; i++) {
        const h = 0.55 + rand() * 0.15, lean = (rand() - 0.5) * 0.2;
        const post = new THREE.BoxGeometry(0.1, h, 0.1);
        post.translate(0, h / 2 - 0.05, 0);
        post.rotateZ(lean);
        const x = -0.8 + i * 0.8;
        post.translate(x, 0, 0);
        parts.push(paint(post, woodAt));
        tops.push([x - Math.sin(lean) * h, h - 0.05]);
    }
    for (const [k, y] of [[0, 0.42], [0, 0.22], [1, 0.4]]) { // rails nailed across the posts' faces
        const [ax] = tops[k], [bx] = tops[k + 1];
        const rail = new THREE.BoxGeometry(bx - ax + 0.14, 0.07, 0.04);
        rail.translate((ax + bx) / 2, y, 0.07);
        parts.push(paint(rail, woodAt));
    }
    const fallen = new THREE.BoxGeometry(0.85, 0.07, 0.05); // the second bay's low rail, down in the snow
    fallen.rotateY(0.2);
    fallen.translate(0.4, 0.03, 0.2);
    parts.push(paint(fallen, woodAt));
    const drift = new THREE.SphereGeometry(1, 14, 4, 0, Math.PI * 2, 0, Math.PI / 2); // snow banked along the line
    drift.scale(1.15, 0.12, 0.22);
    drift.scale(1, 0.7, 1);
    drift.translate(0, 0, -0.02);
    parts.push(paint(drift, heaped(0.08)));
    return mergeGeometries(parts);
}

/** A cold campfire, unit radius: an uneven ring of odd stones, snow on their tops, round a heap of charred sticks in grey ash. */
function campfireGeo(seed) {
    const rand = rng(seed);
    const stone = new THREE.Color(0x4a4a50), stoneDark = new THREE.Color(0x34343a), char = new THREE.Color(0x1e1a18), ash = new THREE.Color(0x5a5a5e);
    const parts = [];
    let a = rand();
    while (a < Math.PI * 2 - 0.4) {
        const r = 0.09 + rand() * 0.08;
        const g = new THREE.DodecahedronGeometry(r, 0);
        jitter(g, 0.35, Math.floor(a * 100) + seed, false);
        g.scale(1 + rand() * 0.4, 0.55 + rand() * 0.3, 1);
        g.rotateY(rand() * 3);
        const d = 0.46 + (rand() - 0.5) * 0.12;
        g.translate(Math.cos(a) * d, r * 0.35, Math.sin(a) * d);
        const tone = rand() < 0.5 ? stone : stoneDark;
        parts.push(paint(g, (x, y, z, ny) => (ny > 0.88 ? SNOW : tone)));
        a += (r * 2 + 0.05 + rand() * 0.12) / d;
    }
    const bed = new THREE.CircleGeometry(0.36, 10);
    bed.rotateX(-Math.PI / 2);
    bed.translate(0.02, 0.02, 0);
    parts.push(paint(bed, (x, y, z) => (hash3(x * 9, 1, z * 9) < 0.5 ? ash : ash.clone().multiplyScalar(0.7))));
    for (let i = 0; i < 5; i++) { // sticks fallen in at odd angles, burnt black, a little snow on some
        const len = 0.3 + rand() * 0.3;
        const lg = new THREE.CylinderGeometry(0.035, 0.05, len, 5, 1, true);
        lg.rotateZ(Math.PI / 2 - (0.1 + rand() * 0.5));
        lg.rotateY(rand() * Math.PI * 2);
        lg.translate((rand() - 0.5) * 0.2, 0.07, (rand() - 0.5) * 0.2);
        parts.push(paint(lg, (x, y, z, ny) => (ny > 0.8 && hash3(x * 9, y * 9, z * 9) < 0.4 ? SNOW : char)));
    }
    return mergeGeometries(parts);
}

/** A fallen log, 2 long: bark round it, pale rings on its sawn ends, a broken-off branch stub. */
function logGeo() {
    const bark = new THREE.Color(0x5a4030), barkDark = new THREE.Color(0x3e2c20), ring = new THREE.Color(0xc9a77a);
    const parts = [];
    const body = new THREE.CylinderGeometry(0.22, 0.25, 2, 8);
    body.rotateZ(Math.PI / 2);
    body.translate(0, 0.2, 0);
    parts.push(paint(body, (x, y, z, ny) => (Math.abs(x) > 0.99 ? ring : (hash3(x * 3, y, z) < 0.4 ? barkDark : bark))));
    const stub = new THREE.CylinderGeometry(0.05, 0.08, 0.4, 5);
    stub.translate(0, 0.2, 0);
    stub.rotateX(-0.9);
    stub.translate(0.3, 0.3, 0.15);
    parts.push(paint(stub, () => bark));
    return mergeGeometries(parts);
}

/**
 * Reeds, height 1: a dozen slender leaves in muted olive and straw, leaning a little out, and two or three
 * cattails on stems (the meadow's bright tufts at the water's edge read as lime cut-outs, apart from the lake).
 */
function reedGeo(seed, heads = 0) {
    // One cattail plant, as the reference photos show it: long flat strap leaves standing nearly upright from a
    // tight base and arching over only near their tips, a darker wet foot, and one or two brown heads on stiff
    // stems standing a little above the leaves, each with a thin spike (fountains of splayed blades read as grass)
    const rand = rng(seed);
    const greens = [0x334029, 0x3a462e, 0x2c3725, 0x414c31, 0x46462e].map(c => new THREE.Color(c)); // Typha's grey-green
    const sheath = new THREE.Color(0x5a4a30);
    const brown = new THREE.Color(0x2e1c10), stemC = new THREE.Color(0x4e6432), spikeC = new THREE.Color(0x6a5a3a);
    const parts = [];
    for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + rand() * 0.6, d = rand() * 0.05, len = 0.5 + rand() * 0.5, w = 0.08 + rand() * 0.05;
        const tilt = 0.05 + rand() * 0.16, /* a narrow upright fan (wider read as an agave) */ bend = 0.12 + rand() * 0.45, SEG = 4; // stiff straps from a basal fan (drooping blades read as grass)
        const pos = [], idx = [];
        let x = 0, y = 0;
        for (let k = 0; k <= SEG; k++) {
            const t = k / SEG, half = w * (1 - t * 0.85) / 2;
            pos.push(x, y, -half, x, y, half);
            const ang = tilt + bend * t * t * t, step = len / SEG;
            x += Math.sin(ang) * step; y += Math.cos(ang) * step;
            if (k < SEG) { const b = k * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); } // one winding: upLit draws both sides
        }
        const leaf = new THREE.BufferGeometry();
        leaf.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        leaf.setIndex(idx);
        leaf.rotateY(-a);
        leaf.translate(Math.cos(a) * d, 0, Math.sin(a) * d);
        const c = greens[i % greens.length];
        parts.push(paint(leaf, (px, py) => sheath.clone().lerp(c, Math.min(1, py * 5)).multiplyScalar(0.55 + Math.min(1, py * 6) * 0.3 + py * 0.15))); // brown dead sheaths at the water
    }
    const n = heads; // in flower or not, per geometry: one shared geometry rolled none and no plant anywhere had a head
    for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2, d = rand() * 0.04, h = 1.1 + rand() * 0.2, lean = (rand() - 0.5) * 0.08; // the head well clear of the leaves
        const st = new THREE.CylinderGeometry(0.011, 0.014, h, 3);
        st.translate(0, h / 2, 0);
        parts.push(paint(st, (px, py) => stemC.clone().multiplyScalar(0.5 + Math.min(1, py * 6) * 0.5)));
        const head = new THREE.CylinderGeometry(0.05, 0.05, 0.22, 6); // thick enough to read from the game camera
        head.translate(0, h - 0.15, 0);
        parts.push(paint(head, () => brown));
        const spike = new THREE.CylinderGeometry(0.004, 0.008, 0.12, 3);
        spike.translate(0, h + 0.01, 0);
        parts.push(paint(spike, () => spikeC));
        for (const g of parts.slice(-3)) { g.rotateZ(lean); g.rotateY(-a); g.translate(Math.cos(a) * d, 0, Math.sin(a) * d); }
    }
    // normals straight up, as foliage does: each plant takes the light of the ground it stands in
    const g = mergeGeometries(parts), nrm = g.attributes.normal;
    for (let k = 0; k < nrm.count; k++) nrm.setXYZ(k, 0, 1, 0);
    return g;
}

function pebbleGeo(color) {
    const g = new THREE.DodecahedronGeometry(1, 0);
    g.scale(1, 0.55, 0.8);
    g.translate(0, 0.2, 0);
    const c = new THREE.Color(color);
    return paint(g, () => c);
}

/** A drift heaped over something: a low hump that swells out of the snow with no edge (a hemisphere's rim read as a plate), and on some a dark stone showing at one side. */
function moundGeo(seed, stone = false) {
    const g = new THREE.RingGeometry(0.02, 1, 14, 4);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z);
        const n = valueNoise3(x * 1.8 + seed, 0, z * 1.8, seed);
        const k = 0.8 + n * 0.4;
        const u = Math.max(0, 1 - r * r);
        p.setXYZ(i, x * k, 0.28 * u * u * (0.8 + n * 0.4) - 0.01, z * k * 0.85); // (0.42 put its far side in deep shade, a dark bowl)
    }
    g.computeVertexNormals();
    const parts = [paint(g, heaped(0.22))];
    if (stone) {
        const r = new THREE.DodecahedronGeometry(0.3, 0);
        jitter(r, 0.08, seed);
        r.scale(1.2, 0.8, 1);
        r.translate(0.55, 0.1, 0.12);
        const grey = new THREE.Color(0x3e424a), dark = new THREE.Color(0x2c2f35);
        parts.push(paint(r, (x, y, z, ny) => (ny > 0.85 ? SNOW : (hash3(x * 6, y * 6, z * 6) < 0.5 ? grey : dark))));
    }
    return mergeGeometries(parts);
}

function shardGeo() {
    const parts = [];
    const ice = new THREE.Color(0xc4dcea); // (0xa9d8f5 was a cyan that read as glitch debris)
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
    const tube = (pts, r, segs = 5) => tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), segs, r, 3, false)); // three sides: it is a few pixels across
    const ball = (x, y, z, r, c = bone) => {
        const b = new THREE.SphereGeometry(r, 5, 3);
        b.translate(x, y, z);
        return tint(b, c);
    };
    const merged = (g) => mergeGeometries(g.map(q => (q.index ? q.toNonIndexed() : q)));
    // A steer's skull, snout along +x: a broad brow at the back, a long narrow snout, horns sweeping out
    // sideways from the brow and turning up at the tips (forward horns read as a crab's pincers).
    const skull = (x, z, turn, k = 1) => {
        const g = [];
        const brow = new THREE.SphereGeometry(0.2, 6, 4);
        brow.scale(0.9, 0.6, 1.1);
        g.push(tint(brow));
        const snout = new THREE.CylinderGeometry(0.11, 0.17, 0.46, 6);
        snout.rotateZ(-Math.PI / 2);
        snout.scale(1, 0.55, 1);
        snout.translate(0.3, -0.02, 0);
        g.push(tint(snout));
        for (const side of [-1, 1]) {
            g.push(tube([[-0.06, 0.05, side * 0.16], [-0.1, 0.1, side * 0.45], [-0.04, 0.22, side * 0.7], [0.08, 0.42, side * 0.78]], 0.065, 5));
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
        into.push(tube(sp, 0.045, n));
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
                parts.push(tube([[x, y, 0], [x - 0.02, y + 0.24 * k, side * 0.2 * k], [x - 0.1, y + 0.32 * k, side * 0.46 * k], [x - 0.22, 0.12 * k, side * 0.66 * k], [x - 0.3, -0.06, side * 0.72 * k]], 0.055, 4));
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
    const segs = 64;
    // a soft wavy rim, as the quicksand's: a few slow waves round it (a random wobble a segment made a spiky star)
    const rand = rng(seed);
    const waves = [2, 3, 5].map(k => ({ k, a: 0.03 + rand() * 0.04, ph: rand() * Math.PI * 2 }));
    const edge = (a) => 1.02 + waves.reduce((sum, w) => sum + w.a * Math.sin(w.k * a + w.ph), 0);
    const pos = [], uv = [];
    const rings = [0, 0.5, 0.8, 0.9, 1];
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
    deep.addColorStop(1, '#e2ecf2');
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
    // the rim fades out into the snow (an opaque white rim cut a hard edge round it)
    ctx.globalCompositeOperation = 'destination-in';
    const fade = ctx.createRadialGradient(mid, mid, 0, mid, mid, mid);
    fade.addColorStop(0, 'rgba(0,0,0,1)');
    fade.addColorStop(0.8, 'rgba(0,0,0,1)');
    fade.addColorStop(0.95, 'rgba(0,0,0,0.35)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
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

/**
 * The lake shore's ground, a 256-px tile that repeats without a seam: mud mottled wetter and drier, sandy
 * streaks, scattered pebbles with a lit top, small dark stones and a few drowned grass blades (one flat colour
 * read as a painted road).
 */
function shoreTexture() {
    const size = 256;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    const rand = rng(77);
    ctx.fillStyle = '#4b3d2b';
    ctx.fillRect(0, 0, size, size);
    // every mark drawn again across each edge it crosses
    const wrap = (x, y, r, draw) => {
        for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
            if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
            draw(x + ox, y + oy);
        }
    };
    const blob = (n, rMin, rMax, colors, alpha) => {
        for (let k = 0; k < n; k++) {
            const x = rand() * size, y = rand() * size, r = rMin + rand() * (rMax - rMin), sq = 0.5 + rand() * 0.6, a = rand() * Math.PI;
            const c = colors[Math.floor(rand() * colors.length)];
            wrap(x, y, r, (px, py) => {
                const g = ctx.createRadialGradient(px, py, 0, px, py, r);
                g.addColorStop(0, c.replace('A', alpha));
                g.addColorStop(1, c.replace('A', 0));
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.ellipse(px, py, r, r * sq, a, 0, Math.PI * 2);
                ctx.fill();
            });
        }
    };
    blob(12, 30, 70, ['rgba(26,21,15,A)', 'rgba(32,26,18,A)'], 0.85); // wet, darker (few and bold: many soft ones averaged to one brown)
    blob(9, 22, 50, ['rgba(132,112,80,A)', 'rgba(116,98,70,A)'], 0.7); // drier, sandy
    // sandy streaks left by the water, all roughly one way
    ctx.lineCap = 'round';
    for (let k = 0; k < 70; k++) {
        const x = rand() * size, y = rand() * size, len = 8 + rand() * 26, a = 0.3 + (rand() - 0.5) * 0.5;
        ctx.strokeStyle = rand() < 0.5 ? 'rgba(130,112,80,0.25)' : 'rgba(30,24,17,0.3)';
        ctx.lineWidth = 1 + rand() * 2;
        wrap(x, y, len, (px, py) => { ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); ctx.stroke(); });
    }
    // pebbles: a shadowed body, a lit top
    // gathered in gravel patches, not sprinkled evenly (an even sprinkle read as polka dots)
    const patches = Array.from({ length: 6 }, () => [rand() * size, rand() * size, 12 + rand() * 16]);
    for (let k = 0; k < 54; k++) {
        const [cx, cy, spread] = patches[k % patches.length], d = spread * Math.sqrt(rand()), da = rand() * Math.PI * 2;
        const x = (cx + Math.cos(da) * d + size) % size, y = (cy + Math.sin(da) * d + size) % size, r = 2 + rand() * rand() * 6; /* stones a few units across: 1-4 texel gravel was too small to read */
        const tone = 58 + Math.floor(rand() * 50), warm = Math.floor(rand() * 16);
        wrap(x, y, r + 2, (px, py) => {
            ctx.fillStyle = 'rgba(14,11,8,0.8)';
            ctx.beginPath(); ctx.ellipse(px + 0.6 + r * 0.25, py + 0.6 + r * 0.3, r * 1.05, r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = `rgb(${tone + warm},${tone + warm / 2},${tone - 6})`;
            ctx.beginPath(); ctx.ellipse(px, py, r, r * 0.75, 0, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = 'rgba(255,250,235,0.12)';
            ctx.beginPath(); ctx.ellipse(px - r * 0.3, py - r * 0.3, r * 0.45, r * 0.3, 0, 0, Math.PI * 2); ctx.fill();
        });
    }
    // drowned grass blades
    for (let k = 0; k < 90; k++) {
        const x = rand() * size, y = rand() * size, a = rand() * Math.PI * 2, len = 3 + rand() * 6;
        ctx.strokeStyle = rand() < 0.5 ? 'rgba(70,90,40,0.6)' : 'rgba(46,62,30,0.6)';
        ctx.lineWidth = 1;
        wrap(x, y, len, (px, py) => { ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); ctx.stroke(); });
    }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(10000 / 260, 10000 / 260); // a tile every 260 units (the band's UVs are the ground plane's)
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
}

/** Ripples for the lake: a tiling normal map from a few crossing waves (whole cycles a tile, so no seam). */
function rippleTexture() {
    const size = 128;
    const waves = [[3, 1, 1.0, 0.3], [1, 4, 0.8, 2.1], [5, -2, 0.5, 4.0], [-2, 5, 0.6, 1.2], [7, 3, 0.3, 5.5]];
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let dx = 0, dy = 0;
            for (const [fx, fy, a, ph] of waves) {
                const k = Math.cos(((fx * x + fy * y) / size) * Math.PI * 2 + ph) * a * 0.12;
                dx += k * fx; dy += k * fy;
            }
            const len = Math.sqrt(dx * dx + dy * dy + 1), i = (y * size + x) * 4;
            data[i] = (-dx / len * 0.5 + 0.5) * 255;
            data[i + 1] = (-dy / len * 0.5 + 0.5) * 255;
            data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
            data[i + 3] = 255;
        }
    }
    const t = new THREE.DataTexture(data, size, size);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; // a DataTexture's default is nearest: the sheen came out in blocks
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
}

/**
 * A band round the arena's edge: a row of vertices per radial offset in `offs` (from the edge, + outward),
 * each row at every edge sample. `at(i, j, x, z)` gives a vertex's [height, colour, alpha] and may shift it
 * out with a fourth value. Faces look up (and, raised in steps, in toward the field). UVs are the ground
 * plane's (a 10000-unit plane centred on 0), so the ground's own maps can skin it seamlessly.
 */
function edgeBand(b, offs, at) {
    const n = b.radii.length, rows = offs.length;
    const pos = new Float32Array(n * rows * 3), col = new Float32Array(n * rows * 4), uv = new Float32Array(n * rows * 2);
    const c = new THREE.Color();
    for (let j = 0; j < rows; j++) {
        for (let i = 0; i < n; i++) {
            const th = (i / n) * Math.PI * 2, ct = Math.cos(th), st = Math.sin(th);
            let x = b.cx + ct * (b.radii[i] + offs[j]), z = b.cy + st * (b.radii[i] + offs[j]);
            const [y, color, alpha = 1, out = 0] = at(i, j, x, z);
            x += ct * out; z += st * out;
            const k = j * n + i;
            pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
            c.set(color);
            col[k * 4] = c.r; col[k * 4 + 1] = c.g; col[k * 4 + 2] = c.b; col[k * 4 + 3] = alpha;
            uv[k * 2] = (x + 5000) / 10000; uv[k * 2 + 1] = (5000 - z) / 10000;
        }
    }
    // column by column round the ring, and the ring twice over, so any run of columns (one wrapping past the
    // last sample too) is one draw range: BandArcs draws only the run in view
    const per = (rows - 1) * 6;
    const idx = new (n * rows > 65535 ? Uint32Array : Uint16Array)(n * per * 2);
    for (let i = 0, t = 0; i < n; i++) {
        for (let j = 0; j < rows - 1; j++, t += 6) {
            const a = j * n + i, bb = j * n + (i + 1) % n, cc = a + n, d = bb + n;
            idx[t] = a; idx[t + 1] = bb; idx[t + 2] = cc; idx[t + 3] = bb; idx[t + 4] = d; idx[t + 5] = cc;
        }
    }
    idx.copyWithin(n * per, 0, n * per);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals(); // (each face counted twice: the same normals)
    g.setDrawRange(0, n * per);
    g.userData.band = { cols: n, per, near: offs.filter(o => o < 1000).length }; // (the far flat row out to the horizon left out of the arcs' bounds: it made every arc's sphere huge)
    return g;
}

/** A material skinned with a biome's ground maps (the ground's own, not disposed with it). */
function groundSkin(biomeId, extra = {}) {
    const maps = TextureGenerator.generateGroundMaps(biomeId);
    // as the ground's own material (GameSessionManager): another normal scale lit a seam where the two meet
    const m = new THREE.MeshStandardMaterial({ map: maps.map, normalMap: maps.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: maps.roughnessMap, roughness: 1, metalness: 0, ...extra });
    m.userData.sharedMaps = true;
    return m;
}

/**
 * The arena's natural edge (layout.boundary), in place of a drawn line: in the plains the shore of a dark
 * lake with reeds, in the snow a drifted bank under a forest's wall of pines (ice would be walkable in
 * winter), in the desert a canyon's cliffs up to the plateau, rubble at their foot. Movers stop at the edge
 * itself (ObstacleField.resolveCircle).
 * @returns {THREE.Object3D[]}
 */
const lapTime = { value: 0 };

/**
 * The same for a band round the edge (edgeBand): its columns in SECTORS arcs, and only the run of arcs in view
 * drawn, as one draw range (a band is a whole ring: drawn whole, and again into each shadow map, wherever the
 * camera looked). `margin` widens an arc's bounds by a caster's shadow.
 */
class BandArcs {
    constructor(mesh, margin) {
        const g = mesh.geometry, { cols, per } = g.userData.band, pos = g.attributes.position;
        this.mesh = mesh;
        this.per = per;
        this.step = cols / 32;
        const rows = g.userData.band.near, v = new THREE.Vector3();
        this.spheres = Array.from({ length: 32 }, (_, k) => {
            const box = new THREE.Box3();
            for (let i = k * this.step; i <= (k + 1) * this.step; i++) {
                for (let j = 0; j < rows; j++) box.expandByPoint(v.fromBufferAttribute(pos, j * cols + (i % cols)));
            }
            const s = box.getBoundingSphere(new THREE.Sphere());
            s.radius += margin;
            return s;
        });
        this.shown = '';
    }

    cull(frustum) {
        let key = '';
        for (const s of this.spheres) key += frustum.intersectsSphere(s) ? '1' : '0';
        if (key === this.shown) return;
        this.shown = key;
        const N = key.length;
        if (!key.includes('1')) { this.mesh.visible = false; return; }
        this.mesh.visible = true;
        // the longest run of arcs out of view (round the ring) is left out; all the rest drawn
        let best = 0, bestEnd = -1, run = 0;
        for (let k = 0; k < N * 2; k++) {
            if (key[k % N] === '0') { run++; if (run > best && run <= N) { best = run; bestEnd = k; } } else run = 0;
        }
        const from = best ? (bestEnd + 1) % N : 0, count = N - best;
        this.mesh.geometry.setDrawRange(from * this.step * this.per, count * this.step * this.per);
    }
}
const edgeFrustum = new THREE.Frustum(), edgeViewProj = new THREE.Matrix4();

/** The field's props are culled in square cells of PROP_CELL units (EdgeArcs does the packing). */
const PROP_CELL = 500;
const propCell = (it) => Math.floor(it.y / PROP_CELL + 4) * 64 + Math.floor(it.x / PROP_CELL + 4);

function edgeMeshes(biomeId, b) {
    const rough = () => cutAway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true }));
    const out = [];
    const rand = rng(Math.round(b.radii[0] * 1000) ^ Math.round(b.radii[64] * 1000));
    const n = b.radii.length;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const mesh = (geo, mat, { shadow = false, order = 0 } = {}) => {
        const me = new THREE.Mesh(geo, mat);
        me.castShadow = shadow;
        me.receiveShadow = true;
        me.frustumCulled = false;
        me.renderOrder = order;
        me.userData = { kind: 'edge', part: 'band' }; // (part: the lab's parts names each piece of the edge)
        if (geo.userData.band) me.userData.arcs = new BandArcs(me, shadow ? 300 : 0);
        out.push(me);
        return me;
    };
    // Instances scattered along the edge: `place(th)` -> [radialOffset, y, sx, sy, sz]. Kept in 32 arcs, all
    // in one mesh a kind: each drawn frame the arcs in view are packed to the front of its instances (EdgeArcs)
    // and the rest aren't drawn (one mesh round the whole edge drew every tree every frame, and again into the
    // shadow map; a mesh an arc cost a draw an arc, 26 draws for the lake's edge in view).
    const SECTORS = 32;
    // 1 on the camera's side of the field (south, toward the bottom of the screen), 0 elsewhere: there the
    // edge stands between the camera and a player near it, so it stays low (full-height cliffs and pines
    // there covered the bottom half of the screen)
    const nearCam = (th) => THREE.MathUtils.smoothstep(Math.sin(th), 0.15, 0.85);
    const thAt = (i) => (i / n) * Math.PI * 2;
    const along = (geo, mat, count, place, shadow, pickTh = () => rand() * Math.PI * 2) => {
        const items = [];
        for (let k = 0; k < count; k++) {
            const th = ((pickTh() % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
            const [off, y, sx, sy, sz] = place(th);
            items.push({ th, off, y, sx, sy, sz, rot: rand() * Math.PI * 2, v: 0.85 + rand() * 0.25 });
        }
        const col = new THREE.Color();
        const arcOf = (it) => Math.floor((it.th / (Math.PI * 2)) * SECTORS) % SECTORS;
        items.sort((x, y) => arcOf(x) - arcOf(y)); // each arc's instances together
        const inst = new THREE.InstancedMesh(geo, mat, items.length);
        if (!geo.boundingSphere) geo.computeBoundingSphere();
        const arcs = [];
        items.forEach((it, k) => {
            const r = boundaryRadius(b, it.th) + it.off;
            { const ex = b.cx + Math.cos(it.th) * r, ez = b.cy + Math.sin(it.th) * r; p.set(ex, it.y + groundH(ex, ez), ez); }
            q.setFromAxisAngle(up, it.rot);
            m.compose(p, q, sc.set(it.sx, it.sy, it.sz));
            inst.setMatrixAt(k, m);
            inst.setColorAt(k, col.setRGB(it.v, it.v, it.v));
            const a = arcOf(it);
            let arc = arcs[arcs.length - 1];
            if (!arc || arc.arc !== a) arcs.push(arc = { arc: a, start: k, count: 0, box: new THREE.Box3(), reach: 0 });
            arc.count++;
            arc.box.expandByPoint(p);
            arc.reach = Math.max(arc.reach, geo.boundingSphere.radius * Math.max(it.sx, it.sy, it.sz));
        });
        // an arc's bounds: its instances' feet, then their own size, and for casters the reach of their shadows
        // into view (a pine off screen still throws its shadow on screen)
        for (const arc of arcs) {
            arc.sphere = arc.box.getBoundingSphere(new THREE.Sphere());
            arc.sphere.radius += arc.reach + (shadow ? 300 : 0);
        }
        // `shadow` a geometry: this one casts nothing, and a stand-in of that shape at the same places throws its
        // shadow: drawn in the shadow passes only (its count is 0 but inside them: three's shadow pass draws what
        // the camera's layers see, so a layer of its own was drawn nowhere)
        const standIn = shadow && shadow.isBufferGeometry ? shadow : null;
        inst.castShadow = !!shadow && !standIn;
        inst.receiveShadow = true;
        inst.frustumCulled = false; // EdgeArcs culls it by arc
        const partOf = (g) => [...edgeCache].find(([, v]) => v === g)?.[0] || 'scatter';
        inst.userData = { kind: 'edge', part: partOf(geo), arcs: new EdgeArcs(inst, arcs) };
        out.push(inst);
        if (standIn) {
            const sh = new THREE.InstancedMesh(standIn, mat, items.length);
            sh.instanceMatrix.array.set(inst.instanceMatrix.array);
            sh.castShadow = true;
            sh.frustumCulled = false;
            const shArcs = new EdgeArcs(sh, arcs), cull = shArcs.cull.bind(shArcs);
            shArcs.cull = (frustum) => { cull(frustum); sh.count = 0; };
            sh.onBeforeShadow = () => { sh.count = shArcs.n; };
            sh.onAfterShadow = () => { sh.count = 0; };
            sh.userData = { kind: 'edge', part: partOf(standIn) + ':shadow', shared: true, arcs: shArcs };
            out.push(sh);
        }
    };

    if (biomeId === 'snow') {
        // a drift banked up against the forest's edge, then the forest, rows deep, taller further in
        // (a bank 24 high under 150-high pines didn't show)
        // It rises only past where a player can stand (movers stop their radius, ~20, inside the edge): rising
        // from 110 inside buried a player's feet in it. Its rows wander outward only, for the same reason.
        const offs = [-24, 0, 45, 90, 150, 230, 6000], hs = [0, 6, 28, 46, 44, 40, 40];
        mesh(edgeBand(b, offs, (i, j) => [hs[j] * (1 - 0.4 * nearCam(thAt(i))) + (j > 1 && j < 6 ? (hash3(i * 0.3, j, 2.2) - 0.5) * 10 : 0), 0xffffff, 1, j > 0 && j < 5 ? hash3(i * 0.17, j, 4.4) * 40 : 0]), groundSkin('snow'), { shadow: true });
        // five rows deep: the front two whole pines, the back three lighter ones. Only the front row throws
        // shadows, through a stand-in of 40 triangles each (a light inside the field throws the pines' shadows
        // outward, onto the pines behind: whole pines in every row cast 40k triangles a frame into the maps)
        const rows = [55, 125, 195, 265, 335];
        const per = rows.map((off, ri) => Math.round((2 * Math.PI * 2150) / (68 + ri * 6)));
        const pineMat = rough();
        for (const [from, to, key] of [[0, 1, 'pine'], [1, 2, 'pine'], [2, 5, 'pineFar']]) {
            const mine = per.slice(from, to), total = mine.reduce((x, y) => x + y, 0);
            along(edgeKept(key), pineMat, total, (th) => {
                let k = rand() * total, ri = 0;
                while (k > mine[ri]) { k -= mine[ri]; ri++; }
                ri += from;
                const low = 1 - 0.55 * nearCam(th); // short young pines on the camera's side
                const h = (105 + ri * 12 + rand() * 45) * low, w = 20 * 2.3 * (0.85 + rand() * 0.35) * (0.6 + 0.4 * low);
                return [rows[ri] + (rand() - 0.5) * 50, 38 * (1 - 0.4 * nearCam(th)), w, h, w];
            }, from === 0 ? edgeKept('pineShadow') : false);
        }
    } else if (biomeId === 'desert') {
        // The canyon's wall: sandstone in level strata, each a ledge that juts or recedes slowly along the wall
        // (rows shaken per vertex and flat-shaded read as crumpled cardboard), smooth-shaded, up to the
        // plateau's rim; low on the camera's side.
        const H = (i) => 150 * (1 - 0.72 * nearCam(thAt(i)));
        const ROWS = 11;
        const base = [], strata = [];
        const tones = [0xb0663a, 0xc77a42, 0xb86e3e, 0xd48c4c, 0xc27644, 0xdc9a58, 0xca8248, 0xd89652, 0xc88a50, 0xdaa060, 0xc89a62];
        for (let j = 0; j < ROWS; j++) { base.push(j * 4.5); strata.push(tones[j]); }
        // ledges jut out of the wall only, never in over the floor where a player stands (a low ledge in a player's legs)
        const ledge = (i, j) => (j === 0 ? 0 : hash3(i * 0.06, j * 0.9, 3.1) * 34 + hash3(i * 0.25, j * 1.3, 7.7) * 10);
        const wall = edgeBand(b, base, (i, j) => {
            const c = new THREE.Color(strata[j]).multiplyScalar(0.92 + hash3(i * 0.2, j, 1.1) * 0.16);
            return [H(i) * (j / (ROWS - 1)), c.getHex(), 1, ledge(i, j)];
        });
        mesh(wall, rough(), { shadow: true }).material.flatShading = false;
        mesh(edgeBand(b, [base[ROWS - 1], base[ROWS - 1] + 60, 6000], (i, j) => [H(i), 0xffffff, 1, j === 0 ? ledge(i, ROWS - 1) : 0]), cutAway(groundSkin('desert')), { shadow: true });
        // fallen rubble at the foot
        // in heaps where the wall has shed it, of mixed sizes (one even row read as a string of beads)
        let heap = 0, left = 0;
        along(edgeKept('rubble'), rough(), 220, () => {
            const s = rand() < 0.2 ? 18 + rand() * 18 : 5 + rand() * 12;
            return [rand() * 50 - 10, 0, s * (1 + rand() * 0.5), s * (0.6 + rand() * 0.5), s];
        }, true, () => {
            if (left-- <= 0) { heap = rand() * Math.PI * 2; left = 3 + Math.floor(rand() * 9); }
            return heap + (rand() - 0.5) * 0.05;
        });
    } else {
        // A lake. The shore, in from the water: a thin dark line of wet mud, a muddy strip, then damp darker grass
        // fading into the meadow. Its width swells and narrows smoothly round the lake (narrow at a steep bank,
        // wide on a flat), never past the water's edge (a per-vertex random wobble cut a sawtooth, and a band of
        // even width read as a kerb).
        const swells = Array.from({ length: n }, (_, i) => {
            const th = thAt(i), c = Math.cos(th), sn = Math.sin(th);
            return 0.15 + 2.1 * valueNoise3(c * 3 + 7, sn * 3, 1.5, 11) + 0.8 * (valueNoise3(c * 11, sn * 11 + 3, 2.5, 12) - 0.5);
        });
        const swell = (i) => swells[i]; // (one an edge sample, not one a vertex)
        // the spits are in the edge itself (obstacles.js addSpits): the mud and water follow it out, the grass stays
        const spit = (i) => (b.spit ? b.spit[i] : 0);
        // (colours here tint the shore's texture: green-grey where it meets the grass, darker as it gets wetter,
        // and patchy along the shore so no stretch matches the next)
        const shore = [[110, 0x8aa070, 0], [70, 0x8a9470, 0.6], [40, 0xc0ae90, 0.95], [14, 0x7a6c58, 1], [0, 0x3e362e, 1]]; // narrow and dark, as in the references (a wide pale band read as a halo)
        const tint = new THREE.Color();
        mesh(edgeBand(b, shore.map(() => -26), (i, j) => {
            const th = thAt(i), v = valueNoise3(Math.cos(th) * 14, Math.sin(th) * 14, j * 0.7, 21);
            tint.set(shore[j][1]).multiplyScalar(0.8 + v * 0.4);
            const creep = j < 3 ? Math.min(1, 0.25 + 1.3 * valueNoise3(Math.cos(th) * 40, Math.sin(th) * 40, j * 1.3, 23)) : 1; /* grass creeps into the mud in tongues */ return [0.9, tint.getHex(), shore[j][2] * creep, -shore[j][0] * Math.max(0.2, swell(i)) + 16 - spit(i) * [1, 1, 0.4, 0, 0][j]] /* its water side runs under the water (it stopped 2 short: grass showed as a lime rim) */;
        }), new THREE.MeshStandardMaterial({ map: edgeKept('shore'), vertexColors: true, transparent: true, depthWrite: false, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { order: 1 });
        const ripple = edgeKept('ripple');
        // dark night water (lighter teal glowed brighter than the lit grass)
        const water = edgeBand(b, [-16, 20, 70, 160, 360, 900, 6000], (i, j) => [1.4, [0x0a100f, 0x091012, 0x080f14, 0x07111a, 0x060e16, 0x050b12, 0x04080e][j], 1, -spit(i) * [0, 0, 0.5, 1, 1, 1, 0][j]]); // a muddy shallow first
        const wuv = water.attributes.uv; // ripples every 400 units
        for (let k = 0; k < wuv.count; k++) wuv.setXY(k, wuv.getX(k) * 10000 / 400, wuv.getY(k) * 10000 / 400);
        // a soft sheen, not sparks: sharp ripples under a glossy surface glittered white over the bloom
        const wmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, normalMap: ripple, normalScale: new THREE.Vector2(0.06, 0.06) }); /* paler read as half frozen; glossier threw a white glare */ /* 0.55 and 0.12 left a pale sheen along the bank */ // (0.42 still threw white cloud-like blotches)
        wmat.userData.ripple = true;
        // how far each vertex is out from the water's edge, for the lapping lines
        {
            const offs = [-16, 20, 70, 160, 360, 900, 6000], mult = [0, 0, 0.5, 1, 1, 1, 0], n = b.radii.length;
            const fromEdge = new Float32Array(offs.length * n);
            for (let j = 0; j < offs.length; j++) for (let i = 0; i < n; i++) fromEdge[j * n + i] = Math.max(0, offs[j] - offs[0] - spit(i) * mult[j]);
            water.setAttribute('fromEdge', new THREE.BufferAttribute(fromEdge, 1));
        }
        // Lapping at the shore, as in the references: a wet lip right at the edge, then a few faint ripple lines
        // that travel slowly out and fade within a few strides. They lighten the water's own colour, so they show
        // only where light falls on them (a line glowing in the dark was a complaint once already).
        wmat.onBeforeCompile = (shader) => {
            shader.uniforms.uLapTime = lapTime;
            shader.vertexShader = `attribute float fromEdge;
varying float vFromEdge;
varying vec2 vLapXZ;
${shader.vertexShader}`.replace(
                '#include <begin_vertex>', `#include <begin_vertex>
                vFromEdge = fromEdge;
                vLapXZ = (modelMatrix * vec4(position, 1.0)).xz;`);
            shader.fragmentShader = `uniform float uLapTime;
varying float vFromEdge;
varying vec2 vLapXZ;
${shader.fragmentShader}`.replace(
                '#include <color_fragment>', `#include <color_fragment>
                {
                    float d = vFromEdge;
                    float wob = sin(vLapXZ.x * 0.045 + sin(vLapXZ.y * 0.06) * 2.0) * 3.0; // lines not parallel to the edge everywhere
                    float f = fract((d + wob - uLapTime * 5.0) / 19.0);
                    float line = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.06, 0.2, f));
                    float fade = 1.0 - smoothstep(2.0, 34.0, d);
                    float broken = smoothstep(0.2, 0.8, 0.5 + 0.5 * sin(vLapXZ.x * 0.23 - vLapXZ.y * 0.19 + uLapTime * 0.4) * sin(vLapXZ.x * 0.071 + vLapXZ.y * 0.083)); // short pieces, not rings
                    float lip = 1.0 - smoothstep(0.0, 5.0, d);
                    diffuseColor.rgb += vec3(0.026, 0.032, 0.036) * line * fade * broken + vec3(0.035, 0.035, 0.03) * lip;
                }`);
        };
        wmat.customProgramCacheKey = () => 'vh-lake-lap';
        mesh(water, wmat);
        // stones washed up along the waterline, a few at a time
        let sClump = 0, sLeft = 0;
        along(edgeKept('stones'), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true }), 280, () => {
            const sz = 3 + rand() * rand() * 7;
            return [-30 + rand() * 16, 0.4, sz * (1 + rand() * 0.5), sz, sz];
        }, false, () => {
            if (sLeft-- <= 0) { sClump = rand() * Math.PI * 2; sLeft = 2 + Math.floor(rand() * 6); }
            return sClump + (rand() - 0.5) * 0.02;
        });
        // reeds in clumps (one stalk at a time along the bank read as a picket line)
        let clump = 0, inClump = 0;
        // (no cut-away fill: with normals up they are lit as the ground is, and the fill kept them showing in the dark)
        let stand = 1;
        const reedsFrom = out.length;
        const reedMat = upLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
        const reedPlace = () => {
            // in the water only (it starts 16 in from the edge), feet under its surface; tallest mid-stand
            const h = (40 + rand() * 14) * stand, w = 24 + rand() * 12; /* the user: "Shrink them": above the water, heads at about 3/4 of a player (54) */
            const off = -4 + rand() * rand() * 40;
            return [off, -4 - Math.max(0, off) * 0.2 - rand() * 3, w, h, w]; /* stood on the lake bed: deeper further out (the user: "lake has depth too") */
        };
        const reedPick = () => {
            if (inClump-- <= 0) { clump = rand() * Math.PI * 2; inClump = 1 + Math.floor(rand() * rand() * 12); /* one big stand, some medium, single sprigs */ stand = 0.85 + rand() * 0.3; }
            return clump + (rand() - 0.5) * 0.03; /* small stands tight, big ones spread */
        };
        // the stands laid out once, then about a third of their plants in flower, mixed through every stand
        // (in stands of their own, whole stretches of shore had no head at all)
        const plants = Array.from({ length: 420 }, () => { const th = reedPick(); return { th, pl: reedPlace(th), flower: rand() < 0.35 }; });
        for (const flower of [false, true]) {
            const mine = plants.filter(q => q.flower === flower);
            let k = -1;
            along(edgeKept(flower ? 'reedsInFlower' : 'reeds'), reedMat, mine.length, () => mine[k].pl, false, () => mine[++k].th);
        }
        // their reflections in the water: each reed mirrored under the surface, then laid on the water where the
        // camera's ray to the mirrored point meets it (so it follows the camera round), kept on the water only
        const reflMat = reflectionMaterial(b);
        for (const reeds of out.slice(reedsFrom)) {
            const refl = new THREE.InstancedMesh(reeds.geometry, reflMat, reeds.count);
            refl.instanceMatrix.array.set(reeds.instanceMatrix.array);
            refl.instanceColor = reeds.instanceColor.clone();
            refl.frustumCulled = false;
            refl.renderOrder = 1;
            // the reflection lies out past the reeds towards the camera
            const arcs = reeds.userData.arcs.arcs.map(a => ({ ...a, sphere: a.sphere.clone() }));
            for (const a of arcs) a.sphere.radius += 120;
            refl.userData = { kind: 'edge', part: 'reflection', shared: true, reflection: true, arcs: new EdgeArcs(refl, arcs) };
            out.push(refl);
        }
        out[out.length - 1].userData.ownsReflection = true; // frees the shared material and its edge texture
    }
    return out;
}

/**
 * The reeds' reflection: their own geometry, mirrored under the water's surface and laid flat on it along the
 * camera's ray, dim and fading with height; a fragment off the water (the edge's radii, in a texture) is dropped.
 */
function reflectionMaterial(b) {
    const n = b.radii.length, data = new Float32Array(n);
    data.set(b.radii);
    const radii = new THREE.DataTexture(data, n, 1, THREE.RedFormat, THREE.FloatType);
    radii.wrapS = THREE.RepeatWrapping;
    radii.magFilter = radii.minFilter = THREE.NearestFilter; // a float texture with mipmap filtering and none made reads 0: every reflection kept, on land too
    radii.generateMipmaps = false;
    radii.needsUpdate = true;
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0xb8c4c8, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }); // (the reeds are one winding; and one pass: three draws a see-through two-sided material twice, backs then fronts)
    mat.userData.extraTex = radii;
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uWater = { value: 1.4 };
        shader.uniforms.uRadii = { value: radii };
        shader.uniforms.uCenter = { value: new THREE.Vector2(b.cx, b.cy) };
        shader.vertexShader = `uniform float uWater;\nvarying float vReflH;\nvarying vec2 vReflXZ;\n${shader.vertexShader}`.replace(
            '#include <project_vertex>',
            `vec4 reflWp = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
                reflWp = instanceMatrix * reflWp;
            #endif
            reflWp = modelMatrix * reflWp;
            float reflH = max(reflWp.y - uWater, 0.0);
            vec3 reflD = vec3(reflWp.x, uWater - reflH, reflWp.z) - cameraPosition;
            vec3 reflHit = cameraPosition + reflD * ((uWater + 0.3 - cameraPosition.y) / reflD.y);
            vReflH = reflH;
            vReflXZ = reflHit.xz;
            vec4 mvPosition = viewMatrix * vec4(reflHit, 1.0);
            gl_Position = projectionMatrix * mvPosition;`
        );
        shader.fragmentShader = `uniform sampler2D uRadii;\nuniform vec2 uCenter;\nvarying float vReflH;\nvarying vec2 vReflXZ;\n${shader.fragmentShader}`.replace(
            'vec4 diffuseColor = vec4( diffuse, opacity );',
            `vec4 diffuseColor = vec4( diffuse, opacity );
            vec2 reflQ = vReflXZ - uCenter;
            float reflR = texture2D(uRadii, vec2(fract(atan(reflQ.y, reflQ.x) / 6.2831853), 0.5)).r;
            if (length(reflQ) < reflR - 14.0) discard; // on the shore, not the water
            diffuseColor.a *= (1.0 - smoothstep(0.0, 55.0, vReflH)) * (0.7 + 0.3 * sin(vReflXZ.x * 0.07 + sin(vReflXZ.y * 0.11) * 2.0)); // fades with height, broken by ripples`
        );
    };
    mat.customProgramCacheKey = () => 'vh-reed-reflection';
    return mat;
}

/** Prop kinds: geometry, material and how one instance is placed. */
/**
 * Each biome's prop kinds (their geometries and materials) are made once and kept: they depend on the biome
 * alone, and making them on the Start click cost 30-60 ms (four times that on a slow laptop, past the 250 ms a
 * frame Cassette counts as a stall). The menu makes them in idle time (prepareObstacleKinds); a run that
 * starts first finishes the steps itself. Kept meshes are marked `cached`, and clear() leaves their geometry
 * and material alone.
 */
const kindCache = new Map();
const kindPending = new Map();

function kindStepper(biomeId) {
    let gen = kindPending.get(biomeId);
    if (!gen) { gen = kindSteps(biomeId); kindPending.set(biomeId, gen); }
    return gen;
}

/** One step of a biome's kinds (one kind made); true once they are all ready. */
function stepKinds(biomeId) {
    if (kindCache.has(biomeId)) return true;
    const r = kindStepper(biomeId).next();
    if (!r.done) return false;
    for (const def of Object.values(r.value)) def.cached = true;
    kindCache.set(biomeId, r.value);
    kindPending.delete(biomeId);
    return true;
}

function kinds(biomeId) {
    while (!stepKinds(biomeId));
    return kindCache.get(biomeId);
}

/**
 * The edge's pieces that are the same every run (its textures, and the shapes it scatters), made once and kept:
 * made on the Start click with the rest of the edge they were half of its cost. clear() leaves them be.
 */
const edgeCache = new Map();
const edgeMakers = {
    shore: shoreTexture, ripple: rippleTexture, stones: () => pebbleGeo(0x48443e),
    reeds: () => reedGeo(9, 0), reedsInFlower: () => reedGeo(11, 1), pine: () => pineGeo(), pineFar: () => pineGeo(true), pineShadow: pineShadowGeo, rubble: () => boulderGeo(26, RED_ROCK),
};
function edgeKept(key) {
    let v = edgeCache.get(key);
    if (!v) { v = edgeMakers[key](); v.userData.kept = true; edgeCache.set(key, v); }
    return v;
}

/**
 * Makes these biomes' prop kinds, then the edge's kept pieces, in idle time, one a slice, while canRun() says so (the menu).
 * @param {string[]} biomeIds
 * @param {() => boolean} canRun
 */
export function prepareObstacleKinds(biomeIds, canRun) {
    const idle = globalThis.requestIdleCallback
        ? (f) => globalThis.requestIdleCallback(f, { timeout: 1000 })
        : (f) => setTimeout(() => f({ timeRemaining: () => 8, didTimeout: false }), 50);
    const queue = [...biomeIds.map(id => () => stepKinds(id)), ...Object.keys(edgeMakers).map(key => () => (edgeKept(key), true))];
    const work = (deadline) => {
        if (!queue.length) return;
        if (!canRun()) { setTimeout(() => idle(work), 500); return; }
        do {
            if (queue[0]()) queue.shift();
        } while (queue.length && deadline.timeRemaining() > 4);
        if (queue.length) idle(work);
    };
    idle(work);
}

function* kindSteps(biomeId) {
    const rough = (extra = {}) => cutAway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true, ...extra }));
    const plain = (extra = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true, ...extra });
    const out = {};
    if (biomeId === 'snow') {
        out.boulder = { geos: [smoothBoulderGeo(11, SNOW_ROCK), smoothBoulderGeo(12, SNOW_ROCK), smoothBoulderGeo(13, SNOW_ROCK)], mat: rough({ flatShading: false, roughness: 0.85 }), solid: true, place: s => [s.r, s.r, s.r] }; // smooth, as the plains' (faceted read as triangulated)
        yield;
        out.pine = { geos: [pineGeo(false, true)], mat: rough(), solid: true, place: s => [s.r * 2.3, s.h, s.r * 2.3] };
        yield;
        out.mound = { geos: [moundGeo(1), moundGeo(2, true), moundGeo(3, true)], mat: plain({ flatShading: false }), place: d => [28 * d.s, 28 * d.s, 22 * d.s] };
        yield;
        out.shard = { geos: [shardGeo()], mat: plain({ roughness: 0.3 }), place: d => [18 * d.s, 15 * d.s, 18 * d.s] };
        yield;
        // what pokes through and lies under the snow (trees and rocks alone were boring)
        out.drygrass = { geos: [deadGrassGeo(3), deadGrassGeo(4)], mat: upLit(plain({ flatShading: false })), /* its normals all point up: lit as the ground, both sides */ place: d => [30 * d.s, 30 * d.s, 30 * d.s] };
        yield;
        out.shrub = { geos: [bareShrubGeo(5), bareShrubGeo(6)], mat: plain(), place: d => [40 * d.s, 40 * d.s, 40 * d.s] };
        yield;
        out.snowlog = { geos: [snowLogGeo()], mat: plain({ flatShading: false }), place: d => [26 * d.s, 26 * d.s, 26 * d.s] };
        yield;
        out.stump = { geos: [snowStumpGeo()], mat: plain(), place: d => [20 * d.s, 24 * d.s, 20 * d.s] };
        yield;
        out.tracks = { geos: [tracksGeo(7), tracksGeo(8)], mat: plain({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), place: d => [70 * d.s, 1, 70 * d.s] };
        yield;
        out.fence = { geos: [fenceGeo(9), fenceGeo(10)], mat: plain(), place: d => [50 * d.s, 50 * d.s, 50 * d.s] };
        yield;
        out.campfire = { geos: [campfireGeo(11)], mat: plain(), place: d => [36 * d.s, 36 * d.s, 36 * d.s] };
        yield;
        // smooth and glossy: the cursor light glints off it, as off ice
        out.ice = { geos: [iceGeo(3)], mat: new THREE.MeshStandardMaterial({ map: iceTexture(), transparent: true, depthWrite: false, roughness: 0.3 /* 0.12 blew the glint out into a glowing blob */, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), zone: true };
        yield;
    } else if (biomeId === 'desert') {
        out.mesa = { geos: [mesaGeo(21), mesaGeo(22)], mat: rough(), solid: true, place: s => [s.r * 1.25, s.h * 0.95, s.r * 1.25] }; // the butte's foot meets the collision circle; a little lower than wide (as tall read as a block)
        yield;
        out.rock = { geos: [boulderGeo(23, RED_ROCK), boulderGeo(24, RED_ROCK), boulderGeo(25, RED_ROCK)], mat: rough(), solid: true, place: s => [s.r, s.r, s.r] };
        yield;
        out.cactus = { geos: [cactusGeo()], mat: rough(), solid: true, place: s => [s.h, s.h, s.h] }; // trunk radius 0.1 of its height: 7-12 inside the 16 it blocks
        yield;
        out.bones = { geos: [bonesGeo(0), bonesGeo(1)], mat: plain(), place: d => [34 * d.s, 34 * d.s, 34 * d.s] };
        yield;
        out.pebble = { geos: [pebbleGeo(0x9b7a55)], mat: plain(), place: d => [7 * d.s, 7 * d.s, 7 * d.s] };
        yield;
        out.quicksand = { geos: [pitGeo(5)], mat: quicksandMaterial(TextureGenerator.generateGroundMaps('desert')), zone: true };
        yield;
    } else {
        out.boulder = { geos: [smoothBoulderGeo(37), smoothBoulderGeo(31), smoothBoulderGeo(43)], mat: rough({ flatShading: false, roughness: 0.85 }), solid: true, place: s => [s.r * 1.0, s.r, s.r * 1.0] };
        yield;
        out.tree = { geos: [treeGeo(41), stumpGeo()], mat: rough(), solid: true, pick: s => (s.h < 60 ? 1 : 0), place: s => (s.h < 60 ? [s.r, s.h, s.r] : [s.h, s.h, s.h]) }; // trunk radius 0.13 of its height: 12-18 inside the 20-26 it blocks
        yield;
        out.tuft = { geos: [tuftGeo()], mat: plain(), place: d => [16 * d.s, 18 * d.s, 16 * d.s] };
        yield;
        out.pebble = { geos: [pebbleGeo(0x7d786f)], mat: plain(), place: d => [7 * d.s, 7 * d.s, 7 * d.s] };
        yield;
        // colour against the green: yellow, white and violet flowers; bushes; fallen logs
        out.flowers = { geos: [flowersGeo(0xf0d040, 1), flowersGeo(0xf2f0ea, 2), flowersGeo(0xa070d8, 3)], mat: plain(), place: d => [38 * d.s, 22 * d.s, 38 * d.s] };
        yield;
        out.bush = { geos: [bushGeo(5), bushGeo(6)], mat: plain(), place: d => [26 * d.s, 26 * d.s, 26 * d.s] };
        yield;
        out.log = { geos: [logGeo()], mat: plain(), place: d => [34 * d.s, 34 * d.s, 34 * d.s] };
        yield;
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
                if (!mine.length) { if (!def.cached) geo.dispose(); return; }
                const mesh = new THREE.InstancedMesh(geo, def.mat, mine.length);
                // each cell's instances together, so the cells in view can be packed to the front and the rest
                // left undrawn (PropCells); `items` keeps this order, an item's index its instance's
                mine.sort((a, b) => propCell(a) - propCell(b));
                if (!geo.boundingSphere) geo.computeBoundingSphere();
                const cells = [];
                mine.forEach((it, i) => {
                    q.setFromAxisAngle(up, it.rot || 0);
                    if (isZone) { p.set(it.x, 0.6 + groundH(it.x, it.y), it.y); sc.set(it.r, 1, it.r); }
                    else { p.set(it.x, groundH(it.x, it.y), it.y); sc.fromArray(def.place(it)); }
                    m.compose(p, q, sc);
                    mesh.setMatrixAt(i, m);
                    const v = 0.9 + shade() * 0.2;
                    mesh.setColorAt(i, col.setRGB(v, v, v));
                    const c = propCell(it);
                    let cell = cells[cells.length - 1];
                    if (!cell || cell.cell !== c) cells.push(cell = { cell: c, start: i, count: 0, box: new THREE.Box3(), reach: 0 });
                    cell.count++;
                    cell.box.expandByPoint(p);
                    cell.reach = Math.max(cell.reach, geo.boundingSphere.radius * Math.max(sc.x, sc.y, sc.z));
                });
                mesh.instanceMatrix.needsUpdate = true;
                if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
                mesh.computeBoundingSphere();
                mesh.castShadow = !!def.solid;
                mesh.receiveShadow = true;
                // culled by cell to the camera's view (a cell's bounds grown by its props' size, and for casters by
                // the reach of their shadows into view): drawing every prop on the field cost most of the scene's
                // triangles, again in each shadow pass
                for (const cell of cells) {
                    cell.sphere = cell.box.getBoundingSphere(new THREE.Sphere());
                    cell.sphere.radius += cell.reach + (mesh.castShadow ? 300 : 0);
                }
                mesh.frustumCulled = false;
                mesh.userData = { kind: def.kind, items: mine, cached: !!def.cached, arcs: new EdgeArcs(mesh, cells) }; // the lab's look checks find a prop's instance here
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
                p.set(s.x, 0.8 + groundH(s.x, s.y), s.y);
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

        // the edge is made later, in a frame of its own (finishEdge), and takes this place among the meshes
        this.pendingEdge = layout.boundary ? { biomeId, boundary: layout.boundary, at: this.group.children.length } : null;

        const by = (list, kind) => list.filter(o => o.kind === kind);
        for (const [kind, def] of Object.entries(defs)) {
            def.kind = kind;
            if (def.zone) add(def, by(layout.zones, kind), true);
            else if (def.solid) add(def, by(layout.solids, kind), false);
            else add(def, by(layout.decor, kind), false);
        }
    }

    /**
     * Makes the edge build() left for later (the lake's shore, water and reeds, the cliffs, the forest): most of
     * the field's per-run cost, so not in the Start click's frame. False when there was none to make.
     */
    finishEdge() {
        const p = this.pendingEdge;
        if (!p) return false;
        this.pendingEdge = null;
        const made = edgeMeshes(p.biomeId, p.boundary);
        for (const e of made) this.group.add(e);
        // in build()'s order: after the contact shadows, before the props
        this.group.children.splice(this.group.children.length - made.length, made.length);
        this.group.children.splice(p.at, 0, ...made);
        return true;
    }

    /** Keeps the cut-away circle on the local players (call per drawn frame). */
    update(players, camera) {
        // the lake's ripples drift (a slow offset, the same every frame rate)
        const now = performance.now() / 1000;
        if (camera) {
            camera.updateMatrixWorld();
            edgeFrustum.setFromProjectionMatrix(edgeViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        }
        for (const child of this.group.children) {
            const mt = child.material;
            if (mt && mt.userData && mt.userData.ripple) mt.normalMap.offset.set(now * 0.02, now * 0.013);
            if (camera && child.userData.arcs) child.userData.arcs.cull(edgeFrustum);
        }
        lapTime.value = now % 380; // a whole number of lapping cycles (19 / 5 s), so the wrap doesn't jump
        let n = 0;
        for (const pl of players || []) {
            if (n >= 2) break;
            if (!pl || pl.netRemote) continue;
            cut.uCutFocus.value[n++].set(pl.x + pl.width / 2, 24, pl.y + pl.height / 2, 1);
        }
        for (; n < 2; n++) cut.uCutFocus.value[n].set(0, 0, 0, 0);
    }

    clear() {
        this.pendingEdge = null;
        for (const child of [...this.group.children]) {
            this.group.remove(child);
            if (child.userData.cached) { child.dispose(); continue; } // the biome's kept geometry and material (kindCache)
            if (!child.userData.shared) { // an edge arc's are the first arc's, freed with it
                if (!child.geometry.userData.kept) child.geometry.dispose(); // (kept: edgeKept)
                if (child.material) {
                    const map = child.material.map;
                    if (map && !child.material.userData.sharedMaps && !map.userData.kept) map.dispose(); // the quicksand's are the ground's
                    if (child.material.userData.ripple && !child.material.normalMap.userData.kept) child.material.normalMap.dispose();
                    if (child.material.userData.extraTex) child.material.userData.extraTex.dispose();
                    child.material.dispose();
                }
            } else if (child.userData.ownsReflection) { // the reflections share the reeds' geometry and one material
                child.material.userData.extraTex.dispose();
                child.material.dispose();
            }
            if (child.dispose) child.dispose();
        }
    }
}
