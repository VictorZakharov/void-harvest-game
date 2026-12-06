// Phones and tablets end to end: the dev build in headless Edge/Chrome as a
// phone (isMobile, hasTouch), driven with real touches (CDP). Covers the
// sticks and buttons (js/ui/TouchControls.js), menus fitted to the screen
// (js/ui/ScreenFit.js), the run held while a phone is upright, and that a
// desktop window with a mouse is untouched.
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

test('the move stick moves the player, the aim stick fires, the pause button pauses into a menu that fits', { timeout: 180000 }, async () => {
    const { ctx, page, touch, errors } = await phone();
    try {
        await startRun(page);
        const moved = await moveStickTravel(page, touch);
        assert.ok(moved > 60, `the player moved right: ${moved.toFixed(0)}`);

        // The right thumb aims and fires while held, and stops when let go
        const y = PHONE.height - 110;
        await touch('touchStart', [[PHONE.width - 160, y, 2]]);
        for (let i = 1; i <= 5; i++) { await touch('touchMove', [[PHONE.width - 160, y - i * 10, 2]]); await page.waitForTimeout(16); }
        await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => window.game.input.mouseDown), true, 'aiming fires');
        await touch('touchEnd', []);
        await page.waitForTimeout(200);
        assert.equal(await page.evaluate(() => window.game.input.mouseDown), false, 'letting go stops firing');

        await page.tap('.touch-btn[data-act="pause"]');
        await page.waitForFunction(() => window.game.state === 'paused');
        for (const m of await menusOnScreen(page)) assert.ok(m.inside, `${m.id} fits: ${m.w}x${m.h}`);
        assert.deepEqual(errors, []);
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
