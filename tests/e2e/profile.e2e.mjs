// The pause menu's Profile this spot (js/ui/SpotProfiler.js) end to end in the dev build: it runs from the menu
// with the menu hidden, takes each part out without compiling a shader, puts everything back, and shows a report
// naming every part; Esc stops it with everything back too. Online the button is off.
//
//   npm run test:e2e -- profile         (E2E_BROWSER=chrome for Chrome)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devBase, launch, shutdown } from './setup.mjs';

let browser;
test.before(async () => { browser = await launch(); });
test.after(() => shutdown(browser));

async function open() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${devBase()}/?fullscreen=0`);
    await page.waitForFunction(() => window.game && window.game.rendering && window.game.ui, null, { timeout: 60000 });
    await page.click('#start-btn');
    await page.waitForFunction(() => window.game.state === 'playing' && !window.game.warmingShaders, null, { timeout: 60000 });
    // a few foes in view and nobody levelling up mid-profile
    await page.evaluate(() => { window.game.player.xpToLevel = 1e9; window.game.player.takeDamage = () => false; });
    await page.waitForTimeout(3000);
    await page.keyboard.press('Escape');
    // the button is in the Settings dropdown
    await page.waitForSelector('#pause-modal:not(.hidden) .settings-toggle', { state: 'visible', timeout: 10000 });
    await page.click('#pause-modal .settings-toggle');
    await page.waitForSelector('#pause-modal:not(.hidden) #profile-spot-btn', { state: 'visible', timeout: 10000 });
    return { ctx, page, errors };
}

/** What a profile must leave as it found it. */
const restored = (page) => page.evaluate(() => {
    const r = window.game.rendering;
    return {
        autoUpdate: r.renderer.shadowMap.autoUpdate,
        ratio: r.renderer.getPixelRatio(),
        skip: !!r.profileSkip,
        hide: !!r.profileHide,
        hud: document.body.classList.contains('profiling-no-hud'),
        state: window.game.state,
    };
});

test('Profile this spot: every part timed without a shader compiled, a report naming each, all put back', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        const before = await restored(page);
        const programs = await page.evaluate(() => window.game.rendering.renderer.info.programs.length);
        await page.click('#profile-spot-btn');
        // running: the menu hidden, the card up
        await page.waitForSelector('#profile-card:not(.hidden):not(.done)', { timeout: 5000 });
        assert.ok(await page.evaluate(() => document.getElementById('pause-modal').classList.contains('hidden')));
        await page.waitForSelector('#profile-card.done .profile-report', { state: 'visible', timeout: 120000 });
        const report = await page.textContent('#profile-card .profile-report');
        for (const label of ['Shadow maps', 'Ground', 'Props and grass', 'Enemies', 'Heroes', 'Shots, pickups', 'Weather',
            'Everything else', 'Half the pixels', 'The HUD', 'Nothing drawn', 'The pause menu shown']) {
            assert.ok(report.includes(label), `the report names ${label}:\n${report}`);
        }
        assert.match(report, /Frame here \d+\.\d ms/);
        assert.doesNotMatch(report, /only \d+ frames/, 'every step had its frames');
        // what each scene part hid: the ground, the hero and the rest are always in view
        const hid = await page.evaluate(() => window.game.spotProfiler.hid);
        for (const id of ['ground', 'heroes', 'rest']) assert.ok(hid[id] > 0, `${id} hid ${hid[id]}`);
        // no program made: every part was taken out without a compile
        assert.equal(await page.evaluate(() => window.game.rendering.renderer.info.programs.length), programs);
        assert.deepEqual(await restored(page), before);
        // Back: the pause menu again
        await page.click('#profile-card .profile-back');
        await page.waitForSelector('#pause-modal:not(.hidden)', { timeout: 5000 });
        assert.ok(await page.evaluate(() => document.getElementById('profile-card').classList.contains('hidden')));
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('Esc stops a profile mid-way with everything put back (canary: the half-pixels step left in place is caught)', { timeout: 120000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        const before = await restored(page);
        await page.click('#profile-spot-btn');
        // stop it in the half-pixels step, the one that changes the most
        await page.waitForFunction(() => window.game.spotProfiler.steps[window.game.spotProfiler.index] === 'half', null, { timeout: 90000 });
        assert.notEqual((await restored(page)).ratio, before.ratio, 'canary: the step is in effect');
        await page.keyboard.press('Escape');
        await page.waitForSelector('#pause-modal:not(.hidden)', { timeout: 5000 });
        assert.equal(await page.evaluate(() => window.game.spotProfiler.active), false);
        assert.deepEqual(await restored(page), before);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});
