// The figures' poses (js/entities/FigureRig.js) against what a body can do:
// a foot always on the ground and none under it, knees and elbows bending
// only their own way and within a real joint's range, a held gun's muzzle
// where the bullets start. Each rule has a canary it must catch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    RIG, BUILDS, newPose, walkPose, idlePose, aimArm, kneelPose, deathPose,
    legJoints, armJoints, footDrop, stepLength, advancePhase, bodyPoints, sampleWalk,
} from '../../js/entities/FigureRig.js';

const EPS = 1e-9;

function correlation(a, b) {
    const ma = a.reduce((x, y) => x + y) / a.length, mb = b.reduce((x, y) => x + y) / b.length;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
    return sab / Math.sqrt(saa * sbb);
}
const STEPS = 240; // samples a stride

/** What's wrong with a pose; [] when nothing. */
function problems(pose, legX = RIG.legX) {
    const out = [];
    const l = legJoints(pose, 'l', legX), r = legJoints(pose, 'r', legX);
    const low = Math.min(l.sole, r.sole, l.kneeLow, r.kneeLow) - pose.drop;
    if (low < -EPS) out.push(`${(-low).toFixed(2)} under the ground`);
    if (low > 1e-6) out.push(`floating ${low.toFixed(2)} over the ground`);
    for (const s of ['l', 'r']) {
        const knee = pose[s + 'Knee'], el = pose[s + 'El'], ank = pose[s + 'Ank'];
        if (knee < -EPS) out.push(`${s} knee bent the wrong way (${knee.toFixed(2)})`);
        if (knee > 2.45) out.push(`${s} knee past its range (${knee.toFixed(2)})`); // ~140°
        if (el > EPS) out.push(`${s} elbow bent the wrong way (${el.toFixed(2)})`);
        if (el < -2.5) out.push(`${s} elbow past its range (${el.toFixed(2)})`); // ~145°
        if (ank < -0.7 || ank > 0.87) out.push(`${s} ankle past its range (${ank.toFixed(2)})`); // 40° up, 50° down
    }
    return out;
}

test('walking: one foot on the ground at every moment, none under it, joints within range', () => {
    for (const [kind, b] of Object.entries(BUILDS)) {
        for (let i = 0; i < STEPS; i++) {
            const t = (i / STEPS) * Math.PI * 2;
            const pose = walkPose(newPose(), t, b.gait);
            assert.deepEqual(problems(pose), [], `${kind} at ${i}/${STEPS} of a stride`);
        }
    }
});

test('the walk read from its table matches the walk worked out', () => {
    for (const b of Object.values(BUILDS)) {
        for (let i = 0; i < 997; i++) {
            const t = i * 0.0631 - 3;
            const exact = walkPose(newPose(), t, b.gait), fast = sampleWalk(newPose(), t, b.gait);
            for (const k of Object.keys(exact)) {
                assert.ok(Math.abs(exact[k] - fast[k]) < (k === 'drop' ? 0.15 : 0.035), `${k} at ${t.toFixed(2)}: ${exact[k].toFixed(3)} vs ${fast[k].toFixed(3)}`);
            }
        }
    }
});

test('walking: the feet take turns, and the body bobs a little but not a lot', () => {
    const b = BUILDS.basic;
    let leftDown = 0, rightDown = 0, lowest = Infinity, highest = -Infinity;
    for (let i = 0; i < STEPS; i++) {
        const pose = walkPose(newPose(), (i / STEPS) * Math.PI * 2, b.gait);
        const l = legJoints(pose, 'l').sole - pose.drop, r = legJoints(pose, 'r').sole - pose.drop;
        if (l < 0.3) leftDown++;
        if (r < 0.3) rightDown++;
        lowest = Math.min(lowest, pose.drop); highest = Math.max(highest, pose.drop);
    }
    // each foot is on the ground for a good part of the stride, and not all of it
    for (const [name, n] of [['left', leftDown], ['right', rightDown]]) {
        assert.ok(n > STEPS * 0.3 && n < STEPS * 0.8, `${name} foot down ${n}/${STEPS}`);
    }
    const bob = highest - lowest;
    assert.ok(bob > 0.3 && bob < 4, `bob ${bob.toFixed(2)}`);
});

test('walking: knees fold most in the swing and land nearly straight', () => {
    const g = BUILDS.basic.gait;
    let peak = 0;
    for (let i = 0; i < STEPS; i++) peak = Math.max(peak, walkPose(newPose(), (i / STEPS) * Math.PI * 2, g).lKnee);
    assert.ok(peak > 0.8, `swing knee peak ${peak.toFixed(2)}`);
    // touchdown: the left foot lands at phase 0
    const touch = walkPose(newPose(), 0, g);
    assert.ok(touch.lKnee < 0.5, `knee at touchdown ${touch.lKnee.toFixed(2)}`);
});

test('walking under the cadence cap: the planted foot stays put on the ground', () => {
    for (const [kind, b] of Object.entries(BUILDS)) {
        const g = b.gait, s = b.scale;
        // a pace a little under the cap: dist a second = steps/s · step · scale
        const speed = 0.8 * g.cadence * stepLength(g) * s, dt = 1 / 144;
        let phase = 0, z = 0, worst = 0, prev = null;
        for (let i = 0; i < 144 * 3; i++) {
            const dist = speed * dt;
            phase = advancePhase(phase, dist, dt, s, g); z += dist;
            const pose = walkPose(newPose(), phase, g);
            const l = legJoints(pose, 'l'), r = legJoints(pose, 'r');
            const planted = l.sole <= r.sole ? 'l' : 'r', foot = (planted === 'l' ? l : r).ball;
            const world = z + foot[2] * s;
            const down = foot[1] - pose.drop < 0.05; // its ball on the ground (not lifting off)
            if (down && prev && prev.side === planted && prev.down) worst = Math.max(worst, Math.abs(world - prev.world));
            prev = { side: planted, world, down };
        }
        // per tick, against a body moving speed/144 a tick
        assert.ok(worst < 0.1 * speed * dt + 1e-6, `${kind} planted foot slides ${(worst / (speed * dt)).toFixed(2)} of the body's move a tick`);
    }
});

test('each arm swings against its own leg (the hand forward as the same side knee goes back)', () => {
    for (const side of ['l', 'r']) {
        const hands = [], knees = [];
        for (let i = 0; i < STEPS; i++) {
            const pose = walkPose(newPose(), (i / STEPS) * Math.PI * 2, BUILDS.basic.gait);
            hands.push(armJoints(pose, side).wrist[2]); knees.push(legJoints(pose, side).knee[2]);
        }
        const corr = correlation(hands, knees);
        assert.ok(corr < -0.8, `${side} hand against knee ${corr.toFixed(2)}`);
    }
});

test('idle, kneeling and dying poses rest on the ground', () => {
    assert.deepEqual(problems(idlePose(newPose(), 1)), []);
    const k = kneelPose(newPose());
    assert.deepEqual(problems(k), []);
    // kneeling is on the right knee, with the left foot planted
    const l = legJoints(k, 'l'), r = legJoints(k, 'r');
    assert.ok(Math.abs(r.kneeLow - k.drop) < 1e-6, 'the right knee is on the ground');
    assert.ok(l.sole - k.drop < 1.0, `left foot ${(l.sole - k.drop).toFixed(2)} off the ground`);
    assert.ok(k.drop > 8, `kneels ${k.drop.toFixed(1)} lower`);
    for (let i = 0; i <= 20; i++) {
        for (const splay of [-0.3, 0, 0.3]) {
            for (const [side, front] of FALLS) {
                const p = deathPose(newPose(), i / 20, splay, side, front);
                assert.deepEqual(problems(p).filter(x => !x.includes('ground')), [], `death ${i}/20 splay ${splay} fall ${side},${front}`);
            }
        }
    }
});

// fall directions in the body's frame: right, forward
const FALLS = [[0, -1], [0, 1], [1, 0], [-1, 0], [0.6, -0.8], [-0.7, 0.7]];

/** A corpse as the renderer lays it: toppled about the ground across its fall, resting on its lowest point. Its height lying. */
function lyingHeight(pose, build, side, front, angle = Math.PI / 2 - 0.08) {
    // Rodrigues about the axis (front, 0, -side) (EnemyInstancedRenderer's topple)
    const k = [front, 0, -side], c = Math.cos(angle), sn = Math.sin(angle);
    let low = Infinity, high = -Infinity;
    for (const [x, y, z, r] of bodyPoints(pose, build)) {
        const dot = k[0] * x + k[2] * z;
        const cross = [k[1] * z - k[2] * y, k[2] * x - k[0] * z, k[0] * y - k[1] * x];
        const ry = y * c + cross[1] * sn + k[1] * dot * (1 - c);
        low = Math.min(low, ry - r); high = Math.max(high, ry + r);
    }
    return high - low;
}

test('a corpse lies flat whichever way it fell: nothing held up in the air', () => {
    for (const [kind, b] of Object.entries(BUILDS)) {
        for (const [side, front] of FALLS) {
            for (const splay of [-0.3, 0.3]) {
                const h = lyingHeight(deathPose(newPose(), 1, splay, side, front), b, side, front);
                // a body lying is about as deep as its torso is wide (10-17), its limbs flat beside it
                assert.ok(h < 19 * b.armX / RIG.armX, `${kind} fallen ${side},${front} splay ${splay}: ${h.toFixed(1)} high`);
            }
        }
    }
    // canary: on its side with the arms spread out (as if it fell on its back) an arm sticks up
    const wrong = deathPose(newPose(), 1, 0, 0, -1);
    assert.ok(lyingHeight(wrong, BUILDS.basic, 1, 0) > 19, 'an arm up in the air missed');
});

test('a gun held straight out has its muzzle 33 ahead of the shoulder, at its height', () => {
    const pose = aimArm(walkPose(newPose(), 1.3, BUILDS.basic.gait), 'r');
    const { shoulder, muzzle } = armJoints(pose, 'r');
    assert.ok(Math.abs(muzzle[0] - shoulder[0]) < 1e-9);
    assert.ok(Math.abs(muzzle[1] - shoulder[1]) < 1e-9);
    assert.ok(Math.abs(muzzle[2] - shoulder[2] - (RIG.upperArm + RIG.forearm + RIG.gunLength)) < 1e-9);
});

test('canaries: a body left standing on bent legs, a knee bent forward, an elbow bent back are caught', () => {
    const sunk = walkPose(newPose(), 0.4, BUILDS.basic.gait);
    sunk.drop = 0; // as if the body weren't lowered for the bent legs
    assert.ok(problems(sunk).some(p => p.includes('floating')), 'floating feet missed');
    const under = walkPose(newPose(), 0.4, BUILDS.basic.gait);
    under.drop += 1;
    assert.ok(problems(under).some(p => p.includes('under the ground')), 'sunk feet missed');
    // arms swinging with their own legs (Last Stand had it so for a year)
    const hands = [], knees = [];
    for (let i = 0; i < STEPS; i++) {
        const t = (i / STEPS) * Math.PI * 2;
        const pose = walkPose(newPose(), t, BUILDS.basic.gait), wrong = walkPose(newPose(), t + Math.PI, BUILDS.basic.gait);
        hands.push(armJoints(wrong, 'l').wrist[2]); knees.push(legJoints(pose, 'l').knee[2]);
    }
    assert.ok(correlation(hands, knees) > 0.8, 'arms in step with their own legs missed');
    const knee = footDrop(Object.assign(newPose(), { lKnee: -0.3 }));
    assert.ok(problems(knee).some(p => p.includes('knee bent the wrong way')));
    const el = footDrop(Object.assign(newPose(), { rEl: 0.4 }));
    assert.ok(problems(el).some(p => p.includes('elbow bent the wrong way')));
});
