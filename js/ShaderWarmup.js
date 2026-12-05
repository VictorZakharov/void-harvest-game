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

/** How much slower than the real pop the warm-up plays it. */
export const BADGE_POP_SLOWDOWN = 4;

/** Ends the badge pop warm-up early (a run started); null when none is running. */
let stopBadgeWarm = null;

/**
 * Plays the HUD level badge's pop (styles/_hud.scss level-badge-pop) once,
 * slowed down and nearly transparent, while the menu shows. The browser's
 * GPU process compiles a program for each blur size the pop's growing glow
 * passes through, the first time it draws them: that held up 3-5 frames
 * (up to 90 ms) of the first level-up. The browser keeps them, so the real
 * pop then runs smoothly.
 *
 * What was measured (tests/lab/startup-hitches.mjs and a trace of Skia's
 * pipeline names): the copy must be a live animation like the real one
 * (stepping a paused one draws it another way and compiles other
 * programs), slowed so long frames at page load can't skip blur sizes,
 * swap its text as the real pop does, and sit where the real badge does.
 * A run starting stops it (warmUpShaders): playing on into the run cost
 * 20-40 ms frames there; what it hadn't reached compiles at the level-up,
 * as it did without the warm-up.
 * @returns {Promise<void>} resolves when the pop has played and the copy is gone
 */
export function warmBadgePop(doc = globalThis.document) {
    const win = doc && doc.defaultView;
    if (!doc || !doc.body || !win || !win.requestAnimationFrame) return Promise.resolve();
    // Placed like the real P1 badge, in the HUD layer, but not with the
    // .hud-panel class: the menu hides those
    const panel = doc.createElement('div');
    panel.setAttribute('aria-hidden', 'true');
    // Drawn for real (an element at opacity 0 or off screen isn't), but too faint to see
    Object.assign(panel.style, {
        position: 'absolute', left: '15px', bottom: '15px', width: '250px', display: 'flex',
        flexDirection: 'column', opacity: '0.01', pointerEvents: 'none'
    });
    panel.innerHTML = '<div class="stat-bar xp"><span>XP</span><div class="bar-container"><div class="bar xp-bar"></div></div><span>Lv 1</span></div>';
    (doc.getElementById('ui-overlay') || doc.body).appendChild(panel);
    const badge = panel.querySelector('.stat-bar.xp > span:last-of-type');
    return new Promise((resolve) => {
        let timer = null;
        const done = () => { clearTimeout(timer); stopBadgeWarm = null; panel.remove(); resolve(); };
        stopBadgeWarm = done;
        // A frame later, so the badge is drawn once before it pops
        win.requestAnimationFrame(() => {
            if (!panel.isConnected) return; // a run started first
            badge.style.animationDuration = `${0.7 * BADGE_POP_SLOWDOWN}s`;
            badge.textContent = 'Lv 2';
            badge.classList.add('level-pop');
            badge.addEventListener('animationend', done, { once: true });
            timer = setTimeout(done, 1000 * (0.7 * BADGE_POP_SLOWDOWN + 1)); // animations off
        });
    });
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
    if (stopBadgeWarm) stopBadgeWarm();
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
