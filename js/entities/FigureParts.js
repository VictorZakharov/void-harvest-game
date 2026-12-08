import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RIG } from './FigureRig.js';

// The figure's parts, in the rest pose of the base build (FigureRig.js):
// a toy's rounded pieces, a pill torso, a neck and a round head with dot
// eyes, upper arms and forearms, thighs and shins as capsules whose ends
// meet round at the joints, mitten hands and rounded feet. Each part
// belongs to one bone; the enemies' shader (EnemyFigure.js) turns each
// bone about its joint, and the player (PlayerMeshFactory.js) hangs each
// bone's parts on a group at its joint.

export const BONE = {
    BODY: 0, TORSO: 1,
    L_UPPER: 2, L_FORE: 3, R_UPPER: 4, R_FORE: 5, GUN: 6,
    L_THIGH: 7, L_SHIN: 8, L_FOOT: 9, R_THIGH: 10, R_SHIN: 11, R_FOOT: 12,
};

/** Each bone's joint in the rest pose: the point it turns about. */
export function bonePivot(bone) {
    const { shoulderY: sy, upperArm, forearm, hipY: hy, thigh, shin, armX, legX } = RIG;
    switch (bone) {
        case BONE.L_UPPER: return [-armX, sy, 0];
        case BONE.R_UPPER: return [armX, sy, 0];
        case BONE.L_FORE: return [-armX, sy - upperArm, 0];
        case BONE.R_FORE: case BONE.GUN: return [armX, sy - upperArm, 0];
        case BONE.L_THIGH: return [-legX, hy, 0];
        case BONE.R_THIGH: return [legX, hy, 0];
        case BONE.L_SHIN: return [-legX, hy - thigh, 0];
        case BONE.R_SHIN: return [legX, hy - thigh, 0];
        case BONE.L_FOOT: return [-legX, hy - thigh - shin, 0];
        case BONE.R_FOOT: return [legX, hy - thigh - shin, 0];
        default: return [0, 0, 0];
    }
}

/** Sizes of the pieces (the figure's own units). */
export const PART = {
    head: 7.5, headY: 61,
    neck: 2.2,
    torso: { depth: 0.78 }, // its outline is TORSO, below
    // each limb one tube, tapering through its joints: no step, ring or ball at the elbow or knee
    upperArm: 2.2, elbow: 2.0, forearm: 1.8, hand: 3.0,
    thigh: 2.6, knee: 2.35, shin: 2.05,
    eye: 1.5,
    gun: 3.6,
};

/**
 * How far round a bend a limb's skin follows each joint: across a band
 * this far either side of the joint it goes from the bone above to the
 * one below, so the bend is a smooth curve. The shoulder's and hip's
 * bands start inside the body: the limb's root stays with the torso.
 */
const BAND = { shoulder: [2.4, 3.2], elbow: 2.6, hip: [2.8, 4.0], knee: 2.9, ankle: [0.4, 1.6] };

/** 0 above `top`, 1 below `bottom`, smooth between. */
function follow(y, top, bottom) {
    const t = Math.min(1, Math.max(0, (top - y) / (top - bottom)));
    return t * t * (3 - 2 * t);
}

/**
 * The torso's outline from the crotch up, [radius, y]: round under the
 * hips (as wide as the thighs' tops, so the legs run out of it), a slim
 * waist, the chest, then sloped shoulders (the arms' tops sit in them)
 * narrowing into the neck, closed inside the head. After a vinyl toy's
 * body (Codex reference pictures, 2026-12-08).
 */
const TORSO = [
    [0, 23.6], [1.4, 23.68], [2.6, 23.9], [3.6, 24.3], [4.4, 24.8], [5.1, 25.5], [5.6, 26.4], [5.95, 27.4], [6.1, 28.4], [6.1, 29.6], [6.0, 31], [5.5, 34.5], [5.2, 38],
    [5.2, 42], [5.7, 45.5], [6.3, 48.2], [6.1, 50.2], [5.1, 51.8], [3.7, 53.1], [2.5, 54.6], [2.3, 56.5], [1.4, 58.5], [0, 59],
];
/**
 * The enemies' torso: the same outline in fewer points (hundreds of them
 * on screen, each a few dozen pixels tall), closed just inside the neck's
 * sleeve, since above it the head hides everything.
 */
const TORSO_LEAN = [
    [0, 23.6], [3.4, 24.1], [5.6, 26.4], [6.1, 28.6], [5.3, 36], [5.4, 44], [6.3, 48.2], [5.6, 51.2], [3.7, 53.1], [0, 55.2],
];

/** How far the torso's shoulder follows its arm: most at the joint, none past SHOULDER_REACH from it. */
const SHOULDER_PULL = 0.4, SHOULDER_REACH = 6.5;
/** Round each hip the torso follows its thigh by the thigh's own share at that height, out to HIP_REACH from the thigh's axis. */
const HIP_REACH = 6.5, HIP_INNER = 3;
/**
 * The torso is wider than round across the shoulders (side to side only):
 * its slope rolls over each arm's root, so the arm runs out of the shoulder
 * instead of hanging beside it. Most at SHOULDER_SPREAD.y, fading over
 * `below` and `above`.
 */
const SHOULDER_SPREAD = { amount: 0.2, y: 48, below: 6, above: 6 };

/**
 * The torso: TORSO turned round the y axis, flattened front to back. Round
 * each shoulder its skin follows the arm a little (`aSkin.x`, the share of
 * the arm's turn; the side is the vertex's own), so a raised arm lifts its
 * shoulder with it instead of bending out of a still body; round each hip
 * it follows the thigh the same way (`aSkin.y`).
 */
function torsoGeometry(d) {
    const pts = (d > 1 ? TORSO : TORSO_LEAN).map(([r, y]) => new THREE.Vector2(Math.max(1e-3, r), y));
    const g = new THREE.LatheGeometry(pts, d > 1 ? 12 * d : 10); // (18 tore teeth where the thighs leave it)
    g.scale(1, 1, PART.torso.depth);
    const p = g.attributes.position, n = p.count;
    // widen across the shoulders: x times k(y); the normals follow the
    // stretch (worked out, not recomputed, so the lathe's seam stays smooth)
    const sp = SHOULDER_SPREAD, nrm = g.attributes.normal;
    const k = (y) => 1 + sp.amount * (y < sp.y ? 1 - follow(y, sp.y, sp.y - sp.below) : follow(y, sp.y + sp.above, sp.y));
    for (let i = 0; i < n; i++) {
        const x = p.getX(i), y = p.getY(i), ky = k(y), dk = (k(y + 0.01) - k(y - 0.01)) / 0.02;
        const nx = nrm.getX(i) / ky, ny = nrm.getY(i) - nrm.getX(i) * x * dk / ky, nz = nrm.getZ(i);
        const l = Math.hypot(nx, ny, nz) || 1;
        p.setX(i, x * ky);
        nrm.setXYZ(i, nx / l, ny / l, nz / l);
    }
    const skin = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        // none at the middle, where the two sides meet
        const ax = Math.abs(x);
        const dist = Math.hypot(ax - RIG.armX, y - RIG.shoulderY, z);
        skin[i * 3] = SHOULDER_PULL * follow(dist, SHOULDER_REACH, 1.5) * (1 - follow(ax, RIG.armX * 0.6, 0));
        // under the hips, so the torso and the thigh's root move as one
        const across = Math.hypot(ax - RIG.legX, z);
        skin[i * 3 + 1] = follow(y, RIG.hipY + BAND.hip[0], RIG.hipY - BAND.hip[1]) * follow(across, HIP_REACH, HIP_INNER) * (1 - follow(ax, RIG.legX, 0));
    }
    g.setAttribute('aSkin', new THREE.BufferAttribute(skin, 3));
    return g;
}

/**
 * One limb as a single smooth tube down the y axis at x: `rings` are
 * [y, radius, x scale = 1] from the top down (a radius of 0 closes the end), and
 * `weights(y)` the [root, middle, end] joints' shares at that height
 * (`aSkin`). Its vertices are shared round each ring, so its normals are
 * smooth all the way.
 */
function limbTube(x, rings, radial, weights) {
    const pos = [], skin = [], index = [];
    const start = [];
    for (const [y, r, sx = 1] of rings) {
        start.push(pos.length / 3);
        const n = r > 0 ? radial : 1;
        const w = weights(y);
        for (let i = 0; i < n; i++) {
            const a = (i / radial) * Math.PI * 2;
            pos.push(x + Math.sin(a) * r * sx, y, Math.cos(a) * r);
            skin.push(w[0], w[1], w[2]);
        }
    }
    for (let k = 0; k < rings.length - 1; k++) {
        const a0 = start[k], b0 = start[k + 1];
        const aPole = rings[k][1] <= 0, bPole = rings[k + 1][1] <= 0;
        for (let i = 0; i < radial; i++) {
            const j = (i + 1) % radial;
            if (aPole) index.push(a0, b0 + i, b0 + j);
            else if (bPole) index.push(a0 + i, b0, a0 + j);
            else index.push(a0 + i, b0 + i, a0 + j, a0 + j, b0 + i, b0 + j);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aSkin', new THREE.Float32BufferAttribute(skin, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
}

/** A rounded end: rings from the tube's edge (radius r at y) to the pole, `dir` +1 up, -1 down. */
function dome(y, r, dir, steps, height = 1) {
    const out = [];
    for (let i = 1; i <= steps; i++) {
        const a = (i / steps) * Math.PI / 2;
        out.push([y + dir * r * height * Math.sin(a), i === steps ? 0 : r * Math.cos(a)]);
    }
    return dir > 0 ? out.reverse() : out;
}

/** The rings of a limb from `yTop` to `yBottom` through the joint at `yMid`, radii tapering r0 -> r1 -> r2. */
function limbRings(yTop, yMid, yBottom, r0, r1, r2, band, d, flare = 0) {
    // tapering through the joint, and flared at the root (where it runs into the body)
    const root = (y) => { const t = Math.max(0, Math.min(1, (y - (yTop - 5)) / 5)); return flare * t * t; };
    const r = (y) => root(y) + (y >= yMid ? r1 + (r0 - r1) * (y - yMid) / (yTop - yMid) : r2 + (r1 - r2) * (y - yBottom) / (yMid - yBottom));
    const ys = d > 1
        ? [yTop, yTop - 1.5, yTop - 3.5, (yTop + yMid) / 2, yMid + band, yMid + band / 2, yMid, yMid - band / 2, yMid - band, (yMid + yBottom) / 2, yBottom + 1.5, yBottom]
        : [yTop, yMid + band, yMid, yMid - band, yBottom];
    return ys.map(y => [y, r(y)]);
}

function ball(r, x, y, z, sx = 1, sy = 1, sz = 1, w = 8, h = 5) {
    const g = new THREE.SphereGeometry(r, w, h);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    return g;
}

/** A part that rides its bone whole: every vertex the same joint shares. */
function rigid(geo, a = 1, b = 1, c = 1) {
    const n = geo.attributes.position.count;
    const skin = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) skin.set([a, b, c], i * 3);
    geo.setAttribute('aSkin', new THREE.BufferAttribute(skin, 3));
    return geo;
}

/**
 * The parts: { bone, geo, role } with role 'body' (the figure's colour),
 * 'skin' (the player's head and neck), 'eye' or 'gun' ('gun2', the left
 * hand's, only with `secondGun`). Every geometry carries `aSkin`. `detail`
 * 1 is the enemies' (hundreds on screen), 2 the player's.
 */
export function figureParts(detail = 1, { secondGun = false } = {}) {
    const d = detail;
    const rad = d > 1 ? 12 : 6; // segments round an arm
    const legRad = d > 1 ? 16 : 6; // and a leg (12 left teeth where a thigh leaves the torso)
    const domeSteps = d > 1 ? 4 : 2;
    const rootSteps = d > 1 ? 4 : 1; // a limb's end inside the body: the enemies' closed in one point
    const parts = [];
    const add = (bone, geo, role = 'body') => parts.push({ bone, geo, role });
    const { shoulderY: sy, upperArm, forearm, hipY: hy, thigh, shin, armX, legX, gunLength } = RIG;

    // head, neck, eyes
    add(BONE.BODY, rigid(ball(PART.head, 0, PART.headY, 0, 1, 0.97, 1, d > 1 ? 10 * d : 8, d > 1 ? 7 * d : 6)), 'skin');
    // the neck: a skin-coloured sleeve just over the torso's own (the player's head and neck are skin)
    if (d > 1) { // the enemies' torso closes inside the head instead
        const neck = new THREE.CylinderGeometry(PART.neck + 0.15, PART.neck + 0.15, 3.6, 8 * d, 1, true);
        neck.translate(0, 56, 0);
        add(BONE.BODY, rigid(neck), 'skin');
    }
    for (const x of [-2.9, 2.9]) add(BONE.BODY, rigid(ball(PART.eye, x, PART.headY + 1, 6.6, 1, 1.15, 0.55, d > 1 ? 8 : 5, d > 1 ? 6 : 3)), 'eye');

    // the pill torso, a little flattened front to back
    add(BONE.TORSO, torsoGeometry(d));

    for (const [s, up] of [[-1, BONE.L_UPPER], [1, BONE.R_UPPER]]) {
        const x = s * armX, elbow = sy - upperArm, wrist = elbow - forearm;
        // shoulder to fingertips in one: rounded at the top inside the
        // shoulder, swelling past the wrist into a mitten (flattened side to
        // side) and rounded off, so the hand has no cuff or seam
        // a teardrop: the forearm widens slowly past the wrist to the fist's
        // widest, then rounds off
        const mitten = 0.85, hr = PART.hand - 0.5, fist = wrist - 3.2;
        const rings = [
            ...dome(sy - 1.5, PART.upperArm, 1, rootSteps, 1),
            ...limbRings(sy - 1.5, elbow, wrist, PART.upperArm, PART.elbow, PART.forearm, BAND.elbow, d),
            ...(d > 1 ? [[wrist - 1.1, PART.forearm + 0.25, mitten]] : []), [wrist - 2.2, hr - 0.2, mitten], [fist, hr, mitten],
            ...dome(fist, hr, -1, domeSteps, 0.85).map(([y, r]) => [y, r, mitten]),
        ];
        add(up, limbTube(x, rings, rad, (y) => [follow(y, sy + BAND.shoulder[0], sy - BAND.shoulder[1]), follow(y, elbow + BAND.elbow, elbow - BAND.elbow), 0]));
    }
    // the gun, a pistol in the right hand along the forearm: its grip down
    // through the fist, the slide on top of the fist (on top when the arm
    // aims) and a thinner barrel out to the muzzle, RIG.gunLength past the
    // wrist (where shots start)
    const gunGeo = (x) => {
        const wrist = sy - upperArm - forearm, fist = wrist - 2.8, hr = PART.hand - 0.5, top = hr + 1.2; // the slide's middle over the forearm's line
        const pieces = [];
        const box = (w, h, dep, r, px, py, pz, tilt = 0) => {
            // the player's rounded (r 0: a plain box, the sights); the enemies' plain boxes (a few pixels on screen)
            const b = d > 1 && r ? new RoundedBoxGeometry(w, h, dep, 1, r) : new THREE.BoxGeometry(w, h, dep);
            if (tilt) b.rotateX(tilt);
            b.translate(px, py, pz);
            pieces.push(b);
        };
        const muzzle = wrist - gunLength, slideEnd = muzzle + 1.6;
        // slide: from over the wrist to near the muzzle
        box(2.0, wrist + 0.6 - slideEnd, 2.2, 0.6, x, (wrist + 0.6 + slideEnd) / 2, top);
        // grip: from under the slide down into the fist (its end inside the
        // fist, which wraps it), raked back toward the wrist
        box(1.7, 2.3, top + hr - 0.6, 0.55, x, fist + 0.4, (top - hr + 0.6) / 2, 0.22);
        // barrel, thinner than the slide, out past its front
        const barrel = new THREE.CylinderGeometry(0.7, 0.7, 2.0, 6 * d, 1, false);
        barrel.translate(x, muzzle + 1.0, top + 0.3);
        pieces.push(barrel);
        // rear and front sights
        if (d > 1) {
            box(1.0, 0.5, 0.6, 0, x, wrist + 0.2, top + 1.3);
            box(0.4, 0.5, 0.6, 0, x, slideEnd + 0.4, top + 1.3);
        }
        const indexed = pieces.map(g => { if (g.attributes.uv) g.deleteAttribute('uv'); return g.index ? g : mergeVertices(g); });
        const gun = mergeGeometries(indexed, false);
        pieces.forEach(g => g.dispose());
        return rigid(gun, 1, 1, 0);
    };
    add(BONE.GUN, gunGeo(armX), 'gun');
    if (secondGun) add(BONE.L_FORE, gunGeo(-armX), 'gun2');

    for (const [s, th] of [[-1, BONE.L_THIGH], [1, BONE.R_THIGH]]) {
        const x = s * legX, knee = hy - thigh, ankle = knee - shin;
        // hip to ankle in one: its top rounded inside the hips, its foot end rounded into the foot
        const rings = [...dome(hy, PART.thigh + 0.5, 1, rootSteps), ...limbRings(hy, knee, ankle, PART.thigh, PART.knee, PART.shin, BAND.knee, d, 0.5), ...dome(ankle, PART.shin, -1, rootSteps)];
        add(th, limbTube(x, rings, legRad, (y) => [
            follow(y, hy + BAND.hip[0], hy - BAND.hip[1]),
            follow(y, knee + BAND.knee, knee - BAND.knee),
            follow(y, ankle + BAND.ankle[0], ankle - BAND.ankle[1]),
        ]));
        const f = RIG.foot;
        add(th, rigid(ball(1, x, ankle + f.y, f.z, f.rx, f.ry, f.rz, d > 1 ? 6 * d : 6, d > 1 ? 4 * d : 4)));
    }
    return parts;
}

/**
 * All the parts as one geometry, each vertex tagged with its bone and its
 * own tint (`aPart`: bone, then r g b multiplying the instance's colour:
 * black eyes, white elsewhere; the gun's colour is the instance's own).
 */
export function mergedFigure(detail = 1) {
    const geos = figureParts(detail).map(({ bone, geo, role }) => {
        const g = geo;
        if (g.attributes.uv) g.deleteAttribute('uv');
        const n = g.attributes.position.count;
        const tag = new Float32Array(n * 4);
        const tint = role === 'eye' ? 0.02 : 1;
        for (let i = 0; i < n; i++) tag.set([bone, tint, tint, tint], i * 4);
        g.setAttribute('aPart', new THREE.BufferAttribute(tag, 4));
        return g;
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    return merged;
}
