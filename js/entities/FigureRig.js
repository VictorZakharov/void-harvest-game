// The figures' skeleton: the jointed stick figure every enemy and player is
// drawn as (EnemyFigure.js skins it on the GPU for the instanced enemies,
// PlayerMeshFactory.js builds it from meshes), its proportions, and the
// poses: walk, idle, aim, kneel, death. Pure maths, no three.js, so the
// unit tests hold the poses to their rules (tests/unit/figureRig.test.mjs).
//
// Units are the figure's own before its scale (an enemy's 0.7-1.2, the
// player's 0.85): the ground at y 0, the figure facing +z, x to its right.
// A limb's swing is a turn about x, positive swinging it backward; an arm or
// leg hangs straight down at 0. A knee bends only backward (positive), an
// elbow only forward (negative). Abduction turns a limb out to its own side.

/** Where the joints are in the rest pose, for the base build (armX 5.2, legX 3.3). */
export const RIG = {
    shoulderY: 50,
    upperArm: 9.5,
    forearm: 8.5,      // shoulder to wrist 18, as the old one-piece arm
    hipY: 28,
    thigh: 14,
    shin: 11.5,        // hip to ankle 25.5, the foot's 2.5 under it: 28
    armX: 5.2,         // the shoulders: the arms run out of the torso's sides, close in
    legX: 3.3,         // the legs close together, running out of the hips
    gunLength: 10,     // from the wrist along the forearm to the muzzle (a pistol)
    // the foot: an ellipsoid hung under the ankle, toe forward
    foot: { y: -1.0, z: 1.8, rx: 2.3, ry: 1.6, rz: 4.0 },
    kneeR: 2.5,        // the knee's ball, for what touches the ground when kneeling
};

/** Each kind's build: its scale, shoulder and hip spread, and walk. */
// Each gait's feet and arms (below), and the most steps a second: a walk's phase goes by the ground covered (feet don't skate), up
// to this; past it the feet slide instead, since more steps a second than
// a sprinter's read as one pumping leg (Last Stand's gait lessons). The
// game's enemies cover 3-17 leg lengths a second, most of it past the cap.
export const GAITS = {
    // stance: how far a planted foot goes under the hip; duty: the share of
    // a stride a foot is down (over half: one is always down); lift: the
    // swinging foot's rise
    walk: { stance: 20, duty: 0.56, lift: 4, arm: 0.62, cadence: 4.6 },
    run: { stance: 23, duty: 0.52, lift: 7, arm: 0.65, cadence: 5.4 },
    lumber: { stance: 18, duty: 0.6, lift: 3.5, arm: 0.42, cadence: 3.2 },
};

export const BUILDS = {
    basic: { scale: 0.85, armX: 5.2, legX: 3.3, gait: GAITS.walk },
    shooter: { scale: 0.85, armX: 5.2, legX: 3.3, gait: GAITS.walk },
    ice: { scale: 0.85, armX: 5.2, legX: 3.3, gait: GAITS.walk },
    fast: { scale: 0.7, armX: 5.2, legX: 3.3, gait: GAITS.run },
    tank: { scale: 1.2, armX: 8.7, legX: 5.5, gait: GAITS.lumber },
    player: { scale: 0.85, armX: 5.2, legX: 3.3, gait: GAITS.run },
};

export function buildOf(type) { return BUILDS[type] || BUILDS.basic; }

/** A blank pose: every joint at rest. */
export function newPose() {
    return {
        lSh: 0, lEl: 0, rSh: 0, rEl: 0,       // shoulders' swing, elbows' bend
        lHip: 0, lKnee: 0, rHip: 0, rKnee: 0, // hips' swing, knees' bend
        lAnk: 0, rAnk: 0,                     // ankles: positive tips the toe down
        lArmAbd: 0.16, rArmAbd: 0.16, legAbd: 0.03,
        drop: 0,                              // how far the body is lowered so a foot meets the ground
    };
}

/** Arms hang a little out so the hands clear the hips. */
const ARM_OUT = 0.2; // hanging a little out: the hands clear the hips

/**
 * Walking or running, at phase t (radians; one stride a turn), as foot
 * paths and two-bone IK (Last Stand's way: a cycle of joint turns alone
 * makes every planted foot skate). Each foot is on the ground for `duty`
 * of the stride, going straight back under the hip at the body's own pace,
 * then swings forward on a curve that first carries on back (the heel
 * kicks up) and rises `lift`. The hip is as high as the planted feet let
 * it be, so the body bobs, lowest as it lands. Each arm swings against its
 * own leg, its elbow bending more as it comes forward.
 */
export function walkPose(out, t, gait = GAITS.walk) {
    const u = ((t / (Math.PI * 2)) % 1 + 1) % 1;
    const ul = u, ur = (u + 0.5) % 1;
    const half = gait.stance / 2, reach = REACH;
    // the hip's height over the ground: the planted feet reach it
    let hipH = RIG.hipY - 0.6; // stood at rest with the knees a touch soft
    for (const v of [ul, ur]) {
        if (v < gait.duty) {
            const z = half - (v / gait.duty) * gait.stance;
            hipH = Math.min(hipH, ANKLE_H + Math.sqrt(reach * reach - z * z));
        } else {
            // a foot about to land ahead already draws the hip down to where
            // it will be, so the body doesn't drop in one frame as it lands
            // (and one just lifted lets go of it gradually)
            const w = (v - gait.duty) / (1 - gait.duty);
            const hold = Math.max(smooth((w - 0.6) / 0.4), 1 - smooth(w / 0.3));
            hipH = Math.min(hipH, ANKLE_H + Math.sqrt(reach * reach - half * half) + (1 - hold) * 6);
        }
    }
    leg(out, 'l', ul, hipH, gait);
    leg(out, 'r', ur, hipH, gait);
    arm(out, 'l', ul, gait);
    arm(out, 'r', ur, gait);
    out.lArmAbd = out.rArmAbd = ARM_OUT;
    out.legAbd = 0.03;
    return footDrop(out);
}

/** The ankle over the sole when the foot is flat. */
const ANKLE_H = -RIG.foot.y + RIG.foot.ry;
/** The most a leg reaches, hip to ankle (all the way straight reads as locked). */
const REACH = 0.985 * (RIG.thigh + RIG.shin);

function leg(out, side, v, hipH, gait) {
    const L = gait.stance, d = gait.duty, half = L / 2;
    if (v < d) {
        // planted: straight back under the hip; over its last part the heel
        // rises, the foot turning about its ball, which stays put
        const z = half - (v / d) * L;
        const roll = smooth((v - 0.7 * d) / (0.3 * d));
        let hk = solveLeg(out, side, z, ANKLE_H, hipH);
        let tilt = 0;
        for (let pass = 0; pass < 2 && roll > 0; pass++) {
            tilt = roll * Math.max(0, hk + 0.3);
            const b = ballAt(tilt);
            hk = solveLeg(out, side, z + BALL_Z - b.z, footClear(tilt), hipH);
        }
        out[side + 'Ank'] = tilt - hk;
    } else {
        const w = (v - d) / (1 - d);
        // Hermite from behind to ahead; the stance's own pace carried on at
        // the start (heel kicks back) and met again at landing, so the foot sets down moving with the ground
        const pace = -L * (1 - d) / d;
        const w2 = w * w, w3 = w2 * w;
        const z = (2 * w3 - 3 * w2 + 1) * -half + (w3 - 2 * w2 + w) * 0.5 * pace
            + (-2 * w3 + 3 * w2) * half + (w3 - w2) * pace;
        const rise = gait.lift * Math.sin(Math.PI * Math.pow(w, 0.8));
        // the foot hangs a little toe-down from the shin, then is brought
        // level for the landing; the ankle carried high enough that the
        // hanging toe clears the ground by the swing's rise (at push-off it
        // just touches, where the stance left it)
        const level = smooth((w - 0.45) / 0.55);
        const early = 1 - smooth(w / 0.4);
        let hk = solveLeg(out, side, z, ANKLE_H + rise, hipH), a = 0;
        for (let pass = 0; pass < 2; pass++) {
            a = (1 - level) * 0.3 + level * -hk;
            const tilt = hk + a, b = ballAt(tilt);
            hk = solveLeg(out, side, z + early * (BALL_Z - b.z), Math.max(ANKLE_H, footClear(tilt)) + rise, hipH);
        }
        out[side + 'Ank'] = a;
    }
}

const BALL_Z = RIG.foot.z + 0.7 * RIG.foot.rz;

/** The ball of the foot from the ankle, the foot tilted (positive toe down). */
function ballAt(tilt) {
    const c = Math.cos(tilt), s = Math.sin(tilt), y = -ANKLE_H;
    return { y: y * c - BALL_Z * s, z: y * s + BALL_Z * c };
}

/** How far the foot reaches under the ankle, tilted. */
function footClear(tilt) {
    const f = RIG.foot, c = Math.cos(tilt), s = Math.sin(tilt);
    return -(f.y * c - f.z * s) + Math.hypot(f.ry * c, f.rz * s);
}

/** Two-bone IK in the leg's plane, the knee in front; sets hip and knee, returns the shin's angle. */
function solveLeg(out, side, z, y, hipH) {
    const T = RIG.thigh, S = RIG.shin;
    const down = hipH - y;
    let D = Math.hypot(z, down);
    if (D > REACH) D = REACH;
    const inner = Math.acos(clamp((T * T + S * S - D * D) / (2 * T * S)));
    const beta = Math.acos(clamp((T * T + D * D - S * S) / (2 * T * D)));
    const toFoot = Math.atan2(-z, down); // from straight down, positive back
    const hip = toFoot - beta, knee = Math.PI - inner;
    out[side + 'Hip'] = hip;
    out[side + 'Knee'] = knee;
    return hip + knee;
}

function smooth(x) { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); }

function clamp(x) { return x < -1 ? -1 : x > 1 ? 1 : x; }

function arm(out, side, v, gait) {
    // back as the same side's knee is furthest forward, late in its swing
    const c = Math.cos(Math.PI * 2 * (v - 0.85));
    out[side + 'Sh'] = gait.arm * c + 0.05;
    out[side + 'El'] = -(0.35 + 0.5 * Math.max(0, -c));
}

const WALK_SAMPLES = 256;
const POSE_KEYS = Object.keys(newPose());

/**
 * walkPose read from a table made once per gait (WALK_SAMPLES across a
 * stride, linearly between them): the IK is too dear to run for every
 * enemy of a horde every frame. Within 2° of it.
 */
export function sampleWalk(out, t, gait = GAITS.walk) {
    let table = gait._table;
    if (!table) {
        table = gait._table = POSE_KEYS.map(() => new Float32Array(WALK_SAMPLES + 1));
        const p = newPose();
        for (let i = 0; i <= WALK_SAMPLES; i++) {
            walkPose(p, (i / WALK_SAMPLES) * Math.PI * 2, gait);
            POSE_KEYS.forEach((k, n) => { table[n][i] = p[k]; });
        }
    }
    let u = (t / (Math.PI * 2)) % 1;
    if (u < 0) u += 1;
    const x = u * WALK_SAMPLES, i = x | 0, f = x - i;
    for (let n = 0; n < POSE_KEYS.length; n++) {
        const col = table[n];
        out[POSE_KEYS[n]] = col[i] + (col[i + 1] - col[i]) * f;
    }
    return out;
}

/** How far the body goes in one step (half a stride), in the figure's units. */
export function stepLength(gait) {
    return gait.stance / (2 * gait.duty);
}

/**
 * The walk's phase after covering `dist` world units in `seconds`, for a
 * figure drawn at `scale`: 2π a stride, a planted foot's travel matching
 * the ground's, never more than the gait's steps a second.
 */
export function advancePhase(phase, dist, seconds, scale, gait) {
    const byGround = (Math.PI * dist) / (stepLength(gait) * scale);
    return phase + Math.min(byGround, Math.PI * gait.cadence * seconds);
}

/** Standing still, breathing at phase t. */
export function idlePose(out, t = 0) {
    const b = Math.sin(t) * 0.04;
    out.lSh = 0.05 + b; out.rSh = 0.05 + b;
    out.lEl = -0.25 - b; out.rEl = -0.25 - b;
    out.lHip = -0.04; out.rHip = -0.04;
    out.lKnee = 0.08; out.rKnee = 0.08;
    out.lAnk = -(out.lHip + out.lKnee); out.rAnk = -(out.rHip + out.rKnee);
    out.lArmAbd = out.rArmAbd = ARM_OUT;
    out.legAbd = 0.05;
    // the legs don't move standing: their drop is worked out once
    if (IDLE_DROP === null) IDLE_DROP = footDrop(out).drop;
    out.drop = IDLE_DROP;
    return out;
}

let IDLE_DROP = null;

/** One arm held straight out ahead, as it holds a gun (elbow straight: the muzzle maths needs it). */
export function aimArm(out, side, bob = 0) {
    out[side + 'Sh'] = -Math.PI / 2 + bob;
    out[side + 'El'] = 0;
    out[side + 'ArmAbd'] = 0;
    return out;
}

/** Down on the right knee to shoot: the left foot flat ahead, the right shin along the ground. */
export function kneelPose(out) {
    if (KNEEL) return Object.assign(out, KNEEL);
    out.lHip = -1.45; out.lKnee = 1.5; out.lAnk = -(out.lHip + out.lKnee);
    // the right shin slopes up to the ankle; the toes tucked under, touching the ground
    out.rHip = 0.15; out.rKnee = 1.58;
    // the ankle turned so the tucked toes and the knee both rest on the ground
    // (within the ankle's range; the toes no lower than the knee)
    let best = 0, gap = Infinity;
    for (let a = -0.65; a <= 0.85; a += 0.005) {
        out.rAnk = a;
        const j = legJoints(out, 'r'), g = j.sole - j.kneeLow;
        if (g >= 0 && g < gap) { gap = g; best = a; }
    }
    out.rAnk = best;
    out.lSh = -0.35; out.lEl = -0.9;
    out.rSh = 0; out.rEl = -0.3;
    out.lArmAbd = out.rArmAbd = ARM_OUT;
    out.legAbd = 0.12;
    return footDrop(out);
}

let KNEEL = null;
KNEEL = kneelPose(newPose());

/**
 * Dying, `p` 0 to 1 through the fall (the body topples as one about the
 * ground, EnemyInstancedRenderer, and is kept resting on its lowest
 * point): the knees buckle and the arms fly out as it goes, then it lies
 * slack. How it lies depends on which way it fell, `side` and `front`
 * (the fall's direction in the body's frame: right, forward; a unit
 * vector), so the limbs settle along the ground instead of through it or
 * up in the air: on its back or face the arms and legs spread out to the
 * sides; on its side they lie along the ground, bent at the knees and
 * elbows, and no joint bends toward the ground it lies on.
 * `splay` (-0.3..0.3, fixed per corpse) varies them.
 */
export function deathPose(out, p, splay = 0, side = 1, front = 0) {
    // the legs give way at once and stay folded through the fall; the body
    // goes slack only as it reaches the ground
    const fold = smooth(p / 0.3) * (1 - smooth((p - 0.6) / 0.4));
    const slack = smooth((p - 0.6) / 0.4);
    // the arms go out toward the fall (ahead when on its face, up and wide when on its back)
    const reach = Math.max(-1, Math.min(1, front));
    out.lSh = (-0.6 - 0.7 * reach) * fold; out.rSh = (-0.4 - 0.7 * reach) * fold;
    out.lEl = -0.2 - 0.6 * fold; out.rEl = -0.3 - 0.5 * fold;
    out.lArmAbd = 0.25 + 1.0 * fold; out.rArmAbd = 0.25 + 0.8 * fold;
    out.lHip = -0.4 * fold; out.rHip = -0.25 * fold;
    out.lKnee = 0.1 + 0.75 * fold; out.rKnee = 0.1 + 0.55 * fold;
    out.lAnk = -0.15 * fold; out.rAnk = -0.1 * fold; out.legAbd = 0.05 + 0.1 * fold;
    if (slack > 0) blendPose(out, out, lyingPose(_lying, side, front, splay), slack);
    return footDrop(out);
}

const _lying = newPose();

/**
 * Lying slack after falling toward (side, front) in the body's frame: the
 * ground is then the plane through the body square to that direction, so
 * each limb is laid along it, spread out from the body (arms wide, legs a
 * little apart), its elbow or knee only softly bent.
 */
export function lyingPose(out, side, front, splay = 0, kneeUp = true) {
    const n = Math.hypot(side, front) || 1;
    const d = [side / n, 0, front / n];
    // a direction's part along the ground plane, unit (or the fallback when it has none)
    const along = (v, fallback) => {
        const k = v[0] * d[0] + v[2] * d[2];
        const u = [v[0] - k * d[0], v[1], v[2] - k * d[2]];
        const l = Math.hypot(u[0], u[1], u[2]);
        return l > 0.2 ? [u[0] / l, u[1] / l, u[2] / l] : fallback;
    };
    // laid out from hanging straight down by psi toward u: swing and abduction from the direction
    const lay = (s, psi, u) => {
        const v = [Math.sin(psi) * u[0], -Math.cos(psi) + Math.sin(psi) * u[1], Math.sin(psi) * u[2]];
        const sh = -Math.asin(Math.max(-1, Math.min(1, v[2])));
        const abd = Math.atan2(v[0], -v[1]);
        return [sh, s * abd]; // the rig's abduction is out to the limb's own side
    };
    let legAbd = 0;
    // loose, not laid out: one arm flung wide (overhead), the other nearer the side; which one by the splay
    const wide = splay >= 0 ? -1 : 1;
    for (const [s, k] of [[-1, 'l'], [1, 'r']]) {
        // out to its own side, or (lying on that side) ahead of the body: one forward, one back
        const ahead = [0, 0, s < 0 ? 1 : -0.4];
        const psi = s === wide ? 1.7 + 0.5 * Math.abs(splay) : 0.75 + 0.5 * Math.abs(splay);
        const arm = lay(s, psi, along([s + 0.5 * ahead[0], 0, 0.5 * ahead[2]], along(ahead, [0, 0, 1])));
        out[k + 'Sh'] = arm[0]; out[k + 'ArmAbd'] = arm[1]; out[k + 'El'] = -0.08;
        const leg = lay(s, 0.3 + 0.15 * s * splay, along([s, 0, 0.3 * ahead[2]], along(ahead, [0, 0, 1])));
        out[k + 'Hip'] = leg[0]; out[k + 'Knee'] = 0.12; out[k + 'Ank'] = 0.4;
        legAbd += leg[1] / 2; // the rig turns both legs out alike: the mean of the two
    }
    // on its back, one knee drawn up, its foot flat on the ground
    const back = Math.max(0, -front / n);
    if (kneeUp && back > 0.5) {
        const k = wide < 0 ? 'r' : 'l';
        out[k + 'Hip'] += -0.5 * back; out[k + 'Knee'] = 0.12 + 0.9 * back; out[k + 'Ank'] = 0;
    }
    // on its side the knees and elbows bend along the ground: curled a little, the upper leg the more
    const onSide = smooth((Math.abs(side) / n - 0.7) / 0.3); // fully on the side only: tilted, a bent limb would stand up
    if (onSide > 0) {
        const up = side > 0 ? 'l' : 'r', down = side > 0 ? 'r' : 'l';
        out[up + 'Hip'] += -0.55 * onSide; out[up + 'Knee'] = 0.12 + 0.8 * onSide;
        out[down + 'Hip'] += -0.2 * onSide; out[down + 'Knee'] = 0.12 + 0.45 * onSide;
        out.lEl = -0.08 - 0.6 * onSide; out.rEl = -0.08 - 0.35 * onSide;
    }
    out.legAbd = legAbd;
    return out;
}

/**
 * Points round the posed figure, in its own frame (before its scale):
 * [x, y, z, radius] for the head, the torso, and every joint, hand and
 * foot. The renderer keeps a fallen body resting on the lowest of them.
 * Returns `out` (an array it fills).
 */
export function bodyPoints(pose, build, out = []) {
    const w = build.armX / RIG.armX, thick = 1 + 0.6 * (w - 1);
    out.length = 0;
    out.push([0, 61, 0, 7.5]);                    // head
    for (const [y, r] of [[31.7, 4.8], [38, 4.4], [46, 4.2], [49, 4.2]]) { // the torso, wider at the hips
        out.push([-1.6 * w, y, 0, r * w], [1.6 * w, y, 0, r * w]);
    }
    for (const s of ['l', 'r']) {
        const a = armJoints(pose, s, build.armX), l = legJoints(pose, s, build.legX);
        out.push([...a.shoulder, 2.1 * thick], [...a.elbow, 2.1 * thick], [...a.wrist, 2.6 * thick]);
        out.push([...l.knee, 2.5 * thick], [...l.ankle, 2.0 * thick], [...l.foot, 2.0 * thick], [...l.ball, 1.0 * thick]);
        // halfway down each shin and forearm
        out.push([(a.elbow[0] + a.wrist[0]) / 2, (a.elbow[1] + a.wrist[1]) / 2, (a.elbow[2] + a.wrist[2]) / 2, 1.9 * thick]);
        out.push([(l.knee[0] + l.ankle[0]) / 2, (l.knee[1] + l.ankle[1]) / 2, (l.knee[2] + l.ankle[2]) / 2, 2.2 * thick]);
        out.push([(l.hip[0] + l.knee[0]) / 2, (l.hip[1] + l.knee[1]) / 2, (l.hip[2] + l.knee[2]) / 2, 2.5 * thick]);
    }
    for (const p of out) p[1] -= pose.drop;
    return out;
}

/** Blends pose `a` toward `b` by `t` (0..1) into `out`. */
export function blendPose(out, a, b, t) {
    for (const k in a) out[k] = a[k] + (b[k] - a[k]) * t;
    return out;
}

// --- Where the joints land ---------------------------------------------

/** Rotation Rz(z)·Rx(x) applied to (0, y, z) in the limb's own plane. */
function turn(abd, swing, y, z) {
    // Rx(swing)
    const cx = Math.cos(swing), sx = Math.sin(swing);
    const y1 = y * cx - z * sx, z1 = y * sx + z * cx;
    // Rz(abd): x = -y1·sin, y = y1·cos
    const cz = Math.cos(abd), sz = Math.sin(abd);
    return [-y1 * sz, y1 * cz, z1];
}

/**
 * A leg's joints in the body's frame (rest build), before the drop:
 * hip, knee, ankle, and the lowest point of its sole and of its knee.
 * @param {'l'|'r'} side
 */
export function legJoints(pose, side, legX = RIG.legX) {
    const s = side === 'l' ? -1 : 1;
    const abd = s * pose.legAbd;
    const hip = [s * legX, RIG.hipY, 0];
    const h = pose[side + 'Hip'], k = pose[side + 'Knee'], a = pose[side + 'Ank'];
    const kv = turn(abd, h, -RIG.thigh, 0);
    const knee = [hip[0] + kv[0], hip[1] + kv[1], hip[2] + kv[2]];
    const av = turn(abd, h + k, -RIG.shin, 0);
    const ankle = [knee[0] + av[0], knee[1] + av[1], knee[2] + av[2]];
    // the foot's centre, and how far its ellipsoid reaches down once turned
    const f = RIG.foot, tilt = h + k + a;
    const fc = turn(abd, tilt, f.y, f.z);
    const centre = [ankle[0] + fc[0], ankle[1] + fc[1], ankle[2] + fc[2]];
    // lowest point of an ellipsoid turned by M = Rz·Rx: |row y of M · radii|
    const cx = Math.cos(tilt), sx = Math.sin(tilt), cz = Math.cos(abd), sz = Math.sin(abd);
    // row y of Rz·Rx = (sz, cz·cx, -cz·sx)... (Rx rows: [1,0,0],[0,cx,-sx],[0,sx,cx])
    const reach = Math.hypot(sz * f.rx, cz * cx * f.ry, cz * sx * f.rz);
    const bv = turn(abd, tilt, -(f.ry - f.y), f.z + 0.7 * f.rz);
    const ball = [ankle[0] + bv[0], ankle[1] + bv[1], ankle[2] + bv[2]];
    return { hip, knee, ankle, sole: centre[1] - reach, kneeLow: knee[1] - RIG.kneeR, foot: centre, ball };
}

/**
 * An arm's joints in the body's frame (rest build): shoulder, elbow, wrist,
 * and the muzzle of a gun held in its hand.
 */
export function armJoints(pose, side, armX = RIG.armX) {
    const s = side === 'l' ? -1 : 1;
    const abd = s * pose[side + 'ArmAbd'];
    const shoulder = [s * armX, RIG.shoulderY, 0];
    const sh = pose[side + 'Sh'], el = pose[side + 'El'];
    const ev = turn(abd, sh, -RIG.upperArm, 0);
    const elbow = [shoulder[0] + ev[0], shoulder[1] + ev[1], shoulder[2] + ev[2]];
    const wv = turn(abd, sh + el, -RIG.forearm, 0);
    const wrist = [elbow[0] + wv[0], elbow[1] + wv[1], elbow[2] + wv[2]];
    const mv = turn(abd, sh + el, -RIG.gunLength, 0);
    const muzzle = [wrist[0] + mv[0], wrist[1] + mv[1], wrist[2] + mv[2]];
    return { shoulder, elbow, wrist, muzzle };
}

/**
 * Sets `pose.drop`: how far the body comes down so its lowest point (a
 * sole, or a knee when kneeling) rests on the ground, never under it.
 */
export function footDrop(pose, legX = RIG.legX) {
    const l = legJoints(pose, 'l', legX), r = legJoints(pose, 'r', legX);
    pose.drop = Math.min(l.sole, r.sole, l.kneeLow, r.kneeLow);
    return pose;
}
