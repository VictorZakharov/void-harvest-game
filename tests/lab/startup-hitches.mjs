// Lab: frame hitches in the first seconds of an online run, on the real
// GPU. Serves the online build (dist-online/, build it first) with the
// relay in-process, opens 2-4 players as pages of one browser (each its
// own session), starts a run, and records every frame of every page for
// a while: its length, and what changed in it (new shader programs, a
// level-up round, enemy count). Prints each frame over the bar and what
// it coincided with.
//
//   npm run build:online && node tests/lab/startup-hitches.mjs [--players 2 | --solo] [--seconds 20] [--bar 50] [--menu 0] [--headed] [--dist dist-online]
//
// --menu S waits S seconds in the menu before starting, as a player would
// (the menu warms some GPU work up: js/ShaderWarmup.js warmBadgePop).
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { startRelay } from '../../server/relay.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const PLAYERS = process.argv.includes('--solo') ? 1 : Number(arg('players', 2));
const SECONDS = Number(arg('seconds', 20));
const BAR = Number(arg('bar', 50));
const HEADED = process.argv.includes('--headed');
const MENU = Number(arg('menu', 0));
/** One player, single-player mode (Start Game), for comparison with online */
const SOLO = process.argv.includes('--solo');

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
        const lu = !document.getElementById('levelup-modal').classList.contains('hidden');
        const notes = [];
        if (p !== programs) {
            const names = info().programs.slice(programs).map(x => window.__labWho(x)).join(' | ');
            notes.push(`+${p - programs} shader programs (${p}): ${names}`);
        }
        if (lu !== levelUp) notes.push(lu ? 'level-up opens' : 'level-up closes');
        if (g.state !== state) notes.push(`state ${state} -> ${g.state}`);
        const tex = info().memory.textures, geo = info().memory.geometries;
        if (tex !== textures) notes.push(`textures ${textures} -> ${tex}`);
        if (geo - geometries > 5) notes.push(`geometries ${geometries} -> ${geo}`);
        textures = tex; geometries = geo;
        programs = p; levelUp = lu; state = g.state;
        lab.frames.push({ t: Math.round(now - lab.t0), dt: Math.round(dt * 10) / 10, enemies: g.enemies.length,
            calls: info().render.calls, notes });
        requestAnimationFrame(tick);
    };
    lab.t0 = performance.now();
    requestAnimationFrame(tick);
}

const server = await startRelay({ port: 0, publicDir: join(ROOT, arg('dist', 'dist-online')) });
const base = `http://localhost:${server.port}`;
const browser = await chromium.launch({
    channel: process.env.E2E_BROWSER || 'msedge',
    headless: !HEADED,
    args: ['--mute-audio', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11',
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
});
try {
    const pages = [];
    for (let i = 0; i < PLAYERS; i++) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        page.on('pageerror', e => console.log(`[p${i}] error ${e.message}`));
        await page.goto(`${base}/?name=P${i}`);
        await page.waitForFunction(() => window.game && window.game.ui && window.game.ui.online && window.game.ui.online.rooms, null, { timeout: 60000 });
        pages.push(page);
    }
    const gpu = await pages[0].evaluate(() => {
        const gl = window.game.rendering.renderer.getContext();
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
    });
    console.log(`GPU: ${gpu}`);
    if (MENU > 0) await new Promise(r => setTimeout(r, MENU * 1000));
    if (SOLO) {
        await pages[0].evaluate(recorder.toString().replace(/^function recorder\(\) \{/, 'window.__labStart = () => {'));
        await pages[0].evaluate(() => {
            const g = window.game;
            const wait = () => (g.state === 'playing' ? window.__labStart() : requestAnimationFrame(wait));
            requestAnimationFrame(wait);
            document.getElementById('start-btn').click();
        });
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
        for (const x of f) {
            if (x.dt >= BAR || x.notes.length) {
                console.log(`  t=${(x.t / 1000).toFixed(2)}s  ${String(x.dt).padStart(6)} ms  enemies ${x.enemies}  ${x.notes.join('; ')}${x.dt >= BAR ? '  <== HITCH' : ''}`);
            }
        }
    }
} finally {
    await Promise.race([browser.close(), new Promise(r => setTimeout(r, 10000))]);
    await server.close();
}
// Edge's pipes can keep Node waiting after a close that timed out: all is printed by now
process.exit(process.exitCode ?? 0);
