// Full screen end to end (js/ui/AutoFullScreen.js): the dev build in headless Edge/Chrome, on a phone
// and on a desktop, with the page's full screen stood in for (a headless browser refuses it).
//
//   npm run test:e2e -- touch fullscreen death-screen   (E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, BASE, PHONE, startRun } from './touch-setup.mjs';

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
        // Esc can't be locked here (as in Firefox or on a phone), so the browser leaves on Esc and the
        // page never sees the key. Headless Edge grants the lock, and leaving would then read as Esc
        // held, which rightly doesn't pause: the run only paused later for other reasons (about 20 s).
        await page.evaluate(() => { navigator.keyboard.lock = () => Promise.reject(new DOMException('no lock', 'NotSupportedError')); });
        await page.keyboard.press('Escape');
        assert.deepEqual(await page.evaluate(() => window.__fs), [], 'Esc is no gesture to enter');
        await page.click('#start-btn');
        await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 60000 });
        assert.deepEqual(await page.evaluate(() => window.__fs), ['in:pointerdown'], 'asked on the press');
        await page.waitForTimeout(500);
        await page.evaluate(() => window.__browserLeaves());
        await page.waitForFunction(() => window.game.state === 'paused', null, { timeout: 10000 });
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
