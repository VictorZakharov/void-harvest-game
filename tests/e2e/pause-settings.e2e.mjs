// The pause menu's settings (FPS counter, quality, performance) on every screen: a dropdown under a Settings pill that
// matches the Sound pill (an upright tablet once showed "OFF" and "AUTO" squeezed beside the title to slivers).
// No control may be squeezed narrower than its own content, and the dropdown stays on screen. The canary squeezes
// the controls as before and the check must catch it.
//
//   npm run test:e2e -- pause-settings
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devBase, launch, shutdown } from './setup.mjs';

let browser;
test.before(async () => { browser = await launch(); });
test.after(() => shutdown(browser));

async function paused(width, height, ratio) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: ratio });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${devBase()}/?fullscreen=0`);
    await page.waitForFunction(() => window.game && window.game.ui, null, { timeout: 60000 });
    await page.click('#start-btn');
    await page.waitForFunction(() => window.game.state === 'playing' && !window.game.warmingShaders, null, { timeout: 60000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#pause-modal:not(.hidden)', { timeout: 10000 });
    await page.waitForTimeout(400);
    return { ctx, page, errors };
}

/** Controls narrower than their content, controls off screen, whether the settings are seen, the two pills' boxes. */
const measure = (page) => page.evaluate(() => {
    const header = document.querySelector('#pause-modal .pause-header');
    const controls = [...header.querySelectorAll('.pause-settings .seg-control')];
    return {
        squeezed: controls.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => `${e.id || e.className} ${e.clientWidth}/${e.scrollWidth}`),
        offScreen: controls.filter(e => {
            const r = e.getBoundingClientRect();
            return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight;
        }).length,
        shown: getComputedStyle(header.querySelector('.pause-settings')).visibility === 'visible',
        // the Settings pill matches Sound's: width, height and line (layout sizes, untouched by the menu's tilt)
        pills: [header.querySelector('.sound-split'), header.querySelector('.settings-split')].map(p => {
            const c = getComputedStyle(p);
            return { w: Math.round(parseFloat(c.width)), h: Math.round(parseFloat(c.height)), top: p.offsetParent ? p.offsetTop + p.offsetParent.offsetTop : null };
        }),
    };
});

for (const [w, h, r] of [[686, 1143, 1.75], [384, 832, 3], [360, 740, 3], [1280, 720, 1], [844, 390, 3], [1920, 1080, 1]]) {
    test(`pause settings at ${w}x${h}: a dropdown under the Settings pill, nothing squeezed`, { timeout: 120000 }, async () => {
        const { ctx, page, errors } = await paused(w, h, r);
        try {
            let m = await measure(page);
            assert.equal(m.shown, false, 'the dropdown starts closed');
            assert.deepEqual(m.pills[1], m.pills[0], 'the Settings pill matches the Sound pill');
            await page.click('#pause-modal .settings-toggle');
            await page.waitForTimeout(300);
            m = await measure(page);
            assert.ok(m.shown, 'the pill opens the settings');
            assert.deepEqual(m.squeezed, [], 'nothing squeezed in the dropdown');
            assert.equal(m.offScreen, 0, 'the dropdown on screen');
            // a choice in it works and leaves it open; Esc closes it, not the menu
            await page.click('#fps-counter-size .btn:nth-child(2)');
            assert.ok((await measure(page)).shown, 'a choice leaves the dropdown open');
            await page.keyboard.press('Escape');
            await page.waitForTimeout(300);
            assert.equal((await measure(page)).shown, false, 'Esc closes the dropdown');
            assert.ok(await page.evaluate(() => !document.getElementById('pause-modal').classList.contains('hidden')),
                'and the pause menu stays');
            assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
    });
}

test('a window resized from desktop to an upright tablet keeps the pills matched', { timeout: 120000 }, async () => {
    const { ctx, page, errors } = await paused(1280, 720, 1);
    try {
        await page.setViewportSize({ width: 686, height: 1143 });
        await page.waitForTimeout(400);
        const m = await measure(page);
        assert.deepEqual(m.pills[1], m.pills[0]);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('canary: the settings squeezed beside the title on the upright tablet, as before, are caught', { timeout: 120000 }, async () => {
    const { ctx, page } = await paused(686, 1143, 1.75);
    try {
        await page.evaluate(() => {
            const s = document.createElement('style');
            s.textContent = '#pause-modal .pause-header .pause-settings .seg-control { min-width: 0 !important; }';
            document.head.appendChild(s);
            // the old layout: the settings in the header row, beside the title, sharing its width
            const set = document.querySelector('#pause-modal .pause-settings');
            Object.assign(set.style, { position: 'static', visibility: 'visible', opacity: '1', transform: 'none', padding: '0', background: 'none', border: '0' });
            set.parentElement.style.minWidth = '0';
            set.parentElement.style.overflow = 'hidden';
        });
        await page.waitForTimeout(200);
        const m = await measure(page);
        assert.ok(m.squeezed.length > 0, `the squeezed controls are caught: ${JSON.stringify(m)}`);
    } finally { await ctx.close(); }
});
