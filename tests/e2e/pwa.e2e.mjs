// End-to-end: the installable app's "A new version is ready" toast (js/ui/Pwa.js) on the site's
// production build, served from a copy whose sw.js each test rewrites the way a deploy would.
//
//   npm run test:e2e -- pwa
//
// The page comes from the network first, so a load after a deploy already runs the new build while the
// old worker still serves it; the new worker then takes over. That must not ask for a reload. A page
// older than the worker that took over (its bundle not among that build's files) must.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { siteDir, launch, shutdown } from './setup.mjs';
import { startSite } from '../../server/site.mjs';

let dir;
let site;
let browser;
let base;

before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vh-pwa-'));
    cpSync(siteDir(), dir, { recursive: true });
    site = await startSite({ port: 0, publicDir: dir });
    base = `http://localhost:${site.port}`;
    browser = await launch();
}, { timeout: 60000 });

after(() => shutdown(browser, async () => {
    if (site) await site.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
}));

const T = { timeout: 120000 };
const SW = () => join(dir, 'sw.js');
const bundle = () => readdirSync(dir).find(f => /^game\.[0-9a-f]{8}\.js$/.test(f));

/** A deploy as the worker sees it: a new VERSION, and FILES changed by `files` */
function deploy(tag, files = (f) => f) {
    // (sw.js is minified: `VERSION="…",CACHE=…,FILES=[…]`)
    let src = readFileSync(SW(), 'utf8');
    const version = /VERSION\s*=\s*"([^"]+)"/;
    const list = /FILES\s*=\s*(\[[^\]]*\])/;
    assert.match(src, version, 'sw.js names its VERSION');
    assert.match(src, list, 'and its FILES');
    src = src.replace(version, (_, v) => `VERSION="${v.split('-')[0]}-${tag}"`);
    src = src.replace(list, (_, l) => `FILES=${JSON.stringify(files(JSON.parse(l)))}`);
    writeFileSync(SW(), src);
}

/** A fresh browser profile: loads the game, its first worker installed and in charge */
async function firstVisit() {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    // Counts the workers taking over this page (each load starts at 0)
    await context.addInitScript(() => {
        window.__takeovers = 0;
        navigator.serviceWorker?.addEventListener('controllerchange', () => { window.__takeovers++; });
    });
    const page = await context.newPage();
    await page.goto(`${base}/?fullscreen=0`);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
    return { context, page };
}

/** Reloads after a deploy; waits for the new worker to take over, and for the page to decide */
async function reloadAfterDeploy(page) {
    await page.reload();
    await page.waitForFunction(() => window.__takeovers > 0, null, { timeout: 30000 });
    await page.waitForTimeout(500); // (the toast is decided after the worker answers)
    return page.evaluate(() => !!document.getElementById('update-toast'));
}

test('pwa: the first visit asks for no reload', T, async () => {
    const { context, page } = await firstVisit();
    await page.waitForTimeout(500);
    const toast = await page.evaluate(() => !!document.getElementById('update-toast'));
    await context.close();
    assert.equal(toast, false);
});

test('pwa: loading the new version asks for no reload; a page older than the new worker\'s build does', T, async () => {
    const original = readFileSync(SW(), 'utf8');
    try {
        const { context, page } = await firstVisit();
        // A deploy whose build is the page this load just got (its bundle among the worker's files)
        deploy('b');
        const current = await reloadAfterDeploy(page);
        // A deploy whose build lacks this page's bundle: the page is older than the worker now in charge
        const game = bundle();
        deploy('c', (files) => files.filter(f => f !== game));
        const older = await reloadAfterDeploy(page);
        await context.close();
        assert.ok(game, 'the build has its game.<hash>.js');
        assert.equal(current, false, 'the page just loaded is the new version: no "new version is ready"');
        assert.equal(older, true, 'canary: a page older than the worker\'s build is told to reload');
    } finally {
        writeFileSync(SW(), original);
    }
});
