// What every e2e file shares: the builds and servers tests/e2e/run.mjs made for this run, and the browser.
//
// run.mjs builds the game once (dev, Cassette and the site's production build), serves the first two
// itself and runs the *.e2e.mjs files side by side, each in its own process with its own browser. A file
// learns where from the environment it sets; run alone with `node --test`, a file has none, and says so.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HARNESS = join(ROOT, 'tests', 'e2e', 'harness.browser.js');

function need(name) {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is unset: run e2e files through tests/e2e/run.mjs ` +
        '(npm run test:e2e, or npm run test:e2e -- touch for one file)');
    return v;
}

/** The dev build's origin (LocalRooms co-op between frames), e.g. http://localhost:51234 */
export const devBase = () => need('E2E_BASE');
/** The Cassette build's origin (development mode, `--env cassette`) */
export const cassetteBase = () => need('E2E_CASSETTE_BASE');
/** The folder of the site's production build (`npm run build`), for a relay of the file's own to serve */
export const siteDir = () => need('E2E_SITE_DIR');

/** Headless Edge (E2E_BROWSER=chrome for Chrome), muted. */
export const launch = () => chromium.launch({
    channel: process.env.E2E_BROWSER || 'msedge',
    headless: true,
    args: ['--mute-audio']
});

/** Closes the browser without waiting long on it, and makes sure nothing left keeps the process open. */
export async function shutdown(browser, also) {
    try {
        // A page's worker can hold close() up: never wait on it for long
        if (browser) await Promise.race([browser.close(), new Promise(r => setTimeout(r, 10000))]);
    } finally {
        if (also) await also();
        // Whatever is left (a browser that would not close) must not keep the run open
        setTimeout(() => process.exit(process.exitCode || 0), 15000).unref();
    }
}
