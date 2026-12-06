// Phones and tablets end to end: the dev build in headless Edge/Chrome as a
// phone (isMobile, hasTouch), driven with real touches (CDP). Covers the
// sticks and buttons (js/ui/TouchControls.js), menus fitted to the screen
// (js/ui/ScreenFit.js), the run held while a phone is upright, that a
// desktop window with a mouse is untouched, and the death screen's hide-menu
// control (js/ui/GameoverWorldView.js) by tap, mouse and Esc.
//
//   npm run test:e2e                       (Edge; E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.E2E_TOUCH_PORT || 3124);
const BASE = `http://localhost:${PORT}`;
const PHONE = { width: 844, height: 390 };
const UPRIGHT = { width: 384, height: 832 };

let server;
let browser;

async function startServer() {
    const cli = join(ROOT, 'node_modules', 'webpack-cli', 'bin', 'cli.js');
    server = spawn(process.execPath, [cli, 'serve', '--mode', 'development', '--port', String(PORT), '--no-open',
        '--no-hot', '--no-live-reload'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    let log = '';
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`dev server did not compile in 120 s:\n${log.slice(-2000)}`)), 120000);
        const onData = (d) => {
            log += d.toString().replace(/\x1b\[[0-9;]*m/g, '');
            if (/compiled successfully/.test(log)) { clearTimeout(timer); resolve(); }
            if (/compiled with \d+ errors?|EADDRINUSE/.test(log)) { clearTimeout(timer); reject(new Error(log.slice(-2000))); }
        };
        server.stdout.on('data', onData);
        server.stderr.on('data', onData);
        server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`dev server exited (${code}):\n${log.slice(-2000)}`)); });
    });
}

before(async () => {
    await startServer();
    browser = await chromium.launch({ channel: process.env.E2E_BROWSER || 'msedge', headless: true, args: ['--mute-audio'] });
}, { timeout: 240000 });

after(async () => {
    try {
        if (browser) await Promise.race([browser.close(), new Promise(r => setTimeout(r, 10000))]);
    } finally {
        if (server) {
            server.kill();
            if (process.platform === 'win32') spawn('taskkill', ['/PID', String(server.pid), '/T', '/F']);
        }
        setTimeout(() => process.exit(process.exitCode || 0), 15000).unref();
    }
});

/** A fresh game on a phone (or `viewport`), with touches by CDP. */
async function phone(viewport = PHONE) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent',
        { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
    await page.goto(BASE);
    await page.waitForFunction(() => window.game && window.game.state === 'start');
    return { ctx, page, touch, errors };
}

/** Starts a run by tapping Start Game; enemies can't hurt the player. */
async function startRun(page) {
    await page.tap('#start-btn');
    await page.waitForFunction(() => window.game.state === 'playing' && window.game.player, null, { timeout: 60000 });
    await page.evaluate(() => { for (const p of window.game.players) p.armor = 999; });
    await page.waitForTimeout(500);
}

/** Every visible menu box: whether it lies inside the screen. */
const menusOnScreen = (page) => page.evaluate(() => [...document.querySelectorAll('.modal:not(.hidden) > .modal-content')]
    .map((c) => {
        const r = c.getBoundingClientRect();
        return { id: c.parentElement.id, inside: r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, w: Math.round(r.width), h: Math.round(r.height) };
    }));

/** How far the player moves while the left thumb holds the move stick right. */
async function moveStickTravel(page, touch) {
    const x0 = await page.evaluate(() => window.game.player.x);
    const y = PHONE.height - 100;
    await touch('touchStart', [[150, y, 1]]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [[150 + i * 10, y, 1]]); await page.waitForTimeout(16); }
    await page.waitForTimeout(800);
    await touch('touchEnd', []);
    return (await page.evaluate(() => window.game.player.x)) - x0;
}

test('a phone opens in touch mode: the touch controls card, no local 2P, the start screen on screen', { timeout: 120000 }, async () => {
    const { ctx, page, errors } = await phone();
    try {
        const shown = await page.evaluate(() => ({
            touch: document.body.classList.contains('touch'),
            card: getComputedStyle(document.querySelector('.touch-visual')).display,
            keys: getComputedStyle(document.querySelector('.controls-visual:not(.touch-visual)')).display,
            twoP: getComputedStyle(document.getElementById('multiplayer-btn')).display,
        }));
        assert.deepEqual(shown, { touch: true, card: 'flex', keys: 'none', twoP: 'none' });
        for (const m of await menusOnScreen(page)) assert.ok(m.inside, `${m.id} fits ${PHONE.width}x${PHONE.height}: ${m.w}x${m.h}`);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

/** Where the light (the virtual mouse) sits from the player, in css px of the page. */
const lightFromPlayer = (page) => page.evaluate(() => {
    const g = window.game, p = g.player, light = g.touchControls.lightAt;
    const at = g.rendering.worldToClient(p.x + p.width / 2, p.y + p.height / 2);
    return { dx: light.x - at.x, dy: light.y - at.y };
});

test('the move stick moves the player, the right thumb moves the light, the pause button pauses into a menu that fits', { timeout: 180000 }, async () => {
    const { ctx, page, touch, errors } = await phone();
    try {
        await startRun(page);
        const moved = await moveStickTravel(page, touch);
        assert.ok(moved > 60, `the player moved right: ${moved.toFixed(0)}`);

        // The light starts on the player
        let l = await lightFromPlayer(page);
        assert.ok(Math.hypot(l.dx, l.dy) < 4, `the light starts on the player: ${l.dx.toFixed(0)},${l.dy.toFixed(0)}`);

        // The right thumb drags it up from there; it stays when let go, and never fires
        const y = PHONE.height - 110;
        await touch('touchStart', [[PHONE.width - 160, y, 2]]);
        for (let i = 1; i <= 5; i++) { await touch('touchMove', [[PHONE.width - 160, y - i * 10, 2]]); await page.waitForTimeout(16); }
        assert.equal(await page.evaluate(() => window.game.input.mouseDown), false, 'the right thumb never fires');
        await touch('touchEnd', []);
        await page.waitForTimeout(200);
        l = await lightFromPlayer(page);
        assert.ok(l.dy < -60 && Math.abs(l.dx) < 10, `the light went up 75 px from the player and stayed: ${l.dx.toFixed(0)},${l.dy.toFixed(0)}`);

        // A second drag goes on from where it is
        await touch('touchStart', [[PHONE.width - 160, y, 3]]);
        for (let i = 1; i <= 5; i++) { await touch('touchMove', [[PHONE.width - 160, y - i * 4, 3]]); await page.waitForTimeout(16); }
        await touch('touchEnd', []);
        await page.waitForTimeout(100);
        const l2 = await lightFromPlayer(page);
        assert.ok(l2.dy < l.dy - 20, `the second drag added to the first: ${l.dy.toFixed(0)} then ${l2.dy.toFixed(0)}`);

        await page.tap('.touch-btn[data-act="pause"]');
        await page.waitForFunction(() => window.game.state === 'paused');
        await page.waitForTimeout(500); // the menu's rise-in animation moves its box
        for (const m of await menusOnScreen(page)) assert.ok(m.inside, `${m.id} fits: ${m.w}x${m.h}`);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

/** Two fingers put down together, one either side of the middle, spread apart: the camera's distance before and after. */
async function pinchAcross(page, touch) {
    const before = await page.evaluate(() => window.game.rendering.camDist);
    const mid = PHONE.width / 2, y = PHONE.height / 2 + 40;
    await touch('touchStart', [[mid - 40, y, 5]]);
    await touch('touchStart', [[mid - 40, y, 5], [mid + 40, y, 6]]);
    for (let i = 1; i <= 8; i++) {
        await touch('touchMove', [[mid - 40 - i * 15, y, 5], [mid + 40 + i * 15, y, 6]]);
        await page.waitForTimeout(16);
    }
    await touch('touchEnd', []);
    await page.waitForTimeout(100);
    return { before, after: await page.evaluate(() => window.game.rendering.camDist) };
}

test('a pinch across the middle of the screen zooms in', { timeout: 180000 }, async () => {
    const { ctx, page, touch, errors } = await phone();
    try {
        await startRun(page);
        const z = await pinchAcross(page, touch);
        assert.ok(z.after < z.before - 50, `spreading two fingers came closer: ${z.before} to ${z.after}`);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('canary: with pinching broken, the zoom judge sees no zoom', { timeout: 180000 }, async () => {
    const { ctx, page, touch } = await phone();
    try {
        await startRun(page);
        await page.evaluate(() => { window.game.touchControls.measureGesture = () => {}; });
        const z = await pinchAcross(page, touch);
        assert.ok(!(z.after < z.before - 50), `a broken game must fail the judge: ${z.before} to ${z.after}`);
    } finally { await ctx.close(); }
});

test('canary: with the touch layer gone, the move judge sees no travel', { timeout: 180000 }, async () => {
    const { ctx, page, touch } = await phone();
    try {
        await startRun(page);
        await page.evaluate(() => { document.getElementById('touch-layer').remove(); });
        const moved = await moveStickTravel(page, touch);
        assert.ok(!(moved > 60), `a broken game must fail the judge: moved ${moved.toFixed(0)}`);
    } finally { await ctx.close(); }
});

test('held upright: the menus fit, a run waits behind the turn notice, and goes on once turned', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await phone(UPRIGHT);
    try {
        for (const m of await menusOnScreen(page)) assert.ok(m.inside, `${m.id} fits upright: ${m.w}x${m.h}`);
        await page.tap('#start-btn');
        await page.waitForFunction(() => window.game.state === 'playing' && window.game.turnHold === true, null, { timeout: 60000 });
        const t0 = await page.evaluate(() => window.game.gameTime);
        await page.waitForTimeout(1500);
        const held = await page.evaluate(() => ({
            t: window.game.gameTime,
            notice: getComputedStyle(document.getElementById('turn-notice')).display,
        }));
        assert.equal(held.t, t0, 'the run waits');
        assert.equal(held.notice, 'flex', 'behind the notice');

        await page.setViewportSize(PHONE);
        await page.waitForFunction(() => window.game.turnHold === false);
        await page.waitForTimeout(1500);
        const after = await page.evaluate(() => ({
            t: window.game.gameTime,
            notice: getComputedStyle(document.getElementById('turn-notice')).display,
        }));
        assert.ok(after.t > t0, 'turned sideways, the run goes on');
        assert.equal(after.notice, 'none');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('a desktop window with a mouse is untouched: no touch mode, menus at full size', { timeout: 120000 }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 } });
    const page = await ctx.newPage();
    try {
        await page.goto(BASE);
        await page.waitForFunction(() => window.game && window.game.state === 'start');
        await page.mouse.move(400, 300);
        await page.mouse.move(420, 310);
        const shown = await page.evaluate(() => ({
            touch: document.body.classList.contains('touch'),
            keys: getComputedStyle(document.querySelector('.controls-visual:not(.touch-visual)')).display,
            fitted: [...document.querySelectorAll('.modal-content[data-fit]')].map((c) => c.parentElement.id),
            hud: getComputedStyle(document.documentElement).getPropertyValue('--hud').trim(),
        }));
        assert.deepEqual(shown, { touch: false, keys: 'flex', fitted: [], hud: '1' });
    } finally { await ctx.close(); }
});

// ---- Full screen (js/ui/AutoFullScreen.js) ----
// A headless browser refuses full screen, so the page's full screen is stood in for: requestFullscreen
// and exitFullscreen record the event they were called from and send fullscreenchange as a browser would.
const FAKE_FULL_SCREEN = () => {
    let el = null;
    window.__fs = [];
    Object.defineProperty(Document.prototype, 'fullscreenElement', { get: () => el, configurable: true });
    Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => true, configurable: true });
    Element.prototype.requestFullscreen = function () {
        window.__fs.push(`in:${window.event ? window.event.type : '-'}`);
        el = this;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
    };
    Document.prototype.exitFullscreen = function () {
        window.__fs.push('out');
        el = null;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
    };
    // the browser leaving on its own (Esc, a phone's back gesture): no exitFullscreen call
    window.__browserLeaves = () => { el = null; document.dispatchEvent(new Event('fullscreenchange')); };
};

async function fullScreenPage({ touch = true, query = '?fullscreen=1' } = {}) {
    const ctx = await browser.newContext(touch
        ? { viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
        : { viewport: { width: 1300, height: 820 } });
    await ctx.addInitScript(FAKE_FULL_SCREEN);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    await page.goto(BASE + '/' + query);
    await page.waitForFunction(() => window.game && window.game.state === 'start');
    return { ctx, page };
}

const promptShown = (page) => page.evaluate(() => {
    const p = document.getElementById('full-prompt');
    return !!p && !p.classList.contains('hidden');
});

test('full screen at the first gesture: a finger\'s lift on a phone, Back to window kept for the next visit', { timeout: 120000 }, async () => {
    const { ctx, page } = await fullScreenPage();
    try {
        assert.equal(await page.evaluate(() => window.autoFull.armed()), true, 'armed');
        await page.touchscreen.tap(420, 40); // an empty spot of the start screen
        await page.waitForFunction(() => window.__fs.length > 0);
        assert.deepEqual(await page.evaluate(() => window.__fs), ['in:pointerup'], 'asked on the finger\'s lift');
        assert.equal(await promptShown(page), true, 'Back to window offered');
        await page.tap('#full-prompt .fp-back');
        assert.deepEqual(await page.evaluate(() => window.__fs), ['in:pointerup', 'out']);
        assert.equal(await promptShown(page), false);
        await page.reload();
        await page.waitForFunction(() => window.game && window.game.state === 'start');
        assert.equal(await page.evaluate(() => window.autoFull.armed()), false, 'the next visit stays in the window');
    } finally { await ctx.close(); }
});

test('full screen on a desktop: the mouse\'s press, never Esc; leaving on the browser\'s Esc still pauses', { timeout: 120000 }, async () => {
    const { ctx, page } = await fullScreenPage({ touch: false });
    try {
        await page.keyboard.press('Escape');
        assert.deepEqual(await page.evaluate(() => window.__fs), [], 'Esc is no gesture to enter');
        await page.click('#start-btn');
        await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 60000 });
        assert.deepEqual(await page.evaluate(() => window.__fs), ['in:pointerdown'], 'asked on the press');
        await page.waitForTimeout(500);
        await page.evaluate(() => window.__browserLeaves());
        await page.waitForFunction(() => window.game.state === 'paused');
    } finally { await ctx.close(); }
});

test('the Fullscreen buttons go in and out by hand, and going in by hand asks again on later visits', { timeout: 180000 }, async () => {
    const { ctx, page } = await fullScreenPage();
    try {
        await page.evaluate(() => { document.cookie = 'void-harvest-auto-full-screen=off; path=/'; });
        await page.reload();
        await page.waitForFunction(() => window.game && window.game.state === 'start');
        assert.equal(await page.evaluate(() => window.autoFull.armed()), false);
        await startRun(page);
        await page.tap('.touch-btn[data-act="full"]');
        await page.waitForFunction(() => window.__fs.length === 1);
        assert.equal(await page.evaluate(() => document.querySelector('.touch-btn[data-act="full"]').classList.contains('on')), true);
        await page.tap('.touch-btn[data-act="pause"]');
        await page.waitForFunction(() => window.game.state === 'paused');
        assert.equal(await page.evaluate(() => document.querySelector('#fullscreen-pause-btn .btn-label').textContent), 'Exit fullscreen');
        await page.tap('#fullscreen-pause-btn');
        assert.deepEqual(await page.evaluate(() => window.__fs), ['in:click', 'out']);
        assert.equal(await page.evaluate(() => window.game.state), 'paused', 'leaving by the button is no Esc');
        assert.equal(await page.evaluate(() => document.cookie.includes('void-harvest-auto-full-screen=off')), false, 'asks again next visit');
    } finally { await ctx.close(); }
});

test('a test browser is never taken full screen on its own (without ?fullscreen=1)', { timeout: 60000 }, async () => {
    const { ctx, page } = await fullScreenPage({ query: '' });
    try {
        assert.equal(await page.evaluate(() => window.autoFull.armed()), false);
    } finally { await ctx.close(); }
});

// ---- The death screen's hide-menu control (js/ui/GameoverWorldView.js) ----

/** Dies in a fresh run and waits for the game-over menu to settle (banner hand-off done). */
async function dieToMenu(page) {
    await page.waitForFunction(() => window.game.state === 'playing' && window.game.player, null, { timeout: 60000 });
    await page.evaluate(() => { window.game.gameOver(); window.game.gameOverTimer = 0; });
    await page.waitForFunction(() => {
        const m = document.getElementById('gameover-modal');
        return window.game.state === 'gameover' && !m.classList.contains('hidden')
            && !m.classList.contains('scaffold-in') && !m.classList.contains('animate-in');
    }, null, { timeout: 30000 });
}

/** What the death screen shows: menu pane, backdrop, the Show menu pill, and what a tap on the pane's middle lands on. */
const deathScreen = (page) => page.evaluate(() => {
    const m = document.getElementById('gameover-modal');
    const content = document.getElementById('gameover-content');
    const pill = document.querySelector('.gameover-show-pill');
    const r = content.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const exit = document.getElementById('gameover-exit-btn').getBoundingClientRect();
    const exitHit = document.elementFromPoint(exit.left + exit.width / 2, exit.top + exit.height / 2);
    return {
        state: window.game.state,
        open: !m.classList.contains('hidden'),
        worldView: m.classList.contains('world-view'),
        pane: getComputedStyle(content).opacity,
        backdrop: getComputedStyle(m).backgroundColor,
        pill: getComputedStyle(pill).visibility,
        paneTakesTaps: content.contains(hit) || content.contains(exitHit),
    };
});

/** Where the camera is: its yaw, pitch and distance, and the 3D camera's position (moved on the next drawn frame). */
const camera = (page) => page.evaluate(() => {
    const r = window.game.rendering, c = r.camera3D.position;
    return { yaw: r.camYaw, pitch: r.camPitch, dist: r.camDist, at: [c.x, c.y, c.z] };
});
const moved = (a, b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2]);

const MENU = { state: 'gameover', open: true, worldView: false, pane: '1', pill: 'hidden', paneTakesTaps: true };
const WORLD = { state: 'gameover', open: true, worldView: true, pane: '0', backdrop: 'rgba(0, 0, 0, 0)', pill: 'visible', paneTakesTaps: false };
const settle = (page) => page.waitForTimeout(450); // the 0.25 s fades
const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };

test('death screen on a phone: View Scene in the menu (as big as its neighbours) hides the menu, a drag turns and a pinch zooms the camera, a tap or the pill brings it back', { timeout: 180000 }, async () => {
    const { ctx, page, touch, errors } = await phone();
    try {
        await startRun(page);
        await dieToMenu(page);
        assert.deepEqual(without(await deathScreen(page), 'backdrop'), MENU);

        // The button sits in the menu's action row, as big as Main Menu beside it
        const size = await page.evaluate(() => {
            const r = (id) => document.getElementById(id).getBoundingClientRect();
            const v = r('gameover-view-scene-btn'), m = r('gameover-exit-btn');
            return { inMenu: !!document.querySelector('#gameover-content .go-actions #gameover-view-scene-btn'), h: v.height, mh: m.height, w: v.width, mw: m.width };
        });
        assert.ok(size.inMenu, 'View Scene is in the menu');
        assert.ok(Math.abs(size.h - size.mh) < 1 && size.w >= size.mw * 0.9, `as big as Main Menu: ${size.w}x${size.h} vs ${size.mw}x${size.mh}`);

        await page.tap('#gameover-view-scene-btn');
        await settle(page);
        assert.deepEqual(await deathScreen(page), WORLD, 'View Scene hides the pane and the backdrop');

        // One finger drags the camera round; two pinch it closer; neither brings the menu back
        const c0 = await camera(page);
        const y = PHONE.height / 2;
        await touch('touchStart', [[300, y, 1]]);
        for (let i = 1; i <= 8; i++) { await touch('touchMove', [[300 + i * 20, y - i * 4, 1]]); await page.waitForTimeout(16); }
        await touch('touchEnd', []);
        await page.waitForTimeout(150);
        const c1 = await camera(page);
        assert.ok(Math.abs(c1.yaw - c0.yaw) > 1 && moved(c0, c1) > 50, `a drag turned the camera: yaw ${c0.yaw.toFixed(2)} to ${c1.yaw.toFixed(2)}, moved ${moved(c0, c1).toFixed(0)}`);
        await touch('touchStart', [[380, y, 2]]);
        await touch('touchStart', [[380, y, 2], [460, y, 3]]);
        for (let i = 1; i <= 8; i++) { await touch('touchMove', [[380 - i * 15, y, 2], [460 + i * 15, y, 3]]); await page.waitForTimeout(16); }
        await touch('touchEnd', []);
        await page.waitForTimeout(150);
        const c2 = await camera(page);
        assert.ok(c2.dist < c1.dist - 50, `a pinch zoomed in: ${c1.dist} to ${c2.dist}`);
        assert.deepEqual(await deathScreen(page), WORLD, 'turning and zooming keep the menu hidden');

        // A tap on the world (where the pane was) brings the menu back, and does not press what was under it
        await touch('touchStart', [[PHONE.width / 2, PHONE.height / 2, 1]]);
        await touch('touchEnd', []);
        await settle(page);
        assert.deepEqual(without(await deathScreen(page), 'backdrop'), MENU, 'a tap brings the menu back');

        await page.tap('#gameover-view-scene-btn');
        await settle(page);
        await page.tap('#gameover-show-btn');
        await settle(page);
        assert.deepEqual(without(await deathScreen(page), 'backdrop'), MENU, 'the Show menu pill brings it back');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('death screen with a mouse: View Scene (summary and stats views), drag turns and the wheel zooms the camera, Esc brings the menu back (a second Esc still leaves), a new death starts with the menu', { timeout: 180000 }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    try {
        await page.goto(BASE);
        await page.waitForFunction(() => window.game && window.game.state === 'start');
        await page.click('#start-btn');
        await page.evaluate(() => { for (const p of window.game.players) p.armor = 999; });
        await dieToMenu(page);

        await page.click('#gameover-view-scene-btn');
        await settle(page);
        assert.deepEqual(await deathScreen(page), WORLD, 'View Scene hides the pane and the backdrop');

        // Left or right drag turns the camera, the wheel zooms; none brings the menu back
        const c0 = await camera(page);
        await page.mouse.move(300, 400);
        await page.mouse.down();
        for (let i = 1; i <= 10; i++) { await page.mouse.move(300 + i * 20, 400); await page.waitForTimeout(16); }
        await page.mouse.up();
        await page.waitForTimeout(150);
        const c1 = await camera(page);
        assert.ok(Math.abs(c1.yaw - c0.yaw) > 1 && moved(c0, c1) > 50, `a left drag turned the camera: yaw ${c0.yaw.toFixed(2)} to ${c1.yaw.toFixed(2)}`);
        await page.mouse.down({ button: 'right' });
        for (let i = 1; i <= 10; i++) { await page.mouse.move(500, 400 - i * 10); await page.waitForTimeout(16); }
        await page.mouse.up({ button: 'right' });
        await page.waitForTimeout(150);
        const c2 = await camera(page);
        assert.ok(Math.abs(c2.pitch - c1.pitch) > 0.3, `a right drag tilted the camera: pitch ${c1.pitch.toFixed(2)} to ${c2.pitch.toFixed(2)}`);
        for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(30); }
        await page.waitForTimeout(150);
        const c3 = await camera(page);
        assert.ok(c3.dist < c2.dist - 100, `the wheel zoomed in: ${c2.dist} to ${c3.dist}`);
        assert.deepEqual(await deathScreen(page), WORLD, 'turning and zooming keep the menu hidden');

        await page.keyboard.press('Escape');
        await settle(page);
        assert.deepEqual(without(await deathScreen(page), 'backdrop'), MENU, 'Esc only brings the menu back');

        await page.click('#gameover-view-scene-btn');
        await settle(page);
        await page.mouse.click(200, 200);
        await settle(page);
        assert.deepEqual(without(await deathScreen(page), 'backdrop'), MENU, 'a click brings the menu back');

        // The stats view has the button too
        await page.click('#view-stats-btn');
        await settle(page);
        assert.equal(await page.evaluate(() => !!document.querySelector('#gameover-content #view-summary-btn')), true, 'Stats opens the stats view');
        await page.click('#gameover-view-scene-btn');
        await settle(page);
        assert.deepEqual(await deathScreen(page), WORLD, 'View Scene from the stats view');
        await page.mouse.click(200, 200);
        await settle(page);
        assert.equal(await page.evaluate(() => !!document.querySelector('#gameover-content #view-summary-btn')), true, 'back on the stats view it was hidden from');
        await page.click('#view-summary-btn');

        // Hidden when the run ends another way: the next death opens with the menu showing
        await page.click('#gameover-view-scene-btn');
        await page.evaluate(() => { window.game.input.escapePressed = false; });
        await page.keyboard.press('Escape'); // back
        await page.keyboard.press('Escape'); // and out to the main menu, as before
        await page.waitForFunction(() => window.game.state === 'start');
        await page.click('#start-btn');
        await dieToMenu(page);
        await settle(page);
        assert.deepEqual(without(await deathScreen(page), 'backdrop'), MENU, 'a new death shows the menu');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('canary: with the death screen camera hookup gone, the drag judge sees no turn', { timeout: 180000 }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 } });
    const page = await ctx.newPage();
    try {
        await page.goto(BASE);
        await page.waitForFunction(() => window.game && window.game.state === 'start');
        await page.click('#start-btn');
        await dieToMenu(page);
        await page.evaluate(() => { window.game.ui.gameoverWorldView.game = null; });
        await page.click('#gameover-view-scene-btn');
        await settle(page);
        const c0 = await camera(page);
        await page.mouse.move(300, 400);
        await page.mouse.down();
        for (let i = 1; i <= 10; i++) { await page.mouse.move(300 + i * 20, 400); await page.waitForTimeout(16); }
        await page.mouse.up();
        await page.waitForTimeout(150);
        const c1 = await camera(page);
        assert.ok(!(Math.abs(c1.yaw - c0.yaw) > 1 && moved(c0, c1) > 50), `a broken game must fail the judge: yaw ${c0.yaw.toFixed(2)} to ${c1.yaw.toFixed(2)}`);
    } finally { await ctx.close(); }
});
