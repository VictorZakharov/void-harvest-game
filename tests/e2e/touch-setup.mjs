// What the phone, full screen and death screen files share: the dev build in headless Edge/Chrome,
// a phone (isMobile, hasTouch) driven with real touches (CDP), and a few judges.
import { before, after } from 'node:test';
import { devBase, launch, shutdown } from './setup.mjs';

export const BASE = devBase();
export const PHONE = { width: 844, height: 390 };
export const UPRIGHT = { width: 384, height: 832 };

/** The file's browser (live: set before the first test) */
export let browser;

before(async () => {
    browser = await launch();
}, { timeout: 240000 });

after(() => shutdown(browser));

/** A fresh game on a phone (or `viewport`), with touches by CDP. */
export async function phone(viewport = PHONE) {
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
export async function startRun(page) {
    await page.tap('#start-btn');
    await page.waitForFunction(() => window.game.state === 'playing' && window.game.player, null, { timeout: 60000 });
    await page.evaluate(() => { for (const p of window.game.players) p.armor = 1; });
    await page.waitForTimeout(500);
}

/** Every visible menu box: whether it lies inside the screen. */
const menuBoxes = (page) => page.evaluate(() => [...document.querySelectorAll('.modal:not(.hidden) > .modal-content')]
    .map((c) => {
        const r = c.getBoundingClientRect();
        return { id: c.parentElement.id, inside: r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, w: Math.round(r.width), h: Math.round(r.height) };
    }));

/**
 * The menu boxes once they have settled: each inside the screen, or 5 s gone by. A menu's rise-in
 * animation moves its box, and on a busy machine (tests side by side) it runs past a fixed wait.
 */
export async function menusOnScreen(page) {
    const t0 = Date.now();
    let boxes = await menuBoxes(page);
    while (boxes.some(m => !m.inside) && Date.now() - t0 < 5000) {
        await page.waitForTimeout(100);
        boxes = await menuBoxes(page);
    }
    return boxes;
}

/** How far the player moves while the left thumb holds the move stick right. */
export async function moveStickTravel(page, touch) {
    const x0 = await page.evaluate(() => window.game.player.x);
    const y = PHONE.height - 100;
    await touch('touchStart', [[150, y, 1]]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [[150 + i * 10, y, 1]]); await page.waitForTimeout(16); }
    await page.waitForTimeout(800);
    await touch('touchEnd', []);
    return (await page.evaluate(() => window.game.player.x)) - x0;
}
