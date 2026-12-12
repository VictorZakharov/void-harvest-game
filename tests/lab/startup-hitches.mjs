// Lab: frame hitches in the first seconds of an online run, on the real
// GPU. Serves the site's build (dist/, build it first) with the
// relay in-process, opens 2-4 players as pages of one browser (each its
// own session), starts a run, and records every frame of every page for
// a while: its length, and what changed in it (new shader programs, a
// level-up round, enemy count). Prints each frame over the bar and what
// it coincided with.
//
//   npm run build && node tests/lab/startup-hitches.mjs [--players 2 | --solo] [--seconds 20] [--bar 50] [--menu 0] [--headed] [--dist dist]
//   npm run build && node tests/lab/startup-hitches.mjs --late 6.5 [--seconds 15] [--novsync] [--ab items|bars|hud|minimap|minimap-dots|fx|foes|shots] [--profile] [--seed 1] [--level 12] [--foes N] [--orbs M] [--shot file.png] [--biome neutral] [--calm]
//
// --menu S waits S seconds in the menu before starting, as a player would
// (the menu warms some GPU work up: js/ShaderWarmup.js warmBadgePop, warmXpFill).
//
// A slow device's first minute, solo (what a Mali-G52 Chromebook played on Cassette at 12-17 fps):
//   node tests/lab/startup-hitches.mjs --solo --menu 4 --seconds 40 [--query quality=low] [--lower 8] [--xp-at 2]
// --query adds to the page's address; --lower S makes Auto's mid-run switch to Low at second S; --xp-at S grows
// the XP fill before any XP (see XP_AT). Each frame notes what happened first in it (first kill, drop, XP, hurt,
// a kind of draw never drawn before), and a hitch prints the browser's long-animation-frame entry: a hitch with
// no script and no blocking time in it is the GPU process (a program built on first draw), not the game's code.
//
// --late M plays a solo run to minute M of the HUD clock before recording: the run's own update() runs
// many ticks a frame (a fast-forward, not a staging), the player walks a wide loop with autoshoot on,
// takes no damage (armor) and picks a card at each level-up (an offensive one when offered). So what is on screen at M (foes,
// corpses, drops, shots, effects) is what a run that long leaves. It then plays on at normal speed,
// still walking, and records. Prints where the frame went (update / render ms, draws, the scene's
// object count by kind). --novsync uncaps frames to read their cost past 144 Hz. --ab items hides
// every pickup's mesh in alternate seconds and compares, to time what the drops cost.
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { startRelay } from '../../server/relay.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const SECONDS = Number(arg('seconds', 20));
const BAR = Number(arg('bar', 50));
const HEADED = process.argv.includes('--headed');
const MENU = Number(arg('menu', 0));
/** One player, single-player mode (Start Game), for comparison with online */
const LATE = Number(arg('late', 0));
const SOLO = process.argv.includes('--solo') || LATE > 0;
const PLAYERS = SOLO ? 1 : Number(arg('players', 2));
const NOVSYNC = process.argv.includes('--novsync');
const AB = arg('ab', '');
/** --profile: a CPU profile of the recorded seconds (--late), its functions by self time */
const PROFILE = process.argv.includes('--profile');
/** --seed N (--late): Math.random seeded, so a fast-forward reaches the same minute the same way (default 1) */
const SEED = Number(arg('seed', 1));
/** --level L (--late): the player reaches level L by the minute (default 12) */
const LEVEL = Number(arg('level', 12));
/** --foes N / --orbs M (--late): N more foes put on screen around the player, M more XP orbs on the ground (half on
 * screen, half across the map), at the minute, before recording: plain counts past what the run left */
const FOES = Number(arg('foes', 0));
const ORBS = Number(arg('orbs', 0));
/** --shot <file.png> (--late): a screenshot of the page as the recording ends */
const SHOT = arg('shot', '');
/** --biome neutral|snow|desert (--late): the run's biome instead of a random one */
const BIOME = arg('biome', '');
/** --calm (--late): no weather the whole run (for like-for-like pictures: weather darkens the scene) */
const CALM = process.argv.includes('--calm');
/** --query k=v&k2=v2: added to each page's address (e.g. quality=low) */
const QUERY = arg('query', '');
/** --lower S (solo): at second S of the run, Auto's mid-run switch to Low (what a slow device's frames trigger) */
const LOWER = Number(arg('lower', 0));
/** --xp-at S (solo): at second S of the run, the player's XP is set to 30% of the level for 0.4 s, before any is picked up.
 * With the menu's warm-up (js/ShaderWarmup.js warmXpFill) no frame there may hitch; without it the first growth
 * held a frame 150-190 ms on an RTX 4070 Ti: the check that the warm-up still covers the real fill. */
const XP_AT = Number(arg('xp-at', 0));
/** --trace: prints every GPU pipeline the browser's GPU process builds (Skia Graphite on Dawn), from the menu on,
 * with its time from the run's start: the programs behind a hitch with no script time (the page's own draws,
 * CSS and 2D canvases; three's programs are counted by the recorder). */
const TRACE = process.argv.includes('--trace');

/** Installed in each page: records frames from the start of the run. */
function recorder() {
    const lab = { frames: [], events: [] };
    // Which material a program was built for: three keeps it on the material's own program cache
    window.__labWho = (prog) => {
        const seen = [];
        window.game.rendering.scene.traverse(o => {
            const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
            for (const m of ms) {
                const props = window.game.rendering.renderer.properties.get(m);
                if (props && props.currentProgram === prog) seen.push(`${m.type}${m.name ? ':' + m.name : ''}@${o.type}${o.name ? ':' + o.name : ''}`);
            }
        });
        return seen.length ? [...new Set(seen)].slice(0, 3).join(',') : `? ${String(prog.cacheKey).slice(0, 60)}`;
    };
    window.__lab = lab;
    const g = window.game;
    // Each frame's draws by what drew (type, material, name or geometry): the most-draws frame keeps them
    const kinds = new Map();
    const rbd = g.rendering.renderer.renderBufferDirect;
    g.rendering.renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
        const k = `${object.type}:${material.type}(${object.name || geometry.type.replace('Geometry', '')})`;
        kinds.set(k, (kinds.get(k) || 0) + 1);
        return rbd.apply(this, arguments);
    };
    const info = () => g.rendering.renderer.info;
    let last = performance.now();
    let programs = info().programs ? info().programs.length : 0;
    let levelUp = false;
    let textures = info().memory.textures;
    let geometries = info().memory.geometries;
    let state = g.state;
    const tick = (now) => {
        const dt = now - last;
        last = now;
        const p = info().programs ? info().programs.length : 0;
        const lu = !window.__labFastForward && !document.getElementById('levelup-modal').classList.contains('hidden');
        const notes = [];
        if (p !== programs) {
            const names = info().programs.slice(programs).map(x => window.__labWho(x)).join(' | ');
            notes.push(`+${p - programs} shader programs (${p}): ${names}`);
        }
        if (lu !== levelUp) notes.push(lu ? 'level-up opens' : 'level-up closes');
        if (g.state !== state) notes.push(`state ${state} -> ${g.state}`);
        if (lab.lowered && !lab.loweredNoted) { lab.loweredNoted = true; notes.push(`Auto lowers to Low (warm-up ${g.qualityHold ? "holding" : "none"})`); }
        if (g.qualityHold !== lab.hold) { if (lab.hold !== undefined) notes.push(g.qualityHold ? "run held" : "run resumes"); lab.hold = g.qualityHold; }
        const tex = info().memory.textures, geo = info().memory.geometries;
        if (tex !== textures) notes.push(`textures ${textures} -> ${tex}`);
        if (geo - geometries > 5) notes.push(`geometries ${geometries} -> ${geo}`);
        textures = tex; geometries = geo;
        programs = p; levelUp = lu; state = g.state;
        // Kinds of draw (object, material, name) never drawn before: a driver may build a shader variant for them
        // (three's program count doesn't see it)
        if (!lab.seen) lab.seen = new Set();
        const fresh = [...kinds.keys()].filter(k => !lab.seen.has(k));
        for (const k of fresh) lab.seen.add(k);
        if (fresh.length && now - lab.t0 > 1000) notes.push(`first drawn: ${fresh.join(', ')}`);
        // The run's events, each the first time it happens: what the HUD and the minimap draw anew for
        const ev = { kill: g.kills > 0, xp: g.player && g.player.xp > 0, hurt: g.player && g.player.hp < g.player.maxHp,
            drop: g.itemManager && g.itemManager.items.length > 0, sparks: g.particleManager && g.particleManager.particles.length > 0 };
        if (!lab.firsts) lab.firsts = {};
        for (const [k, v] of Object.entries(ev)) if (v && !lab.firsts[k]) { lab.firsts[k] = true; notes.push(`first ${k}`); }
        const ps = g.perfStats || {};
        const gpuT = g.ui.gpuTimer && g.ui.gpuTimer.times;
        lab.frames.push({ t: Math.round(now - lab.t0), dt: Math.round(dt * 10) / 10, enemies: g.enemies.length,
            gpu: gpuT && gpuT.length ? gpuT[gpuT.length - 1] : 0,
            calls: g.frameDraws ? g.frameDraws.calls : info().render.calls, notes, ab: window.__labAb || '', st: g.state,
            upd: ps.count !== lab.count ? (ps.logic - (lab.logic || 0)) : 0, rnd: ps.count !== lab.count ? (ps.render - (lab.render || 0)) : 0 });
        lab.logic = ps.logic; lab.render = ps.render; lab.count = ps.count;
        // the census of the frame with the most draws (--late: what made them)
        const calls = g.frameDraws ? g.frameDraws.calls : 0;
        if (calls > (lab.mostDraws || 0)) {
            lab.mostDraws = calls;
            lab.mostDrawsCensus = [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ');
        }
        kinds.clear();
        requestAnimationFrame(tick);
    };
    // Long animation frames (Chromium's LoAF): what ran in each frame over 50 ms, script by script
    lab.loaf = [];
    try {
        new PerformanceObserver((list) => {
            for (const e of list.getEntries()) lab.loaf.push({ blocking: Math.round(e.blockingDuration || 0), t: Math.round(e.startTime - lab.t0), ms: Math.round(e.duration),
                render: Math.round(e.renderStart ? e.startTime + e.duration - e.renderStart : 0),
                style: Math.round(e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0),
                scripts: e.scripts.map(x => ({ ms: Math.round(x.duration), inv: x.invoker, fn: x.sourceFunctionName, url: (x.sourceURL || '').split('/').pop(), at: x.sourceCharPosition, forced: Math.round(x.forcedStyleAndLayoutDuration) })) });
        }).observe({ type: 'long-animation-frame', buffered: false });
    } catch { /* no LoAF in this browser */ }
    lab.t0 = performance.now();
    console.timeStamp('lab-run'); // the run's start in a --trace
    requestAnimationFrame(tick);
}

/**
 * --late: plays the run on to minute `minutes` of the HUD clock (game.gameTime / 60 is its second) by running the
 * game's own update() many ticks a frame. The player walks a square loop (four sides of 2.5 s), takes no damage and
 * picks a card at each level-up (an offensive one when offered), with the level-up's cinematics off.
 */
function fastForward([minutes, level, calm]) {
    const g = window.game;
    const target = minutes * 3600;
    const TICK = 6.944, STEPS = 24;
    g.levelUpEffect = null;
    g.skillCardEffect = null;
    window.__labFastForward = 'running';
    // Only this loop's ticks move the game meanwhile: the game's own frames (its audio, music and drawing draw on
    // Math.random too) wait, so with --seed it is the same run every time
    const gameLoop = g.gameLoop;
    g.gameLoop = () => requestAnimationFrame(() => g.gameLoop());
    const resume = () => { g.gameLoop = gameLoop; g.lastTime = performance.now(); };
    // A walk that a player kiting in circles makes: tied to the game's clock, so it is the same at any speed
    const SIDES = ['w', 'd', 's', 'a'];
    const Vec3 = g.rendering.camera3D.position.constructor;
    const at = new Vec3();
    const walk = () => {
        const side = SIDES[Math.floor(g.gameTime / 360) % 4];
        for (const k of SIDES) g.input.keys[k] = k === side;
        g.player.armor = 1; // takes no damage
        if (calm && g.weather && g.weather.weatherState === 'none') g.weather.nextWeatherTimer = 1e9;
        // The cursor's light on the nearest foe, as a player keeps the light on what comes at them (autoshoot fires
        // at what is lit), else on the player
        const p = g.player;
        let near = p, best = Infinity;
        for (const e of g.enemies) {
            if (e.isDying) continue;
            const d = (e.x - p.x) ** 2 + (e.y - p.y) ** 2;
            if (d < best) { best = d; near = e; }
        }
        if (best > 500 * 500) near = p;
        at.set(near.x + near.width / 2, 0, near.y + near.height / 2).project(g.rendering.camera3D);
        g.input.mouseX = (at.x + 1) / 2 * g.rendering.canvasWidth;
        g.input.mouseY = (1 - at.y) / 2 * g.rendering.canvasHeight;
    };
    window.__labWalk = () => { walk(); requestAnimationFrame(window.__labWalk); };
    requestAnimationFrame(window.__labWalk);
    const step = () => {
        const modal = document.getElementById('levelup-modal');
        if (!modal.classList.contains('hidden')) {
            // a player who wants to live picks what kills: an offensive card when one is offered
            const cards = [...modal.querySelectorAll('.skill-option')];
            const strong = cards.filter(c => c.classList.contains('offensive'));
            const from = strong.length ? strong : cards;
            if (from.length) from[Math.floor(Math.random() * from.length)].click();
        }
        // --level: the XP a player who gathers it would have, topped up evenly over the run (each level a card)
        const due = 1 + Math.floor((level - 1) * Math.min(1, g.gameTime / target));
        if (g.state === 'playing' && g.player.level < due && !g.ui.isLevelUpActive) {
            g.player.addXP(g.player.xpToLevel - g.player.xp);
            g.ui.showLevelUpScreen(g.player);
        }
        for (let i = 0; i < STEPS && g.state === 'playing' && g.gameTime < target; i++) {
            walk();
            // the camera (in render3D, not drawn now) follows, and the cursor's light with it: autoshoot fires at
            // what is in light
            g.cameraSystem.update(TICK, g.players, g.state);
            g.update(TICK);
        }
        // Then plays on at normal speed: still picking cards at once, so the record is of play, not of menus
        if (g.gameTime >= target && g.state === 'playing' && window.__labFastForward === 'running') {
            resume();
            window.__labFastForward = 'done';
        }
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

/** --foes / --orbs: adds them now, placed as described at FOES / ORBS (types as the wave mixes them) */
function crowd([foes, orbs]) {
    const g = window.game, p = g.player;
    const cx = p.x + p.width / 2, cy = p.y + p.height / 2;
    const around = (min, max) => {
        const a = Math.random() * Math.PI * 2, r = min + Math.random() * (max - min);
        return [Math.max(0, Math.min(4450, cx + Math.cos(a) * r)), Math.max(0, Math.min(4450, cy + Math.sin(a) * r))];
    };
    const TYPES = ['basic', 'basic', 'fast', 'shooter', 'tank', 'ice'];
    for (let i = 0; i < foes; i++) {
        const [x, y] = around(150, 700);
        g.enemySpawner.createEnemy(x, y, TYPES[Math.floor(Math.random() * TYPES.length)], g.wave);
    }
    for (let i = 0; i < orbs; i++) {
        // on screen past the magnet's reach, or anywhere on the map
        const [x, y] = i % 2 ? [Math.random() * 4450, Math.random() * 4450] : around(160, 650);
        g.itemManager._spawn(x, y, 'xp', Math.random() * Math.PI * 2, 0.01, 1);
    }
}

/** What is in the run and in the scene, by kind. */
function sceneCensus() {
    const g = window.game;
    const alive = g.enemies.filter(e => !e.isDying).length;
    const kinds = {};
    let objects = 0, drawn = 0;
    g.rendering.scene.traverse(() => objects++);
    g.rendering.scene.traverseVisible(o => {
        {
            if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite)) return;
            drawn++;
            // what it is: its type and material, and its own or its parent's name where it has one
            const who = o.name || (o.parent && o.parent.type !== 'Scene' && o.parent.name) ||
                (o.geometry ? o.geometry.type.replace('Geometry', '') : '');
            const k = o.type + (o.material && o.material.type ? ':' + o.material.type : '') + (who ? `(${who})` : '');
            kinds[k] = (kinds[k] || 0) + 1;
        }
    });
    const items = g.itemManager.items;
    const top = Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ');
    return `HUD ${Math.floor(g.gameTime / 3600)}:${String(Math.floor(g.gameTime / 60) % 60).padStart(2, '0')}, wave ${g.wave}, ` +
        `level ${g.player.level}, kills ${g.kills}, fired ${g.stats.shotsFired} hit ${g.stats.shotsHit}, foes ${alive} + corpses ${g.enemies.length - alive}, ` +
        `drops ${items.length} (xp ${items.filter(i => i.type === 'xp').length}, health ${items.filter(i => i.type === 'health').length}), ` +
        `shots ${g.bulletManager.bullets ? g.bulletManager.bullets.length : '?'}, effects ${g.particleManager.particles.length}, ` +
        `shaders ${g.rendering.renderer.info.programs.length} (${g.lateShaders || 0} compiled mid-run); ` +
        `scene objects ${objects}, shown ${drawn}: ${top}`;
}

/**
 * --ab <what>: switches one thing off in alternate seconds, in the same page (window.__labAb names the off side):
 * items (every pickup's mesh), bars (the foes' health bars), hud (the HUD's per-frame DOM update), minimap
 * (its drawing), minimap-dots (only its dots), and on the
 * pooled build fx (sparks and explosion rings), foes (the foes' instanced meshes), shots.
 */
function abToggle(what) {
    const g = window.game;
    let off = false;
    if (what === 'items') {
        // the pickups drawn by one renderer, or (before) each its own mesh
        const im = g.itemManager, draw = im.updateMeshes.bind(im);
        im.updateMeshes = () => {
            draw();
            if (off) (im.renderer ? im.renderer.objects : im.items.map(it => it.mesh)).forEach(o => { o.visible = false; });
            else if (!im.renderer) im.items.forEach(it => { it.mesh.visible = true; });
        };
    } else if (what === 'bars') {
        const hb = g.healthBarSystem, update = hb.update.bind(hb);
        // the bars as two instanced meshes, or (before) a group a foe
        const hide = () => (hb.bgMesh ? [hb.bgMesh, hb.fgMesh] : [...hb.bars.values()]).forEach(o => { o.visible = false; });
        hb.update = (...a) => { update(...a); if (off) hide(); };
    } else if (what === 'fx' || what === 'foes' || what === 'shots') {
        // after the frame's own placing, just before it draws
        const pick = {
            fx: () => [g.particleManager.sparks, g.particleManager.rings],
            foes: () => Object.values(g.instancedRenderer.meshes),
            shots: () => g.bulletManager.renderer.objects
        }[what];
        const render = g.rendering.render.bind(g.rendering);
        g.rendering.render = (...a) => { if (off) pick().forEach(o => { if (o) o.visible = false; }); return render(...a); };
    } else if (what === 'minimap') {
        const mm = g.minimap, update = mm.update.bind(mm);
        mm.update = (...a) => { if (!off) update(...a); };
    } else if (what === 'minimap-dots') {
        // the minimap drawn without its pickups', foes' and shots' dots (what the dots cost)
        const mm = g.minimap, update = mm.update.bind(mm);
        mm.update = (...a) => {
            if (!off) return update(...a);
            const kept = [g.itemManager.items, g.enemies, g.bulletManager.bullets];
            g.itemManager.items = []; g.enemies = []; g.bulletManager.bullets = [];
            try { update(...a); } finally { [g.itemManager.items, g.enemies, g.bulletManager.bullets] = kept; }
        };
    } else if (what === 'hud') {
        const updateHUD = g.ui.updateHUD.bind(g.ui);
        g.ui.updateHUD = (...a) => { if (!off) updateHUD(...a); };
    }
    setInterval(() => {
        off = !off;
        window.__labAb = off ? `no-${what}` : '';
    }, 1000);
}

/** The profile's functions by self time, as shares of all samples (idle included). */
function printProfile(profile) {
    const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
    const counts = new Map();
    for (const id of profile.samples) counts.set(id, (counts.get(id) || 0) + 1);
    let total = 0;
    for (const [id, c] of counts) {
        const f = byId.get(id).callFrame;
        const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
        self.set(key, (self.get(key) || 0) + c);
        total += c;
    }
    console.log('\nCPU profile, self time:');
    for (const [k, c] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`  ${(100 * c / total).toFixed(1).padStart(5)}%  ${k}`);
}

let cdp = null;
const server = await startRelay({ port: 0, publicDir: resolve(ROOT, arg('dist', 'dist')) });
const base = `http://localhost:${server.port}`;
const browser = await chromium.launch({
    channel: process.env.E2E_BROWSER || 'msedge',
    headless: !HEADED,
    args: ['--mute-audio', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11',
        ...(NOVSYNC ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
});
try {
    const pages = [];
    for (let i = 0; i < PLAYERS; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        if (LATE) await page.addInitScript((seed) => {
            // mulberry32
            let a = seed >>> 0;
            Math.random = () => {
                a = (a + 0x6D2B79F5) >>> 0;
                let t = a;
                t = Math.imul(t ^ (t >>> 15), t | 1);
                t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            };
        }, SEED);
        page.on('pageerror', e => console.log(`[p${i}] error ${e.message}`));
        await page.goto(`${base}/?name=P${i}${QUERY ? '&' + QUERY : ''}`);
        await page.waitForFunction(() => window.game && window.game.ui && window.game.ui.online && window.game.ui.online.rooms, null, { timeout: 60000 });
        pages.push(page);
    }
    const gpu = await pages[0].evaluate(() => {
        const gl = window.game.rendering.renderer.getContext();
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
    });
    console.log(`GPU: ${gpu}`);
    if (TRACE) await browser.startTracing(pages[0], { categories: ['gpu.dawn', 'disabled-by-default-skia.gpu', 'devtools.timeline', 'gpu', 'gpu.angle', 'viz', 'cc', 'v8', 'disabled-by-default-gpu.service'] });
    if (MENU > 0) await new Promise(r => setTimeout(r, MENU * 1000));
    if (LATE > 0) {
        await pages[0].evaluate(recorder.toString().replace(/^function recorder\(\) \{/, 'window.__labStart = () => {'));
        await pages[0].evaluate((biome) => {
            // (the Start button clears a custom biome, then starts)
            const g = window.game, start = g.start.bind(g);
            if (biome) g.start = (...a) => { g.customBiome = biome; g.start = start; return start(...a); };
            document.getElementById('start-btn').click();
        }, BIOME);
        await pages[0].waitForFunction(() => window.game.state === 'playing' && !window.game.warmingShaders, null, { timeout: 60000 });
        const t0 = Date.now();
        await pages[0].evaluate(fastForward, [LATE, LEVEL, CALM]);
        await pages[0].waitForFunction(() => window.__labFastForward === 'done', null, { timeout: 15 * 60000, polling: 1000 });
        if (FOES || ORBS) await pages[0].evaluate(crowd, [FOES, ORBS]);
        console.log(`fast-forwarded to ${LATE} min in ${((Date.now() - t0) / 1000).toFixed(0)} s: ${await pages[0].evaluate(sceneCensus)}`);
        if (PROFILE) {
            cdp = await pages[0].context().newCDPSession(pages[0]);
            await cdp.send('Profiler.enable');
            await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
            await cdp.send('Profiler.start');
        }
        await pages[0].evaluate(() => window.__labStart());
        if (AB) await pages[0].evaluate(abToggle, AB);
    } else if (SOLO) {
        await pages[0].evaluate(recorder.toString().replace(/^function recorder\(\) \{/, 'window.__labStart = () => {'));
        await pages[0].evaluate(() => {
            const g = window.game;
            const wait = () => (g.state === 'playing' ? window.__labStart() : requestAnimationFrame(wait));
            requestAnimationFrame(wait);
            document.getElementById('start-btn').click();
        });
        if (XP_AT > 0) await pages[0].evaluate((s) => {
            const at = () => {
                if (!(window.__lab && performance.now() - window.__lab.t0 >= s * 1000)) return requestAnimationFrame(at);
                // the player's own XP, so the HUD draws the bar as the build does
                const p = window.game.player, xp = p.xp;
                p.xp = Math.floor(p.xpToLevel * 0.3);
                window.__lab.xpAt = true;
                setTimeout(() => { p.xp = xp; }, 400);
            };
            requestAnimationFrame(at);
        }, XP_AT);
        if (LOWER > 0) await pages[0].evaluate((s) => {
            const g = window.game;
            const at = () => {
                if (!(window.__lab && performance.now() - window.__lab.t0 >= s * 1000)) return requestAnimationFrame(at);
                g.rendering.lowerQualityNow();
                g.applyQualityNow();
                window.__lab.lowered = true;
            };
            requestAnimationFrame(at);
        }, LOWER);
    }
    const code = SOLO ? null : await pages[0].evaluate(async () => {
        const ui = window.game.ui.online;
        ui.open();
        await ui.act('create');
        return ui.session.room.code;
    });
    for (const page of SOLO ? [] : pages.slice(1)) {
        await page.evaluate(async (c) => { const ui = window.game.ui.online; ui.open(); await ui.act('join', c); }, code);
    }
    if (!SOLO) await pages[0].waitForFunction((n) => window.game.ui.online.session.lobbyPlayers.length === n && window.game.ui.online.session.canStart(), PLAYERS);
    if (!SOLO) await Promise.all(pages.map(p => p.evaluate(() => {
        // Start recording the moment the run starts on this page
        const g = window.game;
        const wait = () => (g.state === 'playing' ? (window.__labStart && window.__labStart()) : requestAnimationFrame(wait));
        window.__labStart = null;
        requestAnimationFrame(wait);
    })));
    if (!SOLO) await Promise.all(pages.map(p => p.evaluate(recorder.toString().replace(/^function recorder\(\) \{/, 'window.__labStart = () => {'))));
    if (!SOLO) await pages[0].evaluate(() => document.getElementById('online-start-btn').click());
    await new Promise(r => setTimeout(r, SECONDS * 1000));
    if (TRACE) {
        const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents || [];
        const mark = events.find(e => e.name === 'TimeStamp' && e.args && e.args.data && e.args.data.message === 'lab-run');
        const zero = mark ? mark.ts : 0;
        const made = events.filter(e => /CreateRenderPipeline/.test(e.name) && e.ph !== 'E').sort((a, b) => a.ts - b.ts);
        console.log(`GPU pipelines built: ${made.length}${mark ? '' : ' (no run-start mark: times from the trace start)'}`);
        // The longest work of any thread in the recorded run (a hitch with no script in it is one of these)
        const threads = new Map(events.filter(e => e.name === 'thread_name').map(e => [`${e.pid}:${e.tid}`, e.args.name]));
        const long = events.filter(e => e.ph === 'X' && e.dur > 40000 && e.ts > zero).sort((a, b) => b.dur - a.dur).slice(0, 25);
        console.log('Longest work in the run (over 40 ms):');
        for (const e of long.sort((a, b) => a.ts - b.ts)) console.log(`  ${((e.ts - zero) / 1e6).toFixed(2).padStart(7)} s  ${(e.dur / 1000).toFixed(0).padStart(4)} ms  ${threads.get(`${e.pid}:${e.tid}`) || e.tid}  ${e.cat} ${e.name} ${e.args && Object.keys(e.args).length ? JSON.stringify(e.args).slice(0, 140) : ''}`);
        for (const e of made) {
            const label = e.args ? (e.args.label || e.args.name || JSON.stringify(e.args).slice(0, 160)) : '';
            console.log(`  ${((e.ts - zero) / 1e6).toFixed(2).padStart(7)} s  ${e.dur ? (e.dur / 1000).toFixed(1) + ' ms ' : ''}${e.name} ${label}`);
        }
    }
    if (cdp) printProfile((await cdp.send('Profiler.stop')).profile);
    if (SHOT) await pages[0].screenshot({ path: SHOT });
    for (let i = 0; i < pages.length; i++) {
        const lab = await pages[i].evaluate(() => {
            const info = window.game.rendering.renderer.info;
            window.__lab.end = { programs: info.programs.length, geometries: info.memory.geometries, textures: info.memory.textures,
                particles: window.game.particleManager ? window.game.particleManager.particles.length : -1,
                items: window.game.itemManager ? window.game.itemManager.items.length : -1, enemies: window.game.enemies.length };
            return window.__lab;
        });
        if (!lab) { console.log(`p${i}: never started`); continue; }
        const f = lab.frames;
        const dts = f.map(x => x.dt).sort((a, b) => a - b);
        const pct = (q) => dts[Math.min(dts.length - 1, Math.floor(dts.length * q))];
        console.log(`\np${i}${i === 0 ? ' (host)' : ''}: ${f.length} frames in ${SECONDS}s, median ${pct(0.5)} ms, p99 ${pct(0.99)} ms, worst ${dts[dts.length - 1]} ms`);
        console.log(`  at the end: ${JSON.stringify(lab.end)}`);
        if (LATE) {
            console.log(`  ${await pages[i].evaluate(sceneCensus)}`);
            if (lab.mostDrawsCensus) console.log(`  the frame with the most draws (${lab.mostDraws}), by what drew: ${lab.mostDrawsCensus}`);
            const sides = AB ? ['', `no-${AB}`] : [''];
            for (const side of sides) {
                const xs = f.filter(x => x.ab === side && x.st === 'playing' && x.t > 500);
                const avg = (k) => (xs.reduce((a, x) => a + x[k], 0) / Math.max(1, xs.length)).toFixed(2);
                const d = xs.map(x => x.dt).sort((a, b) => a - b);
                const p = (q) => d[Math.min(d.length - 1, Math.floor(d.length * q))];
                console.log(`  ${(side || 'as played').padEnd(12)} ${xs.length} frames: frame p50 ${p(0.5)} p95 ${p(0.95)} p99 ${p(0.99)} ms, ` +
                    `update ${avg('upd')} ms + render ${avg('rnd')} ms a frame, GPU ${avg('gpu')} ms, draws ${avg('calls')}, ` +
                    `over 7 ms ${(100 * xs.filter(x => x.dt > 7.5).length / Math.max(1, xs.length)).toFixed(0)}%`);
            }
        }
        for (const x of f) {
            if (LATE && x.dt < BAR) continue; // the slow frames only: every level-up would be noted otherwise

            if (x.dt >= BAR || x.notes.length) {
                console.log(`  t=${(x.t / 1000).toFixed(2)}s  ${String(x.dt).padStart(6)} ms  enemies ${x.enemies}  ${x.notes.join('; ')}${x.dt >= BAR ? '  <== HITCH' : ''}`);
                if (x.dt >= BAR) for (const l of (lab.loaf || []).filter(l => Math.abs(l.t + l.ms - x.t) < 60 || (l.t <= x.t && l.t + l.ms >= x.t - 60)))
                    console.log(`      long frame at ${(l.t / 1000).toFixed(2)}s ${l.ms} ms (blocking ${l.blocking}, render ${l.render}, style/layout ${l.style}): scripts ${l.scripts.map(c => `${c.inv} ${c.fn || '?'}@${c.url}:${c.at} ${c.ms} ms${c.forced ? ` (forced layout ${c.forced})` : ''}`).join(' | ') || 'none'}`);
            }
        }
    }
} finally {
    await Promise.race([browser.close(), new Promise(r => setTimeout(r, 10000))]);
    await server.close();
}
// Edge's pipes can keep Node waiting after a close that timed out: all is printed by now
process.exit(process.exitCode ?? 0);
