// What the online co-op files (coop-*.e2e.mjs) share: real games (the dev build) in iframes of one
// headless Edge/Chrome page, linked by LocalRooms, stepped together on a fake clock
// (harness.browser.js). Every test starts fresh games. Importing this sets up the file's page.
//
// The co-op tests are split into files only so tests/e2e/run.mjs can run them side by side.
import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { devBase, launch, shutdown, HARNESS } from './setup.mjs';

let browser;
let page;

before(async () => {
    browser = await launch();
    page = await browser.newPage({ viewport: { width: 1300, height: 820 }, bypassCSP: true });
    page.setDefaultTimeout(180000);
    await page.goto(`${devBase()}/__e2e`); // a blank page on the game's origin
    await page.addScriptTag({ path: HARNESS });
}, { timeout: 240000 });

after(() => shutdown(browser));

/** Runs `fn` in the test page (where `H` is the harness). */
export const run = (fn, arg) => page.evaluate(fn, arg);

/** Fresh games for `names`, in one room, the run started. */
export async function party(names, query = '') {
    await run(async ([n, q]) => { await H.open(n, q); await H.lobby(); await H.start(); }, [names, query]);
}

export async function noErrors() {
    const errors = await run(() => H.errors);
    assert.deepEqual(errors, [], 'no errors in any game');
}

export const T = { timeout: 300000 };
