// The pause menu's Render quality (js/Quality.js) end to end in the dev build: Auto, High or Low, kept in this
// browser across loads; a switch mid-run changes all of it at once (the ground and the shadows behind the loading
// screen, the run held still meanwhile); Auto turns Low when frames stay slow, a fixed High never does.
//
//   npm run test:e2e -- quality         (E2E_BROWSER=chrome for Chrome)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devBase, launch, shutdown } from './setup.mjs';

let browser;
test.before(async () => { browser = await launch(); });
test.after(() => shutdown(browser));

/** A desktop page at ratio 2 (High draws at 2, Low at 1); the context keeps localStorage across reloads. */
async function open() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${devBase()}/?fullscreen=0`);
    await page.waitForFunction(() => window.game && window.game.rendering && window.game.ui, null, { timeout: 60000 });
    return { ctx, page, errors };
}

/** What is drawn at: the quality, the setting, the scene's ratio, the bloom, the ground and the shadows. */
const drawn = (page) => page.evaluate(() => {
    const r = window.game.rendering;
    return {
        quality: r.quality,
        setting: r.qualitySetting,
        ratio: r.renderer.getPixelRatio(),
        bloom: r.bloomPass.enabled,
        ground: window.game.groundMaterial.type,
        shadows: r.renderer.shadowMap.type, // three: 0 Basic, 1 PCF
        direct: r.direct, // Low draws straight to the screen
        // the hero's own light's shadow, set at a run's start (null in the menu)
        heroShadow: ['playing', 'paused'].includes(window.game.state) ? !!window.game.player?.visuals?.spotLight?.castShadow : null,
        lit: document.querySelector('#render-quality .btn.active, #render-quality [aria-checked="true"]')?.dataset.value ?? null,
    };
});

async function startRun(page) {
    await page.click('#start-btn');
    await page.waitForFunction(() => window.game.state === 'playing' && !window.game.warmingShaders, null, { timeout: 60000 });
}

/** The mid-run switch's warm-up done: the run no longer held. */
const settled = (page) => page.waitForFunction(() => !window.game.warmingShaders && !window.game.qualityHold, null, { timeout: 60000 });

async function pause(page) {
    await page.keyboard.press('Escape');
    // Quality is in the Settings dropdown: open it unless it already is
    await page.waitForSelector('#pause-modal:not(.hidden) .settings-toggle', { state: 'visible', timeout: 10000 });
    if (!(await page.isVisible('#render-quality'))) await page.click('#pause-modal .settings-toggle');
    await page.waitForSelector('#pause-modal:not(.hidden) #render-quality', { state: 'visible', timeout: 10000 });
}

/** Resumes: Esc closes the open Settings dropdown first, then the menu. */
async function resume(page) {
    if (await page.isVisible('#render-quality')) await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
}

/** Fills Auto's watch with 179 slow frames: the game loop's next frame makes the median slow. */
const slowFrames = (page) => page.evaluate(async () => {
    const g = window.game;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (!g.slowWatch) return 'no watch';
    g.slowWatch.times = Array(179).fill(66);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return 'filled';
});

test('Low from the pause menu: all of it at once, mid-run, kept after a reload', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        assert.deepEqual(await drawn(page), { quality: 'high', setting: 'auto', ratio: 2, bloom: true, ground: 'MeshStandardMaterial', shadows: 1, direct: false, heroShadow: null, lit: 'auto' });
        await startRun(page);
        await pause(page);
        const before = await page.evaluate(() => window.game.gameTime);
        await page.click('#render-quality [data-value="low"]');
        // now, mid-run: the ratio, the bloom, the ground, the shadows and the direct draw (a tablet Auto turned Low
        // mid-run kept High's ground and shadows and played at 15 fps)
        await settled(page);
        assert.deepEqual(await drawn(page), { quality: 'low', setting: 'low', ratio: 1, bloom: false, ground: 'MeshLambertMaterial', shadows: 0, direct: true, heroShadow: false, lit: 'low' });
        // and the run held still while the programs compiled, Resume played on from there
        await resume(page);
        await page.waitForFunction((t) => window.game.state === 'playing' && window.game.gameTime > t, before, { timeout: 10000 });
        assert.equal(await page.evaluate(() => window.game.lateShaders), 0, 'every new program compiled behind the loading screen');
        await pause(page);
        // the next run starts the same
        await page.click('#restart-pause-btn');
        await page.waitForFunction(() => window.game.state === 'playing' && !window.game.warmingShaders, null, { timeout: 60000 });
        assert.deepEqual(await drawn(page), { quality: 'low', setting: 'low', ratio: 1, bloom: false, ground: 'MeshLambertMaterial', shadows: 0, direct: true, heroShadow: false, lit: 'low' });
        // kept in this browser: a new load boots Low
        await page.reload();
        await page.waitForFunction(() => window.game && window.game.rendering && window.game.ui, null, { timeout: 60000 });
        assert.deepEqual(await drawn(page), { quality: 'low', setting: 'low', ratio: 1, bloom: false, ground: 'MeshLambertMaterial', shadows: 0, direct: true, heroShadow: null, lit: 'low' });
        // and back to High, the same way round
        await startRun(page);
        await pause(page);
        await page.click('#render-quality [data-value="high"]');
        await settled(page);
        assert.deepEqual(await drawn(page), { quality: 'high', setting: 'high', ratio: 2, bloom: true, ground: 'MeshStandardMaterial', shadows: 1, direct: false, heroShadow: true, lit: 'high' });
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('Auto turns Low when frames stay slow and remembers it; a fixed High never turns (canary)', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await startRun(page);
        assert.equal(await slowFrames(page), 'filled');
        await page.evaluate(() => { window.__SlowWatch = window.game.slowWatch.constructor; });
        await page.waitForFunction(() => window.game.rendering.quality === 'low', null, { timeout: 5000 });
        const auto = await drawn(page);
        assert.equal(auto.setting, 'auto', 'Auto stays the setting');
        assert.equal(auto.ratio, 1);
        assert.equal(auto.bloom, false);
        // all of Low, not only what changes without new programs
        await settled(page);
        const full = await drawn(page);
        assert.deepEqual([full.ground, full.shadows, full.direct, full.heroShadow], ['MeshLambertMaterial', 0, true, false]);
        assert.equal(await page.evaluate(() => localStorage.getItem('vh_quality')), 'low');

        // canary: the same slow frames under a fixed High change nothing
        await pause(page);
        await page.click('#render-quality [data-value="high"]');
        await resume(page);
        await page.waitForFunction(() => window.game.state === 'playing' && document.getElementById('pause-modal').classList.contains('hidden'), null, { timeout: 10000 });
        assert.equal((await drawn(page)).quality, 'high');
        await page.evaluate(() => { window.game.slowWatch = new window.__SlowWatch(); });
        assert.equal(await slowFrames(page), 'filled');
        await page.waitForTimeout(500);
        assert.equal((await drawn(page)).quality, 'high', 'High is the player’s: slow frames leave it');

        // back on Auto it goes back to what it found here: Low
        await pause(page);
        await page.click('#render-quality [data-value="auto"]');
        assert.equal((await drawn(page)).quality, 'low');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});
