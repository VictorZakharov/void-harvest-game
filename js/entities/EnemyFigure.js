import * as THREE from 'three';
import { RIG } from './FigureRig.js';
import { BONE, bonePivot, mergedFigure } from './FigureParts.js';

// The enemies' jointed figures, every one in a single instanced draw: one
// geometry holds all the parts, each vertex tagged with its bone
// (FigureParts.js), and the vertex shader turns each bone about its joint
// from the instance's pose (FigureRig.js), so a figure costs the CPU five
// vec4s a frame however many joints it has.
//
// Per instance:
//   aArm   left shoulder swing, left elbow, right shoulder swing, right elbow
//   aLeg   left hip swing, left knee, right hip swing, right knee
//   aTurn  left arm out, right arm out, left ankle, right ankle
//   aBuild shoulder half-width, hip half-width, legs out, opacity
//   aGun   the gun's colour, and 1 to show it

export const FIGURE_ATTRS = { aArm: 4, aLeg: 4, aTurn: 4, aBuild: 4, aGun: 4 };

const f = (n) => Number(n).toFixed(4);
const v3 = (p) => `vec3(${f(p[0])}, ${f(p[1])}, ${f(p[2])})`;

/**
 * GLSL: figSkin(p, q, N) poses a rest-pose vertex p: q where it goes, N
 * the turn for its normal. A limb is one tube (FigureParts.js) whose every
 * vertex carries `aSkin`, its share of each joint's turn (root, middle,
 * end): across a bend the shares go 0 to 1, so the tube curves round the
 * joint instead of breaking at it. The joints are hinges, so a share of a
 * turn is the same hinge turned that much less: no pinch, no lost volume.
 */
function skinGlsl() {
    const P = (b) => v3(bonePivot(b));
    return /* glsl */`
mat3 figRx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 figRy(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 figRz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void figSkin(vec3 p, out vec3 q, out mat3 N) {
    float bone = aPart.x;
    q = p;
    N = mat3(1.0);
    // a broad build's limbs are thicker too (the tank's): pushed out from the limb's own axis
    float thick = 1.0 + 0.6 * (aBuild.x / ${f(RIG.armX)} - 1.0);
    mat3 thickN = mat3(1.0 / thick, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0 / thick);
    if (bone > 0.5 && bone < 1.5) {
        // the torso, as wide as the shoulders are apart, and deeper in
        // step (so a broad build's thicker limbs stay inside it)
        float w = aBuild.x / ${f(RIG.armX)};
        float wz = 1.0 + 0.4 * (w - 1.0);
        q.x *= w; q.z *= wz;
        N = mat3(1.0 / w, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0 / wz);
        // round each shoulder it follows its arm a share of the way (aSkin.x)
        if (aSkin.x > 0.0) {
            bool left = p.x < 0.0;
            float side = left ? -1.0 : 1.0;
            vec3 S = vec3(side * aBuild.x, ${f(RIG.shoulderY)}, 0.0);
            float a = aSkin.x;
            mat3 Ra = figRz(a * side * (left ? aTurn.x : aTurn.y)) * figRx(a * (left ? aArm.x : aArm.z));
            q = S + Ra * (q - S);
            N = Ra * N;
        }
        // and round each hip its thigh (aSkin.y)
        if (aSkin.y > 0.0) {
            bool left = p.x < 0.0;
            float side = left ? -1.0 : 1.0;
            vec3 H = vec3(side * aBuild.y, ${f(RIG.hipY)}, 0.0);
            float a = aSkin.y;
            mat3 Rh = figRy(a * figMore.x) * figRz(a * side * aBuild.z) * figRx(a * (left ? aLeg.x : aLeg.z));
            q = H + Rh * (q - H);
            N = Rh * N;
        }
    } else if (bone > 1.5 && bone < 6.5) {
        bool left = bone < 3.5;
        float side = left ? -1.0 : 1.0;
        bool gun = bone > 5.5 || (bone > 2.5 && bone < 3.5);
        vec3 restS = left ? ${P(BONE.L_UPPER)} : ${P(BONE.R_UPPER)};
        vec3 restE = left ? ${P(BONE.L_FORE)} : ${P(BONE.R_FORE)};
        vec3 S = vec3(side * aBuild.x, restS.yz);
        if (!gun) { p.x = restS.x + (p.x - restS.x) * thick; p.z *= thick; }
        mat3 Re = figRx(aSkin.y * (left ? aArm.y : aArm.w));
        float a = aSkin.x;
        mat3 Ra = figRz(a * side * (left ? aTurn.x : aTurn.y)) * figRx(a * (left ? aArm.x : aArm.z));
        q = S + Ra * (restE - restS + Re * (p - restE));
        N = Ra * Re * (gun ? mat3(1.0) : thickN);
        if (bone > 5.5 && aGun.w < 0.5) { q = vec3(0.0); N = mat3(0.0); }
    } else if (bone > 6.5) {
        bool left = bone < 9.5;
        float side = left ? -1.0 : 1.0;
        vec3 restH = left ? ${P(BONE.L_THIGH)} : ${P(BONE.R_THIGH)};
        vec3 restK = left ? ${P(BONE.L_SHIN)} : ${P(BONE.R_SHIN)};
        vec3 restA = left ? ${P(BONE.L_FOOT)} : ${P(BONE.R_FOOT)};
        vec3 H = vec3(side * aBuild.y, restH.yz);
        p.x = restH.x + (p.x - restH.x) * thick; p.z *= thick;
        mat3 Rf = figRx(aSkin.z * (left ? aTurn.z : aTurn.w));
        mat3 Rk = figRx(aSkin.y * (left ? aLeg.y : aLeg.w));
        float a = aSkin.x;
        // the legs turn first (the player's, toward the way it moves), then out, then swing
        mat3 Rh = figRy(a * figMore.x) * figRz(a * side * aBuild.z) * figRx(a * (left ? aLeg.x : aLeg.z));
        q = H + Rh * (restK - restH + Rk * (restA - restK + Rf * (p - restA)));
        N = Rh * Rk * Rf * thickN;
    }
}
`;
}

// The pose: per instance for the enemies, uniforms for the player's figure.
const POSE_NAMES = ['aArm', 'aLeg', 'aTurn', 'aBuild', 'aGun'];
const INSTANCED_HEAD = /* glsl */`
attribute vec4 aPart;
attribute vec3 aSkin;
${POSE_NAMES.map(n => `attribute vec4 ${n};`).join('\n')}
const vec4 figMore = vec4(0.0);
varying float vInstanceOpacity;
`;
const UNIFORM_HEAD = /* glsl */`
attribute vec4 aPart;
attribute vec3 aSkin;
${POSE_NAMES.map(n => `uniform vec4 ${n};`).join('\n')}
uniform vec4 figMore;
`;

/**
 * The figure's pose as uniforms, for a figure drawn as plain meshes (the
 * player's): one set shared by all its materials. `figMore.x` turns the
 * legs about y.
 */
export function figureUniforms() {
    const u = {};
    for (const n of [...POSE_NAMES, 'figMore']) u[n] = { value: new THREE.Vector4() };
    u.aBuild.value.set(RIG.armX, RIG.legX, 0, 1);
    u.aGun.value.set(0, 0, 0, 1);
    return u;
}

/** Writes a pose into figureUniforms(): `legTurn` turns the legs about y. */
export function setFigureUniforms(u, pose, build, legTurn = 0) {
    u.aArm.value.set(pose.lSh, pose.lEl, pose.rSh, pose.rEl);
    u.aLeg.value.set(pose.lHip, pose.lKnee, pose.rHip, pose.rKnee);
    u.aTurn.value.set(pose.lArmAbd, pose.rArmAbd, pose.lAnk, pose.rAnk);
    u.aBuild.value.set(build.armX, build.legX, pose.legAbd, 1);
    u.figMore.value.x = legTurn;
}

/**
 * Makes `mat` draw a posed figure: with `uniforms` (figureUniforms()) a
 * single figure posed by them, else instanced figures posed per instance,
 * tinted per vertex (black eyes, the instance's gun colour) and faded per
 * instance. Works on the standard lit material and on the depth and
 * distance materials of shadows (`depth`).
 */
export function skinFigureMaterial(mat, { uniforms = null, depth = false } = {}) {
    const instanced = !uniforms;
    mat.onBeforeCompile = (shader) => {
        if (uniforms) Object.assign(shader.uniforms, uniforms);
        let vs = (instanced ? INSTANCED_HEAD : UNIFORM_HEAD) + skinGlsl() + shader.vertexShader;
        if (!depth) {
            vs = vs.replace('#include <beginnormal_vertex>', `vec3 figQ; mat3 figN;
                figSkin(position, figQ, figN);
                vec3 objectNormal = figN * normal;
                #ifdef USE_TANGENT
                    vec3 objectTangent = vec3( tangent.xyz );
                #endif`)
                .replace('#include <begin_vertex>', `vec3 transformed = figQ;
                #ifdef USE_ALPHAHASH
                    vPosition = vec3( position );
                #endif`);
        } else {
            vs = vs.replace('#include <begin_vertex>', `vec3 figQ; mat3 figN;
                figSkin(position, figQ, figN);
                vec3 transformed = figQ;`);
        }
        if (instanced && !depth) {
            vs = vs.replace('#include <color_vertex>', `#include <color_vertex>
                vColor.xyz *= aPart.yzw;
                if (abs(aPart.x - ${f(BONE.GUN)}) < 0.5) vColor.xyz = aGun.xyz;
                vInstanceOpacity = aBuild.w;`);
            shader.fragmentShader = 'varying float vInstanceOpacity;\n' + shader.fragmentShader
                .replace('#include <color_fragment>', `#include <color_fragment>
                diffuseColor.a *= vInstanceOpacity;`);
        }
        shader.vertexShader = vs;
    };
    mat.customProgramCacheKey = () => `jointed-figure-2-${instanced ? 'i' : 'u'}${depth ? '-d' : ''}`;
    return mat;
}

/**
 * The figures' material: the game's standard lit material, its vertices
 * turned by the pose, its colour the instance's (eyes black, the gun its
 * own), faded per instance (the fog of war and dying).
 */
export function createFigureMaterial() {
    return skinFigureMaterial(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.3,
        metalness: 0,
        transparent: true,
        depthWrite: true,
    }));
}

/**
 * An instanced mesh of `count` figures, its pose attributes made, nothing
 * shown yet (count 0).
 */
export function createFigureMesh(count, detail = 1) {
    const geo = mergedFigure(detail);
    for (const [name, size] of Object.entries(FIGURE_ATTRS)) {
        const attr = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
        attr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(name, attr);
    }
    const mesh = new THREE.InstancedMesh(geo, createFigureMaterial(), count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Per-instance colour from the start: three makes instanceColor on the
    // first setColorAt, and that changes the shader program, so the first
    // enemy to appear would compile a new one mid-run (ShaderWarmup.js)
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
}

/**
 * Writes figure `i`'s pose, build and gun. `build` is a FigureRig build;
 * `gun` a THREE.Color or null for none.
 */
export function writeFigure(mesh, i, pose, build, opacity, gun) {
    const a = mesh.geometry.attributes;
    a.aArm.setXYZW(i, pose.lSh, pose.lEl, pose.rSh, pose.rEl);
    a.aLeg.setXYZW(i, pose.lHip, pose.lKnee, pose.rHip, pose.rKnee);
    a.aTurn.setXYZW(i, pose.lArmAbd, pose.rArmAbd, pose.lAnk, pose.rAnk);
    a.aBuild.setXYZW(i, build.armX, build.legX, pose.legAbd, opacity);
    if (gun) a.aGun.setXYZW(i, gun.r, gun.g, gun.b, 1);
    else a.aGun.setW(i, 0);
}

/** Sends the first `used` figures' attributes to the GPU this frame. */
export function uploadFigures(mesh, used) {
    mesh.count = used;
    if (used <= 0) return;
    const up = (attr) => {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, used * attr.itemSize);
        attr.needsUpdate = true;
    };
    up(mesh.instanceMatrix);
    if (mesh.instanceColor) up(mesh.instanceColor);
    for (const name of Object.keys(FIGURE_ATTRS)) up(mesh.geometry.attributes[name]);
}
