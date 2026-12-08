// Phones and tablets end to end: the dev build in headless Edge/Chrome as a
// phone (isMobile, hasTouch), driven with real touches (CDP). Covers the
// sticks and buttons (js/ui/TouchControls.js), menus fitted to the screen
// (js/ui/ScreenFit.js), the run held while a phone is upright, and that a
// desktop window with a mouse is untouched.
//
//   npm run test:e2e -- touch fullscreen death-screen   (E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, BASE, PHONE, UPRIGHT, phone, startRun, menusOnScreen, moveStickTravel } from './touch-setup.mjs';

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
