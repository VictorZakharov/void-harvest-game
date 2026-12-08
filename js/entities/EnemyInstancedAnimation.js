import {
    ENEMY_DEATH_FALL_FRAMES,
    ENEMY_DEATH_HOLD_FRAMES,
    ENEMY_DEATH_FADE_FRAMES
} from '../constants.js';
import { groundH } from '../world/terrain.js';
import {
    buildOf, newPose, sampleWalk, bodyPoints, idlePose, aimArm, kneelPose, deathPose, blendPose, advancePhase, armJoints,
} from './FigureRig.js';

/** Game ticks a second, and the ms one lasts (update()'s baseline). */
const TICK_MS = 1000 / 144;

/** How quickly a figure eases between standing and walking (a share a ms). */
const MOVE_EASE = 1 / 140;

const _walk = newPose(), _still = newPose(), _death = newPose();

function smooth(x) { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); }

/** Shooters and the ice ones hold a gun in the right hand. */
export function isShooter(type) { return type === 'shooter' || type === 'ice'; }

export class EnemyInstancedAnimation {
    /**
     * The enemy's figure this frame: its pose (FigureRig.js) kept on the
     * enemy, its build, where it stands, and how a dying one falls.
     * @param {Enemy} enemy
     * @param {number} dt ms of game time this frame (0 when paused)
     * @returns {{pose, build, scale:number, groundY:number, isShooter:boolean, isDying?:boolean, fallAngle?:number, fade?:number}}
     */
    static calculateState(enemy, dt) {
        const build = buildOf(enemy.type);
        const s = build.scale;
        const shooter = isShooter(enemy.type);
        const cx = enemy.x + enemy.width / 2, cz = enemy.y + enemy.height / 2;
        const state = {
            pose: enemy._pose || (enemy._pose = newPose()),
            build, scale: s, isShooter: shooter,
            groundY: groundH(cx, cz), // on the plains' swells (0 elsewhere)
        };
        if (enemy.isDying) return this._dying(enemy, state);

        // a frozen enemy keeps the pose it froze in
        if (enemy.frozen) return state;

        const speed = Math.hypot(enemy.vx, enemy.vy); // game units a tick
        const moving = speed > 0.1;
        if (enemy._phase === undefined) enemy._phase = (enemy.x + enemy.y) * 0.1;
        if (enemy._move === undefined) enemy._move = moving ? 1 : 0;
        enemy._move += (moving ? 1 : -1) * dt * MOVE_EASE;
        enemy._move = Math.max(0, Math.min(1, enemy._move));
        if (moving) enemy._phase = advancePhase(enemy._phase, speed * dt / TICK_MS, dt / 1000, s, build.gait);
        enemy._breath = (enemy._breath || 0) + dt * 0.002;

        const m = smooth(enemy._move);
        if (enemy.isKneeling && !moving) kneelPose(_still);
        else idlePose(_still, enemy._breath);
        if (m > 0) {
            sampleWalk(_walk, enemy._phase, build.gait);
            blendPose(state.pose, _still, _walk, m);
        } else {
            Object.assign(state.pose, _still);
        }
        if (shooter) aimArm(state.pose, 'r', m * Math.sin(enemy._phase * 2) * 0.05);
        return state;
    }

    /**
     * Dying: the body topples as one about the ground (the renderer's
     * topple), while the knees buckle and the arms fly up and then go slack
     * (FigureRig.deathPose), easing in from the pose it died in. Then it
     * lies still and fades.
     */
    static _dying(enemy, state) {
        const t = enemy.deathTime;
        // Topple: ease-in (gravity), stopping just shy of flat so the
        // corpse rests on the ground instead of clipping into it.
        const fallProg = Math.min(1, t / ENEMY_DEATH_FALL_FRAMES);
        let fallAngle = fallProg * fallProg * (Math.PI / 2 - 0.08);
        const reboundLen = 14;
        if (t > ENEMY_DEATH_FALL_FRAMES && t < ENEMY_DEATH_FALL_FRAMES + reboundLen) {
            fallAngle -= Math.sin(((t - ENEMY_DEATH_FALL_FRAMES) / reboundLen) * Math.PI) * 0.07;
        }
        const fadeStart = ENEMY_DEATH_FALL_FRAMES + ENEMY_DEATH_HOLD_FRAMES;
        const fade = t > fadeStart ? Math.max(0, 1 - (t - fadeStart) / ENEMY_DEATH_FADE_FRAMES) : 1;

        if (enemy._deathSplay === undefined) enemy._deathSplay = (Math.random() - 0.5) * 0.6;
        if (!enemy._deathFrom) {
            enemy._deathFrom = Object.assign(newPose(), state.pose);
            // which way it falls, in its own frame (right, forward)
            const a = -enemy.angle + Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
            const fx = enemy.fallDirX, fz = enemy.fallDirZ;
            enemy._deathSide = fx * c - fz * s;
            enemy._deathFront = fx * s + fz * c;
        }
        deathPose(_death, fallProg, enemy._deathSplay, enemy._deathSide, enemy._deathFront);
        blendPose(state.pose, enemy._deathFrom, _death, smooth(fallProg / 0.25));
        state.isDying = true;
        state.fallAngle = fallAngle;
        state.fade = fade;
        return state;
    }

    /**
     * Lifts or lowers a fallen figure's matrix so it rests on its lowest
     * point: nothing of it under the ground, nothing held off it.
     * @param {THREE.Matrix4} matrix the figure's whole matrix, topple and all
     */
    static restOnGround(matrix, state, points) {
        const e = matrix.elements, s = state.scale;
        let low = Infinity;
        for (const p of bodyPoints(state.pose, state.build, points)) {
            const y = e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13] - p[3] * s;
            if (y < low) low = y;
        }
        e[13] += state.groundY - low;
    }

    /**
     * The figure's place: standing on the ground, lowered by its pose's
     * drop, turned to face its angle, at its scale.
     * @param {THREE.Object3D} dummy
     */
    static applyBodyTransform(dummy, enemy, state) {
        const s = state.scale;
        dummy.position.set(enemy.x + enemy.width / 2, state.groundY - state.pose.drop * s, enemy.y + enemy.height / 2);
        dummy.rotation.set(0, -enemy.angle + Math.PI / 2, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
    }

    /**
     * Where the gun's muzzle is in the world: the end of the gun in the
     * right hand of the figure as drawn (its arm held straight out ahead).
     * Its height leaves out the ground's swells, as the shots fly level.
     * @param {Enemy} enemy
     * @returns {{x:number,y:number,z:number}}
     */
    static getMuzzlePosition(enemy) {
        const build = buildOf(enemy.type), s = build.scale;
        let pose = enemy._pose;
        if (!pose) {
            pose = enemy.isKneeling ? kneelPose(newPose()) : idlePose(newPose());
            aimArm(pose, 'r');
        }
        const m = armJoints(pose, 'r', build.armX).muzzle;
        const angle = -enemy.angle + Math.PI / 2;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const bx = enemy.x + enemy.width / 2, bz = enemy.y + enemy.height / 2;
        return {
            x: bx + (m[0] * cos + m[2] * sin) * s,
            y: (m[1] - pose.drop) * s,
            z: bz + (-m[0] * sin + m[2] * cos) * s,
        };
    }
}
