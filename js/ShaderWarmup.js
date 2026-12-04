// ==================== SHADER WARM-UP AT RUN START ====================
// WebGL compiles a shader program the first time something is drawn with
// it, and the frame waits for it: 50-250 ms each time the first enemy, the
// first shot or the first pickup appears (two games on one PC share the GPU
// process and stall together). So when a run starts, every program the run
// will draw with is compiled up front, off the main thread where the
// browser supports it (KHR_parallel_shader_compile), while the scene isn't
// drawn: the run shows once its shaders are ready.
//
// What's compiled: every material in the scene (enemy instanced meshes and
// the level-up effect are there from the start, hidden) plus samples of
// what is only made later (pickups, sparks, explosion rings, bullets), for
// the run's own lights and for the render target the scene is drawn into.
//
// The samples are made once and never disposed: three frees a program when
// the last material using it is disposed, so without them the program of
// sparks or pickups would go with the last one and be compiled again, mid-
// run, at the next.
import * as THREE from 'three';
import { Item } from './entities/Item.js';
import { Particle } from './particles.js';
import { ExplosionRing } from './entities/ExplosionRing.js';
import { Bullet } from './entities/Bullet.js';
import { SEAT_COLORS } from './net/util.js';

/** Longest the run waits for shaders; past it, frames draw and compile as before. */
export const WARMUP_MAX_MS = 4000;

let samples = null;

/** One of each thing made only during a run, kept for the page's life. */
function makeSamples() {
    const group = new THREE.Group();
    group.name = 'shader-warmup-samples';
    for (const type of ['xp', 'health', 'weapon']) {
        const item = new Item(0, 0, type);
        item.applyDiscoveredVisuals(); // the lit look: arcs and tips on
        group.add(item.mesh);
    }
    group.add(new Particle(0, 0, '#ffffff', 0, 0).mesh);
    group.add(new ExplosionRing(0, 0, '#ffffff', 10).mesh);
    // Player shots (one per seat colour, local 2P's default too) and enemy shots
    for (const color of [null, ...SEAT_COLORS]) group.add(new Bullet(0, 0, 0, 1, 0, true, 0, 100, null, false, {}, color).mesh);
    group.add(new Bullet(0, 0, 0, 1, 0, false, 0, 100, 'shooter').mesh);
    group.add(new Bullet(0, 0, 0, 1, 0, false, 0, 100, 'ice').mesh);
    // What the shadow pass draws every caster with (three's own MeshDepthMaterial)
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshDepthMaterial()));
    group.position.set(-100000, -1000, -100000);
    return group;
}

/**
 * Compiles the post-processing chain's programs (bloom, vignette, output),
 * once per page, in the background while the menu shows: they don't depend
 * on the run, and would otherwise be compiled on the run's first frame.
 */
export function warmPostProcessing(rendering) {
    const renderer = rendering && rendering.renderer;
    const composer = rendering && rendering.composer;
    if (!renderer || !renderer.compileAsync || !composer) return Promise.resolve();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const plane = new THREE.PlaneGeometry(2, 2);
    const jobs = [];
    composer.passes.forEach((pass, i) => {
        const mats = new Set();
        const add = (m) => { if (m && m.isMaterial) mats.add(m); };
        Object.values(pass).forEach(v => (Array.isArray(v) ? v.forEach(add) : add(v)));
        if (pass.fsQuad) add(pass.fsQuad.material);
        if (mats.size === 0) return;
        const scene = new THREE.Scene();
        mats.forEach(m => scene.add(new THREE.Mesh(plane, m)));
        // The last pass draws to the screen, the others into the composer's buffers
        const last = i === composer.passes.length - 1;
        const before = renderer.getRenderTarget();
        renderer.setRenderTarget(last ? null : composer.readBuffer);
        try {
            jobs.push(renderer.compileAsync(scene, camera));
        } catch (e) {
            console.warn('[warmup] post-processing compiles on first use instead', e);
        } finally {
            renderer.setRenderTarget(before);
        }
    });
    return Promise.all(jobs);
}

/**
 * Compiles the run's shaders; resolves when they're ready (or after WARMUP_MAX_MS).
 * Sets game.warmingShaders while it runs: render3D draws nothing meanwhile.
 * @returns {Promise<{programs: number, ms: number}>}
 */
export async function warmUpShaders(game) {
    const rendering = game.rendering;
    const renderer = rendering && rendering.renderer;
    if (!renderer || !renderer.compileAsync || !rendering.scene || !rendering.camera3D) return { programs: 0, ms: 0 };
    const t0 = performance.now();
    const token = {};
    game.warmingShaders = token;
    try {
        if (!samples) samples = makeSamples();
        rendering.scene.add(samples);
        // Programs differ by render target (tone mapping, colour space): compile
        // for the one the scene is drawn into, the composer's read buffer
        const composer = rendering.composer;
        const before = renderer.getRenderTarget();
        let ready;
        renderer.setRenderTarget(composer ? composer.readBuffer : null);
        try {
            ready = renderer.compileAsync(rendering.scene, rendering.camera3D);
        } finally {
            renderer.setRenderTarget(before);
        }
        let timer;
        await Promise.race([ready, new Promise(r => { timer = setTimeout(r, WARMUP_MAX_MS); })]);
        clearTimeout(timer);
    } catch (e) {
        console.warn('[warmup] shaders compile on first use instead', e);
    } finally {
        if (samples) rendering.scene.remove(samples);
        if (game.warmingShaders === token) game.warmingShaders = null;
    }
    return { programs: renderer.info.programs ? renderer.info.programs.length : 0, ms: Math.round(performance.now() - t0) };
}
