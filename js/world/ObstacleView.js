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

/** A unit-radius rock sitting on y=0, about `tall` high. */
function rockGeo(seed, tall, colors) {
    let g = new THREE.IcosahedronGeometry(1, 1);
    jitter(g, 0.35, seed, false);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        // its underside squashed flat and sunk: no flat-cut band at its foot, and no downward faces showing
        // (those stayed unlit, a hard black belt round its lower half)
        pos.setY(i, ((y < 0 ? y * 0.25 : y) + 0.12) * tall * 1.15);
    }
    return paint(g, (x, y, z, ny) => {
        // Caps (moss, snow) on the upward faces; a partial cap in a few smooth patches across the top (a
        // random pick per face read as a checkerboard)
        const n = Math.sin(x * 2.3 + seed) + Math.sin(z * 1.9 + seed * 0.7) + Math.sin((x + z) * 1.3);
        const patch = (colors.capShare ?? 1) >= 1 || n > 1.4 - (colors.capShare ?? 1) * 3;
        if (colors.cap && ny > (colors.capNy ?? 0.45) && y > tall * 0.5 && patch) return colors.cap;
        return ((Math.floor((x + z) * 3) & 1) ? colors.a : colors.b);
    });
}

/**
 * One broken chunk of granite, about unit radius on y=0: a jittered ball sliced by a few fracture planes
 * (each flattens what lies past it into one facet), so it has the flat broken faces of real rock and not
 * a potato's.
 */
function chunkGeo(seed, tall) {
    const rand = rng(seed);
    // coarse and only a little shaken, so each fracture flattens many triangles into one plane (a fine,
    // shaken ball shaded like crumpled foil)
    const g = new THREE.IcosahedronGeometry(1, 1);
    jitter(g, 0.08, seed, false);
    const pos = g.attributes.position;
    const v = new THREE.Vector3();
    const planes = [];
    for (let k = 0; k < 8; k++) {
        // a flat top, steep side joints round it, a few slanted breaks between
        const a = (k / 8) * Math.PI * 2 + rand() * 0.6, up = k === 0 ? 0.95 : k < 6 ? rand() * 0.2 : 0.4 + rand() * 0.25;
        const n = new THREE.Vector3(Math.cos(a) * (1 - up), up, Math.sin(a) * (1 - up)).normalize();
        planes.push([n, k === 0 ? 0.5 + rand() * 0.1 : 0.5 + rand() * 0.22]);
    }
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        for (const [n, d] of planes) {
            const over = v.dot(n) - d;
            if (over > 0) v.addScaledVector(n, -over);
        }
        // squat, and its underside flat and sunk (downward faces stayed black, read as seams)
        const y = v.y < 0 ? v.y * 0.1 : v.y;
        pos.setXYZ(i, v.x, (y + 0.03) * tall, v.z);
    }
    return g;
}

/**
 * A plains outcrop: a big granite chunk, a smaller one leaning on it, a few fallen chips; weathered dark
 * grey with a lichen speckle, moss in soft patches on its level tops only.
 */
function outcropGeo(seed) {
    const rand = rng(seed);
    const stone = [0x74706a, 0x6a6761, 0x7c776f].map(c => new THREE.Color(c));
    const lichen = new THREE.Color(0x6f6e60);
    const moss = [0x3a4a2a, 0x43552f].map(c => new THREE.Color(c)); // dull, near the grass (bright read as a sticker)
    const parts = [];
    const pieces = [[-0.12, 0, 0.82, 0.78], [0.5, 0.25, 0.45, 0.62], [0.62, -0.42, 0.16, 0.6], [-0.55, 0.62, 0.12, 0.7], [0.1, -0.8, 0.1, 0.6]];
    const turn = rand() * Math.PI * 2;
    pieces.forEach(([x, z, size, tall], i) => {
        const g = chunkGeo(seed * 7 + i, tall);
        g.rotateY(rand() * Math.PI * 2);
        g.scale(size, size, size);
        const c = Math.cos(turn), s = Math.sin(turn);
        g.translate(x * c - z * s, 0, x * s + z * c);
        parts.push(paint(g, (px, py, pz, ny) => {
            const h = hash3(px, py, pz);
            if (ny > 0.88 && py > 0.3 * size) {
                const n = Math.sin(px * 4.1 + seed) + Math.sin(pz * 3.7 + seed * 0.3) + Math.sin((px - pz) * 2.9);
                if (n > 0.6) return moss[h < 0.5 ? 0 : 1];
            }
            if (h < 0.03) return lichen;
            // a shade per fracture face (by its normal), not per triangle: a face reads as one plane
            const f = hash3(Math.round(ny * 4), 1, Math.round(Math.atan2(pz, px) * 1.3));
            return stone[Math.floor(f * 3) % 3];
        }));
    });
    return mergeGeometries(parts);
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
    const segs = 7; // few sides: angular faces, not a turned drum
    const rand = rng(seed);
    const pos = [];
    // (radius, height) up a crag, both shaken per corner and level
    const levels = [[1, 0], [0.9, 0.3], [0.74, 0.62], [0.55, 0.9], [0.45, 1]];
    const crag = (cx, cz, size, tall) => {
        const twist = rand() * Math.PI;
        const corner = Array.from({ length: segs }, () => 0.8 + rand() * 0.4);
        const shake = levels.map(() => Array.from({ length: segs }, () => [(rand() - 0.5) * 0.18, (rand() - 0.5) * 0.08]));
        // the top a broken slope, steep one way
        const ta = rand() * Math.PI * 2, slope = 0.06 + rand() * 0.06;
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
    crag(0, 0, 0.6, 1);
    for (const [ang, dist, size, tall] of [[0, 0.34, 0.4, 0.7], [2.4, 0.36, 0.36, 0.5], [4.3, 0.34, 0.32, 0.34]]) {
        crag(Math.cos(turn + ang) * dist, Math.sin(turn + ang) * dist, size, tall);
    }
    // scree: a few fallen blocks at the foot
    for (let s = 0; s < 4; s++) {
        const a = turn + 1 + s * 1.6 + rand() * 0.6, d = 0.72 + rand() * 0.12, r = 0.07 + rand() * 0.05;
        const blk = new THREE.DodecahedronGeometry(r, 0).toNonIndexed();
        blk.scale(1, 0.7, 1);
        blk.translate(Math.cos(a) * d, r * 0.35, Math.sin(a) * d);
        const p = blk.attributes.position.array;
        for (let i = 0; i < p.length; i++) pos.push(p[i]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const talus = new THREE.Color(0x9a5a36);
    const cliffs = [0xc46e3e, 0xa9532e, 0xd4844e].map(c => new THREE.Color(c)); // orange sandstone in bands, apart from the red rock (tan went olive under the blue sky fill)
    const top = new THREE.Color(0xc8824e);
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
    const g = new THREE.CylinderGeometry(radius, radius * 1.05, y1 - y0, 16, 3, true);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const a = Math.atan2(pos.getZ(i), pos.getX(i));
        const k = Math.round((a / (Math.PI * 2)) * 16);
        const rib = (k & 1) ? 0.9 : 1;
        pos.setX(i, pos.getX(i) * rib);
        pos.setZ(i, pos.getZ(i) * rib);
    }
    g.translate(0, (y0 + y1) / 2, 0);
    const dome = new THREE.SphereGeometry(radius, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2);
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
    for (const [side, y0, h] of [[1, 0.36, 0.3], [-1, 0.5, 0.24]]) {
        const out = new THREE.CylinderGeometry(0.062, 0.07, 0.15, 12, 1, true);
        out.rotateZ(side * Math.PI / 2);
        out.translate(side * 0.155, y0, 0);
        parts.push(paint(out, plain));
        const elbow = new THREE.SphereGeometry(0.064, 10, 6);
        elbow.translate(side * 0.22, y0, 0);
        parts.push(paint(elbow, plain));
        const up = paint(ribbed(0.064, y0, y0 + h), ribs);
        up.translate(side * 0.22, 0, 0);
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

/**
 * An ice sheet, radius about 1, flat on the ground: plates of pale blue ice of a few shades on a sheet of
 * dark ice that shows through thin cracks between them and rims the whole, its edge ragged. Rings shaded from the middle out read as a
 * pond's depth.
 */
function iceGeo(seed) {
    const rand = rng(seed);
    // bluer than the snow ground's pale patches, so the hazard's edge reads apart from them
    const shades = [0x9fd2ea, 0x8cc6e2, 0xaedaee, 0x80bcda].map(c => new THREE.Color(c));
    const under = new THREE.Color(0x2c5876); // the dark ice seen through the cracks, one sheet under the plates
    const rings = [[0, 0.34, 4], [0.34, 0.68, 8], [0.68, 1, 13]];
    const gap = 0.01;
    const pos = [], col = [];
    // every crack between rings ragged too (round ones read as a dartboard)
    const edge = (r, a) => (r >= 1 ? 0.9 + hash3(Math.cos(a) * 9, seed, Math.sin(a) * 9) * 0.18 : r * (0.82 + hash3(Math.cos(a) * 5, r * 7, Math.sin(a) * 5) * 0.36));
    rings.forEach(([r0, r1, n], ri) => {
        const off = rand() * Math.PI * 2;
        const cuts = Array.from({ length: n + 1 }, (_, j) => off + ((j + (j % n ? (rand() - 0.5) * 0.5 : 0)) / n) * Math.PI * 2);
        for (let j = 0; j < n; j++) {
            const a0 = cuts[j], a1 = cuts[j + 1];
            // the plate's outline: along its inner arc, then back along its outer one
            const pts = [];
            const steps = ri === 2 ? 3 : 2;
            for (let k = 0; k <= steps; k++) { const a = a0 + (a1 - a0) * k / steps; const r = edge(r0, a); if (r > 0 || k === 0) pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
            for (let k = steps; k >= 0; k--) { const a = a0 + (a1 - a0) * k / steps; const r = edge(r1, a); pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
            const cx = pts.reduce((m, p) => m + p[0], 0) / pts.length, cz = pts.reduce((m, p) => m + p[1], 0) / pts.length;
            // shrink toward its middle by a crack's width
            const sp = pts.map(([x, z]) => { const d = Math.hypot(x - cx, z - cz) || 1; const k = Math.max(0, 1 - gap / d); return [cx + (x - cx) * k, cz + (z - cz) * k]; });
            const c = shades[Math.floor(rand() * shades.length)];
            for (let k = 0; k < sp.length; k++) {
                const p0 = sp[k], p1 = sp[(k + 1) % sp.length];
                pos.push(cx, 1, cz, p0[0], 1, p0[1], p1[0], 1, p1[1]); // a unit over the dark sheet: 0.15 z-fought it // wound to face up, as patchGeo
                for (let v = 0; v < 3; v++) col.push(c.r, c.g, c.b);
            }
        }
    });
    // the sheet under the plates, a touch wider: the cracks show dark ice, and the hazard has one outline
    const n = 48;
    for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
        const r0 = edge(1, a0) + 0.03, r1 = edge(1, a1) + 0.03;
        pos.push(0, 0, 0, Math.cos(a0) * r0, 0, Math.sin(a0) * r0, Math.cos(a1) * r1, 0, Math.sin(a1) * r1);
        for (let v = 0; v < 3; v++) col.push(under.r, under.g, under.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    return g;
}

/**
 * A quicksand pool, radius about 1, flat on the ground: the ground's own sand (its texture, lined up with
 * the ground's) wet, darker and greyer toward the middle, fading into the dry ground at its ragged rim.
 * The colours here only tint the ground's texture (quicksandMaterial).
 */
function pitGeo(seed) {
    const segs = 48, rings = 10;
    const rand = rng(seed);
    const wob = Array.from({ length: segs }, () => 0.9 + rand() * 0.2);
    const pos = [], col = [];
    const wet = new THREE.Color(0x4c4844); // dark and a touch grey, as wet sand is
    const dry = new THREE.Color(0xffffff);
    const c = new THREE.Color();
    const at = (b, i) => {
        const a = (i / segs) * Math.PI * 2;
        const r = (b / rings) * wob[i % segs];
        return [Math.cos(a) * r, 0, Math.sin(a) * r];
    };
    const vert = (b, i) => {
        pos.push(...at(b, i));
        const t = b / rings;
        // the wet middle, then a short soft fade to the dry ground at the rim
        c.copy(wet).lerp(dry, THREE.MathUtils.smoothstep(t, 0.8, 1)).multiplyScalar(t < 0.3 ? 0.92 + t * 0.27 : 1);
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
        vertexColors: true, roughness: 0.7, metalness: 0,
        map: maps.map, normalMap: maps.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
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
        const snowRock = { a: new THREE.Color(0x4c535e), b: new THREE.Color(0x454c57), cap: SNOW, capNy: 0.62 };
        out.boulder = { geos: [rockGeo(11, 0.75, snowRock), rockGeo(12, 0.6, snowRock)], mat: rough(), solid: true, place: s => [s.r * 1.08, s.r * 1.0, s.r * 1.08] };
        out.pine = { geos: [pineGeo()], mat: rough(), solid: true, place: s => [s.r * 2.3, s.h, s.r * 2.3] };
        out.mound = { geos: [moundGeo()], mat: plain(), place: d => [28 * d.s, 28 * d.s, 22 * d.s] };
        out.shard = { geos: [shardGeo()], mat: plain({ roughness: 0.3 }), place: d => [18 * d.s, 15 * d.s, 18 * d.s] };
        out.ice = { geos: [iceGeo(3)], mat: plain({ roughness: 0.8, metalness: 0, flatShading: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), zone: true };
    } else if (biomeId === 'desert') {
        const red = { a: new THREE.Color(0xa0603c), b: new THREE.Color(0x8e5335) };
        out.mesa = { geos: [mesaGeo(21), mesaGeo(22)], mat: rough(), solid: true, place: s => [s.r * 1.25, s.h * 1.45, s.r * 1.25] }; // cliffs at 0.63-0.72 of the radius meet the collision circle
        out.rock = { geos: [rockGeo(23, 0.7, red), rockGeo(24, 0.55, red)], mat: rough(), solid: true, place: s => [s.r * 1.08, s.r, s.r * 1.08] };
        out.cactus = { geos: [cactusGeo()], mat: rough(), solid: true, place: s => [s.h, s.h, s.h] }; // trunk radius 0.1 of its height: 7-12 inside the 16 it blocks
        out.bones = { geos: [bonesGeo()], mat: plain(), place: d => [22 * d.s, 22 * d.s, 22 * d.s] };
        out.pebble = { geos: [pebbleGeo(0x9b7a55)], mat: plain(), place: d => [7 * d.s, 7 * d.s, 7 * d.s] };
        out.quicksand = { geos: [pitGeo(5)], mat: quicksandMaterial(TextureGenerator.generateGroundMaps('desert')), zone: true };
    } else {
        out.boulder = { geos: [outcropGeo(31), outcropGeo(32)], mat: rough(), solid: true, place: s => [s.r * 1.08, s.r, s.r * 1.08] };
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
