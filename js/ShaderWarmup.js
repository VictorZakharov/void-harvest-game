// ==================== SHADER WARM-UP AT RUN START ====================
// WebGL compiles a shader program the first time something is drawn with
// it, and the frame waits for it: 50-250 ms each time the first enemy, the
// first shot or the first pickup appears (two games on one PC share the GPU
// process and stall together). So when a run starts, every program the run
// will draw with is compiled up front, off the main thread where the
// browser supports it (KHR_parallel_shader_compile), while the scene isn't
// drawn: the run shows once its shaders are ready.
//
// What's compiled: every material in the scene (the instanced pools that
// draw enemies, pickups, sparks, shots and health bars, and the level-up
// effect, are there from the start, hidden), for the run's own lights and for the render target the scene is drawn into.
//
// The samples are made once and never disposed: three frees a program when
// the last material using it is disposed, so without them the program of
// sparks or pickups would go with the last one and be compiled again, mid-
// run, at the next.
import * as THREE from 'three';
import { probeSlow } from './Quality.js';

/** Longest the run waits for shaders; past it, frames draw and compile as before. */
export const WARMUP_MAX_MS = 4000;

/** Most script time the warm-up takes in one frame. */
const WARMUP_SLICE_MS = 2;

/** Objects per compile call (each call also walks the scene for its lights). */
const WARMUP_BATCH = 2;

/**
 * three's renderer.compileAsync, minus one flaw: it polls each material's program every 10 ms until
 * ready, and a material disposed meanwhile (a run left while its shaders still compile, likelier on a
 * slow or busy PC) has no program then, so the poll threw, uncaught, from a timer. Here such a
 * material counts as done.
 */
function compileAsync(renderer, scene, camera, targetScene = null) {
    const materials = renderer.compile(scene, camera, targetScene);
    return new Promise((resolve) => {
        const check = () => {
            for (const m of materials) {
                const program = renderer.properties.get(m).currentProgram;
                if (!program || program.isReady()) materials.delete(m);
            }
            if (materials.size === 0) resolve(scene);
            else setTimeout(check, 10);
        };
        // Without parallel compiling, asking a program whether it's ready waits for it: give them a moment first
        if (renderer.extensions.has('KHR_parallel_shader_compile')) check();
        else setTimeout(check, 10);
    });
}

/**
 * Hands three's compile these objects alone: their own children aren't
 * walked (they're in the list themselves), and no lights come from them.
 * Given a part of the scene instead, three takes its lights twice (from the
 * part and from the scene), and a player's group has its own lights: the
 * programs compiled were for twice the lights the run draws with.
 */
function drawablesOnly(list) {
    return { traverse: (f) => list.forEach(f), traverseVisible: () => {} };
}

let samples = null;

/**
 * What the shadow pass draws every caster with: three's own MeshDepthMaterial,
 * drawn from the back (its default shadow side), without fog, and with the
 * scene's own lights (they are part of its program). See compileShadowDepth.
 */
let depthSample = null;

/**
 * Compiles the shadow pass's program: the depth sample alone, against the
 * scene as target (three takes the lights and fog from the target and
 * compiles only the sample), with the fog off for the call. The fog is back
 * before this returns: three gathers the programs synchronously.
 */
function compileShadowDepth(renderer, scene, camera, async = true) {
    if (!depthSample) depthSample = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshDepthMaterial({ side: THREE.BackSide }));
    const fog = scene.fog;
    scene.fog = null;
    try {
        return async ? compileAsync(renderer, depthSample, camera, scene) : renderer.compile(depthSample, camera, scene);
    } finally {
        scene.fog = fog;
    }
}

/** Objects per pre-draw (each one also runs the shadow pass). */
const PREDRAW_BATCH = 4;

/**
 * Draws the scene with only these objects showing (and not culled), into
 * the given target, then puts every object's visibility back as it was:
 * all within this call, so the game never sees the change.
 */
function drawOnly(renderer, scene, camera, target, all, batch) {
    const saved = all.map(o => [o, o.visible, o.frustumCulled]);
    const show = new Set(batch);
    for (const o of all) o.visible = show.has(o);
    for (const o of batch) o.frustumCulled = false;
    const before = renderer.getRenderTarget();
    try {
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
    } finally {
        renderer.setRenderTarget(before);
        for (const [o, visible, culled] of saved) { o.visible = visible; o.frustumCulled = culled; }
    }
}

/**
 * The 2D textures these objects' materials use (their maps, and textures in
 * a shader's uniforms), but not render targets' own, which are drawn into.
 */
function texturesOf(objects) {
    const found = new Set();
    const add = (v) => {
        if (v && v.isTexture && !v.isRenderTargetTexture && !v.isCubeTexture && !v.isData3DTexture && !v.isDataArrayTexture && !v.isVideoTexture && v.image) found.add(v);
    };
    const seen = new Set();
    for (const o of objects) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            if (!m || seen.has(m)) continue;
            seen.add(m);
            for (const v of Object.values(m)) add(v);
            if (m.uniforms) for (const u of Object.values(m.uniforms)) add(u && u.value);
        }
    }
    return found;
}

/**
 * One of each thing made only during a run, kept for the page's life. A
 * generator: one sample a step, so the menu's idle time can make them
 * (prepareWarmupSamples) instead of the Start click (~14 ms).
 */
function* sampleSteps() {
    const group = new THREE.Group();
    group.name = 'shader-warmup-samples';
    group.position.set(-100000, -1000, -100000);
    // (pickups: their instanced pools are in the scene from the start, see ItemInstancedRenderer.js)
    // (sparks and explosion rings: their instanced pools are in the scene from the start, see particle-manager.js)
    yield;
    // (shots: their instanced pools, a colour each, are in the scene from the start: BulletInstancedRenderer.js)
    samples = group;
}

/** The samples' build under way, shared by the idle slices and a run start. */
let sampleBuild = null;

/** Makes the samples now (what's left of them). */
function makeSamples() {
    if (!sampleBuild) sampleBuild = sampleSteps();
    while (!samples && !sampleBuild.next().done);
    return samples;
}

/**
 * Makes the samples in idle time while canRun() says so, a sample at a
 * time, so the Start click doesn't.
 */
export function prepareWarmupSamples(canRun) {
    const idle = globalThis.requestIdleCallback
        ? (f) => globalThis.requestIdleCallback(f, { timeout: 1000 })
        : (f) => setTimeout(() => f({ timeRemaining: () => 8 }), 50);
    const work = (deadline) => {
        if (samples) return;
        if (!canRun()) { setTimeout(() => idle(work), 500); return; }
        if (!sampleBuild) sampleBuild = sampleSteps();
        do { if (sampleBuild.next().done) return; } while (!samples && deadline.timeRemaining() > 4);
        idle(work);
    };
    idle(work);
}

/**
 * Compiles the post-processing chain's programs (bloom, the final pass),
 * once per page, in the background while the menu shows: they don't depend
 * on the run, and would otherwise be compiled on the run's first frame.
 */
/** The post chain's render targets: the composer's two, and each pass's own (alone or in a list). */
function postTargets(composer) {
    const out = new Set();
    if (!composer) return [];
    const add = (v) => { if (v && v.isWebGLRenderTarget) out.add(v); };
    add(composer.renderTarget1);
    add(composer.renderTarget2);
    for (const pass of composer.passes) Object.values(pass).forEach(v => (Array.isArray(v) ? v.forEach(add) : add(v)));
    return [...out];
}

export function warmPostProcessing(rendering) {
    const renderer = rendering && rendering.renderer;
    const composer = rendering && rendering.composer;
    if (!renderer || !renderer.compileAsync || !composer) return Promise.resolve();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const plane = new THREE.PlaneGeometry(2, 2);
    const jobs = [];
    composer.passes.forEach((pass, i) => {
        if (pass.setDefines) pass.setDefines(renderer); // the final pass's tone mapping, as its render() sets it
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
            jobs.push(compileAsync(renderer, scene, camera));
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
    panel.innerHTML = '<div class="lv-row"><span class="lv-badge">LV 1</span><div class="xp-frame"><div class="xp-track"><div class="xp-fill"></div></div></div></div>';
    (doc.getElementById('ui-overlay') || doc.body).appendChild(panel);
    const badge = panel.querySelector('.lv-badge');
    return new Promise((resolve) => {
        let timer = null;
        const done = () => { clearTimeout(timer); stopBadgeWarm = null; panel.remove(); resolve(); };
        stopBadgeWarm = done;
        // A frame later, so the badge is drawn once before it pops
        win.requestAnimationFrame(() => {
            if (!panel.isConnected) return; // a run started first
            badge.style.animationDuration = `${0.7 * BADGE_POP_SLOWDOWN}s`;
            badge.textContent = 'LV 2';
            badge.classList.add('level-pop');
            badge.addEventListener('animationend', done, { once: true });
            timer = setTimeout(done, 1000 * (0.7 * BADGE_POP_SLOWDOWN + 1)); // animations off
        });
    });
}

/** How many frames the XP fill's warm-up copy stays drawn. */
const XP_FILL_WARM_FRAMES = 30;

/**
 * Draws a copy of the HUD's XP track with its fill full, too faint to see, for a few frames while the menu shows.
 * The fill is a layer of its own, scaled to the XP (styles/_hud.scss .xp-fill), empty (not drawn) until the run's
 * first XP: its first paint there built a GPU program for its gradient (Graphite's "(BGRA8+D16 x1) +
 * AnalyticRRectRenderStep + LinearGradient4", tests/lab/startup-hitches.mjs --trace), which a weak GPU builds slowly
 * mid-run. The copy is the same element in the same slanted frame, full from its first paint (a 1 % layer changed
 * later isn't always painted again), so the browser builds that program here.
 * @param {Document} doc
 * @param {() => boolean} stillInMenu stops early once a run starts
 * @returns {Promise<void>} resolves when the copy is gone
 */
export function warmXpFill(doc = globalThis.document, stillInMenu = () => true) {
    const win = doc && doc.defaultView;
    if (!doc || !doc.body || !win || !win.requestAnimationFrame) return Promise.resolve();
    const panel = doc.createElement('div');
    panel.setAttribute('aria-hidden', 'true');
    Object.assign(panel.style, {
        position: 'absolute', left: '15px', bottom: '15px', width: '300px', opacity: '0.01',
        willChange: 'opacity', pointerEvents: 'none'
    });
    panel.innerHTML = '<div class="lv-row"><div class="xp-frame"><div class="xp-track">'
        + '<div class="xp-fill" style="transform: scaleX(1); transition: none"></div></div></div></div>';
    (doc.getElementById('ui-overlay') || doc.body).appendChild(panel);
    return new Promise((resolve) => {
        let frames = 0;
        const step = () => {
            if (++frames < XP_FILL_WARM_FRAMES && stillInMenu()) return win.requestAnimationFrame(step);
            panel.remove();
            resolve();
        };
        win.requestAnimationFrame(step);
    });
}

/**
 * Fades the status message (DOMCache: grey text with a soft dark
 * text-shadow) in to 1 % and out again, once, while the menu shows. Its
 * first real showing (a [Q] or [M] toast in a run) compiled a GPU
 * program for the shadowed text in that frame (40 ms, traced: Graphite
 * "PerEdgeAAQuad + ImageShaderClamp + AlphaOnlyPaintColor"). Faded through
 * its own opacity transition, as it is for real: the browser runs that on
 * the compositor, drawing the text at full opacity (the same program), where
 * a still 1 % opacity draws it through a layer (another program).
 */
export function warmStatusMessage(el, text = '[Q] Autoshoot: ON') {
    const win = el && el.ownerDocument && el.ownerDocument.defaultView;
    if (!win || !win.requestAnimationFrame || el.style.opacity === '1') return;
    el.textContent = text;
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
        if (el.style.opacity === '1') return; // a run started and showed it
        el.style.opacity = '0.01';
        win.setTimeout(() => { if (el.style.opacity === '0.01') el.style.opacity = '0'; }, 800);
    }));
}

/** How many frames the dust warm-up stays drawn. */
const DUST_WARM_FRAMES = 3;

/**
 * Draws a level-up dust frame (styles of LevelUpEffectSystem._drawDust,
 * DownedLevelUpDustSystem and SkillCardEffectSystem._dot: glow dots with a
 * 3-stop radial gradient, added with 'lighter', plus a ripple ring) on an
 * overlay canvas for a few frames,
 * too faint to see, while the menu shows. The browser's GPU process compiles
 * programs for those draws and for showing the full-screen canvas the first
 * time it draws them: that held up the first level-up ~100 ms, 0.1 s into
 * the freeze (measured: no WebGL or script time in that frame). The canvas
 * is hidden and emptied after.
 * @param {HTMLCanvasElement} canvas the system's own overlay, styled as it shows it
 */
export function warmDustCanvas(canvas) {
    const win = canvas && canvas.ownerDocument && canvas.ownerDocument.defaultView;
    const ctx = canvas && canvas.getContext('2d');
    if (!win || !ctx || !win.requestAnimationFrame) return;
    const dpr = Math.min(win.devicePixelRatio || 1, 2);
    canvas.width = win.innerWidth * dpr;
    canvas.height = win.innerHeight * dpr;
    canvas.style.display = 'block';
    const a = 0.004; // rounds to 1/255 at most
    const draw = (frame) => {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 12; i++) {
            const x = 200 + i * 70 + frame * 3, y = 300 + (i % 3) * 40, size = 1.6 + (i % 6) * 0.6;
            const grad = ctx.createRadialGradient(x, y, 0, x, y, size * 3);
            grad.addColorStop(0, `rgba(255,255,255,${a})`);
            grad.addColorStop(0.35, `rgba(68,204,255,${a})`);
            grad.addColorStop(1, 'rgba(68,204,255,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(x, y, size * 3, 0, Math.PI * 2);
            ctx.fill();
        }
        // the skill card's dots: an opaque gradient faded by globalAlpha
        const grad = ctx.createRadialGradient(600, 500, 0, 600, 500, 9);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.4, '#44ccff');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = a;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(600, 500, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#44ccff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(400, 400, 4 + frame * 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
    };
    let frame = 0;
    const step = () => {
        if (canvas.style.display !== 'block' || canvas.dataset.warm !== '1') return; // a level-up took it over
        if (frame < DUST_WARM_FRAMES) { draw(frame++); win.requestAnimationFrame(step); return; }
        delete canvas.dataset.warm;
        canvas.style.display = 'none';
        canvas.width = canvas.height = 0;
    };
    canvas.dataset.warm = '1';
    step();
}

/** A level-up is about to use the canvas: stop warming it (it keeps its size; the caller sizes it). */
export function endDustWarm(canvas) {
    if (canvas) delete canvas.dataset.warm;
}

/** Teammate counts whose programs the lobby has compiled (they're kept: see sampleSteps). */
const lobbyWarmed = new Set();
let lobbyWarming = null;

/**
 * Online lobby: compiles the run's programs for a run with this many
 * teammates, in the background while the lobby waits. Each teammate adds
 * lights to the run's scene (their torch: a point light and a spot light;
 * their cursor light: a spot light; none casting shadows), and the number of
 * lights is part of every program: without this the run compiled a whole new
 * set at its start, ~1 s of black screen (3 s on a cold shader cache).
 *
 * Stand-in lights of the same kinds are in the scene only within each
 * compile call (three gathers a call's programs synchronously), so the
 * lobby's own frames never draw with them. Only the program build, and
 * with three's plain compile (the driver still builds them off the main
 * thread): compileAsync's readiness polling outlived the lobby and broke
 * on materials the run's start disposed. The run's warm-up still uploads
 * and pre-draws, finding these programs ready.
 * @param {number} teammates how many other players the run would have
 */
export function prewarmTeammates(game, teammates) {
    const rendering = game.rendering;
    const renderer = rendering && rendering.renderer;
    if (!(teammates > 0) || lobbyWarmed.has(teammates) || lobbyWarming === teammates) return;
    if (!renderer || !renderer.compileAsync || !rendering.scene || !rendering.camera3D) return;
    lobbyWarming = teammates;
    const scene = rendering.scene;
    const camera = rendering.camera3D;
    const target = rendering.composer ? rendering.composer.readBuffer : null;
    const standIns = [];
    for (let i = 0; i < teammates; i++) {
        standIns.push(new THREE.PointLight(0xffffff, 0, 400, 2));
        for (let s = 0; s < 2; s++) {
            const spot = new THREE.SpotLight(0xffffff, 0);
            spot.castShadow = false;
            standIns.push(spot);
        }
    }
    const compile = (make) => {
        const before = renderer.getRenderTarget();
        scene.add(...standIns);
        renderer.setRenderTarget(target);
        try { make(); } finally {
            renderer.setRenderTarget(before);
            scene.remove(...standIns);
        }
    };
    const run = async () => {
        makeSamples();
        scene.add(samples);
        const drawables = [];
        try {
            scene.traverse(o => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.material) drawables.push(o); });
        } finally { scene.remove(samples); }
        let slice = performance.now();
        for (let i = 0; i < drawables.length; i += WARMUP_BATCH) {
            if (game.state === 'playing' || game.warmingShaders) return false; // the run's own warm-up took over
            if (performance.now() - slice > WARMUP_SLICE_MS) {
                await new Promise(r => requestAnimationFrame(r));
                slice = performance.now();
            }
            compile(() => renderer.compile(drawablesOnly(drawables.slice(i, i + WARMUP_BATCH)), camera, scene));
        }
        compile(() => compileShadowDepth(renderer, scene, camera, false));
        return true;
    };
    run().then((done) => { if (done) lobbyWarmed.add(teammates); })
        .catch((e) => console.warn('[warmup] lobby compile skipped', e))
        .finally(() => { if (lobbyWarming === teammates) lobbyWarming = null; });
}

/**
 * The warm-up's stages, in order, as the loading bar shows them. Each
 * stage's weight is its usual time in ms (solo, 144 Hz, game.warmupTimings),
 * so the bar moves at an even pace; `count` names what done/total count.
 * A stage that takes no time (shaders the lobby already compiled) is
 * passed over; the bar glides over it (RunLoading).
 */
export const WARMUP_STAGES = [
    { id: 'start', label: 'Starting the run', weight: 15 },
    { id: 'build', label: 'Building shaders', count: 'objects', weight: 80 },
    { id: 'textures', label: 'Uploading textures', count: 'textures', weight: 10 },
    { id: 'compile', label: 'Compiling shaders', count: 'shaders', weight: 160 },
    { id: 'link', label: 'Linking shaders', count: 'shaders', weight: 10 },
    { id: 'predraw', label: 'Preparing the scene', count: 'objects', weight: 170 }
];

/**
 * Sets game.warmupStatus { stage, label, count, done, total } and
 * game.warmupProgress (0..1, weighted by stage), and times each stage
 * into game.warmupTimings (ms) for the lab.
 */
function reportStage(game, id, done, total) {
    const weights = WARMUP_STAGES.reduce((a, st) => a + st.weight, 0);
    let before = 0;
    let stage = null;
    for (const st of WARMUP_STAGES) {
        if (st.id === id) { stage = st; break; }
        before += st.weight;
    }
    if (!stage) return;
    const now = performance.now();
    const status = game.warmupStatus;
    if (!status || status.stage !== id) {
        if (status && game.warmupTimings) game.warmupTimings[status.stage] = Math.round(now - status.since);
        game.warmupStatus = { stage: id, label: stage.label, count: stage.count || '', done, total, since: now };
    } else {
        status.done = done;
        status.total = total;
    }
    const f = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
    game.warmupProgress = (before + stage.weight * f) / weights;
}

/**
 * Compiles the run's shaders; resolves when they're ready (or after WARMUP_MAX_MS).
 * Sets game.warmingShaders while it runs: render3D draws nothing meanwhile,
 * and shows the loading bar instead (game.warmupStatus, game.warmupProgress).
 * With `probe` (called as it begins), a few whole frames are then drawn and timed under the loading screen (js/Quality.js probeSlow).
 * @returns {Promise<{programs: number, ms: number, slow?: boolean}>} slow: every timed frame was
 */
export async function warmUpShaders(game, { probe = null } = {}) {
    const rendering = game.rendering;
    const renderer = rendering && rendering.renderer;
    if (!renderer || !renderer.compileAsync || !rendering.scene || !rendering.camera3D) return { programs: 0, ms: 0 };
    if (stopBadgeWarm) stopBadgeWarm();
    const t0 = performance.now();
    let slow = false;
    const token = {};
    game.warmingShaders = token;
    game.warmupStatus = null;
    game.warmupTimings = {};
    reportStage(game, 'start', 0, 1);
    const stage = (id) => (done, total) => reportStage(game, id, done, total);
    try {
        makeSamples();
        // the weather's, which only starts mid-run (kept with the samples)
        if (game.weatherSystem && game.weatherSystem.warmupSamples && !samples.userData.weather) {
            samples.add(game.weatherSystem.warmupSamples());
            samples.userData.weather = true;
        }
        rendering.scene.add(samples);
        // Programs differ by render target (tone mapping, colour space): compile
        // for the one the scene is drawn into, the composer's read buffer.
        // Building a program's source is ~1 ms of script each: done a slice
        // at a time, a few objects per call against the scene (its lights and
        // fog, so the same programs), never more than WARMUP_SLICE_MS a frame
        // (all at once, the Start click took ~20 ms more).
        const composer = rendering.composer;
        const target = composer && !rendering.direct ? composer.readBuffer : null; // Low draws to the screen
        const scene = rendering.scene;
        const camera = rendering.camera3D;
        const jobs = [];
        const compile = (make) => {
            const before = renderer.getRenderTarget();
            renderer.setRenderTarget(target);
            try { jobs.push(make()); } finally { renderer.setRenderTarget(before); }
        };
        // Not in the Start click, nor the frame after it: they have the
        // run's setup and first step to do (and the page its switch to the HUD).
        // The run's looks its start left (the ground's swells, the field's edge)
        // are made from the frame after, one a frame, before the drawables are gathered.
        const left = () => (game.runLookSteps ? game.runLookSteps.length : 0);
        for (let i = 0; i < 2 || left(); i++) {
            await new Promise(r => requestAnimationFrame(r));
            if (game.warmingShaders !== token) break; // a reset or another start
            if (i >= 1 && game.finishRunLook) game.finishRunLook();
            reportStage(game, 'start', i + 1, i + 1 + Math.max(left(), i < 1 ? 1 : 0));
        }
        // Everything drawable, hidden things too (three's compile does the same)
        const drawables = [];
        scene.traverse(o => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.material) drawables.push(o); });
        let slice = performance.now();
        const building = stage('build');
        for (let i = 0; i < drawables.length; i += WARMUP_BATCH) {
            if (game.warmingShaders !== token) break; // a reset or another start
            if (performance.now() - slice > WARMUP_SLICE_MS) {
                await new Promise(r => requestAnimationFrame(r));
                slice = performance.now();
            }
            compile(() => compileAsync(renderer, drawablesOnly(drawables.slice(i, i + WARMUP_BATCH)), camera, scene));
            building(Math.min(i + WARMUP_BATCH, drawables.length), drawables.length);
        }
        compile(() => compileShadowDepth(renderer, scene, camera));
        const ready = Promise.all(jobs);
        let timer;
        let compiled = false;
        ready.then(() => { compiled = true; });
        // What the first drawn frame would otherwise do on first use (~20 ms
        // of it, measured), a slice a frame: the textures' upload while the
        // programs compile, then each program's uniform and attribute lists
        // (asking for them waits on the program, so only once it's ready)
        const slices = async (items, fn, report) => {
            const list = [...items];
            for (let k = 0; k < list.length; k++) {
                if (game.warmingShaders !== token) return;
                if (performance.now() - slice > WARMUP_SLICE_MS) {
                    await new Promise(r => requestAnimationFrame(r));
                    slice = performance.now();
                }
                fn(list[k]);
                if (report) report(k + 1, list.length);
            }
        };
        const textures = texturesOf(drawables);
        reportStage(game, 'textures', 0, textures.size);
        await slices(textures, (t) => renderer.initTexture(t), stage('textures'));
        // The driver compiling: the bar follows how many programs are ready
        // (three's own readiness check, which compileAsync polls as well)
        const waiting = stage('compile');
        reportStage(game, 'compile', 0, (renderer.info.programs || []).length || 1);
        let timedOut = false;
        timer = setTimeout(() => { timedOut = true; }, WARMUP_MAX_MS);
        while (!compiled && !timedOut && game.warmingShaders === token) {
            const programs = renderer.info.programs || [];
            if (programs.length) waiting(programs.filter(p => p.isReady()).length, programs.length);
            await Promise.race([ready, new Promise(r => requestAnimationFrame(r))]);
        }
        clearTimeout(timer);
        if (compiled) {
            const programs = renderer.info.programs || [];
            reportStage(game, 'link', 0, programs.length);
            await slices(programs, (p) => { p.getUniforms(); p.getAttributes(); }, stage('link'));
            // Then each object drawn once, a few a frame, into the buffer the
            // scene is drawn into (the first real frame draws over it): its
            // buffers, vertex setup and the shadow maps are made here, not in
            // the first drawn frame (12-14 ms of it, measured)
            const batches = [];
            for (let i = 0; i < drawables.length; i += PREDRAW_BATCH) batches.push(drawables.slice(i, i + PREDRAW_BATCH));
            reportStage(game, 'predraw', 0, drawables.length);
            await slices(batches, (batch) => drawOnly(renderer, scene, camera, target, drawables, batch),
                (k) => reportStage(game, 'predraw', Math.min(k * PREDRAW_BATCH, drawables.length), drawables.length));
            // The post chain's own targets (the bloom's levels: 11 at the screen's size and below) were made by
            // the run's first drawn frame: on a slow GPU at a 4K canvas that frame stalled. Made and cleared
            // here, one a frame.
            const targets = postTargets(composer).filter(rt => renderer.properties.get(rt).__webglFramebuffer === undefined);
            for (let k = 0; k < targets.length && game.warmingShaders === token; k++) {
                await new Promise(r => requestAnimationFrame(r));
                const before = renderer.getRenderTarget();
                try { renderer.setRenderTarget(targets[k]); renderer.clear(); } finally { renderer.setRenderTarget(before); }
            }
        }
        if (probe && game.warmingShaders === token) {
            probe();
            const pixel = new Uint8Array(4);
            slow = await probeSlow(async () => {
                await new Promise(r => requestAnimationFrame(r));
                if (game.warmingShaders !== token || game.state === 'start' || document.hidden) return null; // the run left, another start, or no screen to judge
                const from = performance.now();
                rendering.render();
                // reading a pixel back waits for the GPU to finish the frame
                const gl = renderer.getContext();
                renderer.setRenderTarget(null);
                gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                return performance.now() - from;
            });
        }
    } catch (e) {
        console.warn('[warmup] shaders compile on first use instead', e);
    } finally {
        // (another start took over: they are its own now)
        if (samples && game.warmingShaders === token) rendering.scene.remove(samples);
        if (game.warmingShaders === token) {
            const status = game.warmupStatus;
            if (status) game.warmupTimings[status.stage] = Math.round(performance.now() - status.since);
            game.warmupProgress = 1;
            game.warmingShaders = null;
        }
    }
    return { programs: renderer.info.programs ? renderer.info.programs.length : 0, ms: Math.round(performance.now() - t0), slow };
}
