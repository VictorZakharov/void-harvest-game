// The death screen's hide-menu control end to end (js/ui/GameoverWorldView.js): the dev build in
// headless Edge/Chrome, by tap on a phone, by mouse and by Esc on a desktop.
//
//   npm run test:e2e -- touch fullscreen death-screen   (E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, BASE, PHONE, phone, startRun } from './touch-setup.mjs';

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
        await page.evaluate(() => { for (const p of window.game.players) p.armor = 1; });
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
