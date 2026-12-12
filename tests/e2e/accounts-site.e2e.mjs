// The site's sign-in for trophies, end to end: the site's build served by the game's own server (server/relay.mjs
// with server/accounts.mjs, a fresh database) and a stand-in Dokci on another port that signs the visitor in at once,
// with a token signed as Dokci signs them. One browser signs in and its trophies go to the account; a second browser
// (another device) signs in and gets them; a trophy the server never got, earned before the session ended unseen,
// is sent when the account is back; the browser's own trophies survive an account's sign-in and sign-out; a failed
// sign-in in words. Canaries: a new browser holds nothing; the account's trophies never become the browser's.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { siteDir, launch, shutdown, ROOT } from './setup.mjs';
import { startRelay } from '../../server/relay.mjs';
import { createAccounts } from '../../server/accounts.mjs';

const IDS = JSON.parse(readFileSync(`${ROOT}/js/cassette/progress.json`, 'utf8')).achievements.map((a) => a.id);
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

let browser, dokci, dokciUrl, game, base, accounts;
/** Who the stand-in Dokci signs in next. */
let who = { sub: 'google-42', email: 'player@example.com' };

before(async () => {
    // Dokci's two routes: the sign-in (straight back, signed in) and its keys
    dokci = createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname === '/api/v1/app-sign-in/keys') {
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
            return;
        }
        const back = new URL(url.searchParams.get('return_to'));
        const now = Math.floor(Date.now() / 1000);
        const head = b64({ alg: 'ES256', typ: 'dokci-sign-in+jwt', kid: 'k1' });
        const body = b64({ iss: dokciUrl, aud: back.origin, nonce: url.searchParams.get('state'), sub: who.sub,
            email: who.email, email_verified: true, idp: 'google', iat: now, exp: now + 120, jti: randomUUID() });
        const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
        back.searchParams.set('dokci_sign_in', `${head}.${body}.${sig}`);
        back.searchParams.set('state', url.searchParams.get('state'));
        res.writeHead(302, { Location: back.href }).end();
    });
    await new Promise((r) => dokci.listen(0, 'localhost', r));
    dokciUrl = `http://localhost:${dokci.address().port}`;
    accounts = createAccounts({ SIGN_IN_ORIGIN: dokciUrl, SIGN_IN_ALLOW_HTTP: '1', DATA_DIR: ':memory:', HOSTS: 'localhost' }, IDS);
    game = await startRelay({ port: 0, publicDir: siteDir(), accounts });
    base = `http://localhost:${game.port}`; // localhost: a secure context, so the __Host- cookies hold over http
    browser = await launch();
}, { timeout: 240000 });

test('signed in, with the server not answering: trophies wait in the account\'s copy and go when it answers', { timeout: 120000 }, async () => {
    const one = await device();
    const before = who;
    who = { sub: 'google-99', email: 'third@example.com' }; // an account of its own: the tests share one server
    try {
        await openList(one.page);
        await one.page.click('#trophies-signin-btn');
        await one.page.waitForFunction(() => /Signed in as/.test(document.getElementById('trophies-signin')?.textContent || ''), null, { timeout: 30000 });
        await one.page.route('**/api/trophies', (r) => r.abort());
        await one.page.reload();
        await one.page.waitForFunction(() => window.game && window.game.cassette && window.game.cassette.account.state.offline, null, { timeout: 20000 });
        await one.page.evaluate(() => window.game.cassette.unlock('win-plains'));
        const own = await one.page.evaluate(() => JSON.parse(localStorage.getItem('vh_trophies') || '{}'));
        assert.equal(own['win-plains'], undefined, 'canary: not the browser\'s own (the next person would get it)');
        await openList(one.page);
        await one.page.waitForFunction(() => /offline/.test(document.getElementById('trophies-signin')?.textContent || ''));
        assert.match(await one.page.textContent('#trophies-list'), /Plainswalker[\s\S]{0,120}Dec/, 'the screen lists the account\'s, offline too');
        await one.page.unroute('**/api/trophies');
        await one.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // back to the front
        await one.page.waitForFunction(async () => !!(await (await fetch('/api/trophies')).json()).held['win-plains'], null, { timeout: 20000 });
        // a host with accounts turned off: not "offline", the browser alone
        await one.page.route('**/api/trophies', (r) => r.fulfill({ contentType: 'application/json', body: '{"signIn":false}' }));
        await one.page.reload();
        await one.page.waitForFunction(() => window.game && window.game.cassette);
        await one.page.evaluate(() => window.game.cassette.account.ready);
        const st = await one.page.evaluate(() => ({ ...window.game.cassette.account.state }));
        assert.deepEqual([st.available, st.signedIn, st.offline], [false, false, false]);
        await one.page.unroute('**/api/trophies');
        assert.deepEqual(one.errors, []);
    } finally { who = before; await one.ctx.close(); }
});

test('a server that never answers holds the game back a few seconds at most: trophies are kept', { timeout: 120000 }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
    try {
        await ctx.route('**/api/trophies', () => {}); // never answered
        const page = await ctx.newPage();
        await page.goto(`${base}/?fullscreen=0`);
        await page.waitForFunction(() => window.game && window.game.cassette);
        const took = await page.evaluate(async () => {
            const t = performance.now();
            await window.game.cassette.unlock('first-run');
            return performance.now() - t;
        });
        assert.ok(took < 10000, `unlocked in ${Math.round(took)} ms`);
        assert.ok(JSON.parse(await page.evaluate(() => localStorage.getItem('vh_trophies')))['first-run'], 'kept in this browser');
    } finally { await ctx.close(); }
});

after(() => shutdown(browser, async () => { await game.close(); accounts.close(); dokci.close(); }));

async function device() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}/?fullscreen=0`);
    await page.waitForFunction(() => window.game && window.game.state === 'start' && window.game.cassette);
    return { ctx, page, errors };
}

const accountRow = (page) => page.textContent('#trophies-signin');
const summary = (page) => page.textContent('#trophies-summary');
async function openList(page) {
    if (!(await page.isVisible('#trophies-modal'))) await page.click('#trophies-btn');
    await page.waitForSelector('.tr-row:not(.tr-skeleton)');
}

test('sign in keeps the trophies on the account; another device signs in and has them; sign out', { timeout: 180000 }, async () => {
    const one = await device();
    try {
        await one.page.evaluate(() => localStorage.setItem('vh_trophies', JSON.stringify({ 'wave-3': '2026-12-08T10:00:00.000Z' })));
        await one.page.reload();
        await one.page.waitForFunction(() => window.game && window.game.cassette);
        await openList(one.page);
        assert.match(await accountRow(one.page), /Sign in with Google to keep trophies on every device/);
        assert.match(await summary(one.page), /1 of \d+ earned/);

        await one.page.click('#trophies-signin-btn');
        // Dokci and back: the screen opens again, signed in, the address clean
        await one.page.waitForFunction(() => /Signed in as player@example.com/.test(document.getElementById('trophies-signin')?.textContent || ''), null, { timeout: 30000 });
        assert.ok(await one.page.isVisible('#trophies-modal'), 'back on the Trophies screen');
        assert.doesNotMatch(one.page.url(), /dokci_sign_in|trophies=1|state=/);
        const held = await one.page.evaluate(async () => (await (await fetch('/api/trophies')).json()).held);
        assert.deepEqual(Object.keys(held), ['wave-3'], "the browser's trophy went to the account");
        assert.match(await one.page.textContent('#trophies-list'), /of players/, 'the server counts holders');
        assert.deepEqual(one.errors, []);
    } finally { await one.ctx.close(); }

    const two = await device();
    const earned = (n) => two.page.waitForFunction((k) => new RegExp(`^\\s*${k} of \\d+ earned`, 'i').test(document.getElementById('trophies-summary')?.textContent || ''), n);
    const onServer = () => two.page.evaluate(async () => (await (await fetch('/api/trophies')).json()).held);
    const signInHere = async () => {
        await two.page.click('#trophies-signin-btn');
        await two.page.waitForFunction(() => /Signed in as/.test(document.getElementById('trophies-signin')?.textContent || ''), null, { timeout: 30000 });
    };
    const reopen = async () => { await two.page.reload(); await two.page.waitForFunction(() => window.game && window.game.cassette); await openList(two.page); };
    try {
        await openList(two.page);
        assert.match(await summary(two.page), /0 of \d+ earned/, 'canary: a new browser holds nothing while signed out');
        await signInHere();
        await earned(1);
        assert.match(await two.page.textContent('#trophies-list'), /Dec 8/, 'the day it was first earned');

        // earned signed in while the server can't take it, then the session ends unseen (cookies cleared)
        await two.page.route('**/api/trophies', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
        const refused = two.page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/trophies'));
        await two.page.evaluate(() => window.game.cassette.unlock('kills-100'));
        await refused;
        await two.page.unroute('**/api/trophies');
        assert.equal((await onServer())['kills-100'], undefined, 'the server never got it');
        await two.ctx.clearCookies();
        await reopen();
        await earned(0); // signed out: this browser's own, not the account's
        assert.equal(await two.page.evaluate(() => localStorage.getItem('vh_trophies')), null, 'nothing of the account\'s became the browser\'s');
        // back in: the trophy the server never got is sent now, not lost
        await signInHere();
        await earned(2);
        assert.ok((await onServer())['kills-100'], 'sent again when the account came back');

        // a player's own trophies here (earned signed out) survive another account's sign-in and sign-out
        await two.page.click('#trophies-signin-btn'); // Sign out
        await two.page.waitForFunction(() => /Sign in with Google/.test(document.getElementById('trophies-signin')?.textContent || ''));
        assert.equal((await two.page.evaluate(async () => (await (await fetch('/api/trophies')).json()).signedIn)), false);
        await earned(0);
        await two.page.evaluate(() => window.game.cassette.unlock('first-run'));
        await reopen();
        await earned(1);
        await signInHere(); // signing in adds this browser's own to the account
        await earned(3);
        await two.page.click('#trophies-signin-btn');
        await two.page.waitForFunction(() => /Sign in with Google/.test(document.getElementById('trophies-signin')?.textContent || ''));
        await earned(1);
        assert.deepEqual(Object.keys(JSON.parse(await two.page.evaluate(() => localStorage.getItem('vh_trophies')))), ['first-run'], 'still this browser\'s own');

        // A earns one the server can't take and signs out; B signs in here: B never sees it, and it isn't lost
        await signInHere();
        await two.page.route('**/api/trophies', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
        const blocked = two.page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/trophies'));
        await two.page.evaluate(() => window.game.cassette.unlock('wave-10'));
        await blocked;
        await two.page.unroute('**/api/trophies');
        await two.page.click('#trophies-signin-btn'); // Sign out
        await two.page.waitForFunction(() => /Sign in with Google/.test(document.getElementById('trophies-signin')?.textContent || ''));
        who = { sub: 'google-77', email: 'other@example.com' };
        await signInHere();
        await earned(1); // B: only this browser's own, which signing in added
        assert.equal((await onServer())['wave-10'], undefined, 'B never gets A\'s trophy');
        assert.doesNotMatch(await two.page.textContent('#trophies-list'), /Holding the Line[\s\S]{0,80}Dec/, 'nor sees it');

        // a tab left open as A follows the other tab: signed out there and B signed in, it shows B, not A
        who = { sub: 'google-42', email: 'player@example.com' };
        await two.page.click('#trophies-signin-btn'); // B signs out
        await two.page.waitForFunction(() => /Sign in with Google/.test(document.getElementById('trophies-signin')?.textContent || ''));
        await signInHere(); // A again: the trophy B never saw reaches A's account now
        await two.page.waitForFunction(async () => !!(await (await fetch('/api/trophies')).json()).held['wave-10']);
        const stale = await two.ctx.newPage();
        await stale.goto(`${base}/?fullscreen=0`);
        await stale.waitForFunction(() => window.game && window.game.cassette && window.game.cassette.account.state.signedIn);
        await two.page.click('#trophies-signin-btn'); // A signs out in the first tab
        await two.page.waitForFunction(() => /Sign in with Google/.test(document.getElementById('trophies-signin')?.textContent || ''));
        who = { sub: 'google-77', email: 'other@example.com' };
        await signInHere(); // and B signs in there
        await stale.waitForFunction(() => window.game.cassette.account.state.email === 'other@example.com');
        const copies = JSON.parse(await stale.evaluate(() => localStorage.getItem('vh_trophies_accounts')));
        assert.equal(Object.keys(copies).length, 2, 'each account its own copy');
        await stale.close();
        who = { sub: 'google-42', email: 'player@example.com' };
        await two.page.click('#trophies-signin-btn'); // B signs out: sign-in errors show signed out
        await two.page.waitForFunction(() => /Sign in with Google/.test(document.getElementById('trophies-signin')?.textContent || ''));

        // a failed sign-in, through the real callback: Dokci's code comes back and is shown in words
        await two.page.goto(`${base}/auth/dokci?next=${encodeURIComponent('/?fullscreen=0&trophies=1')}&dokci_sign_in_error=access_denied&state=x`);
        await two.page.waitForFunction(() => /You cancelled the sign-in/.test(document.getElementById('trophies-signin')?.textContent || ''));
        // canary: text in the address is never shown as it is
        await two.page.goto(`${base}/?fullscreen=0&trophies=1&signin_error=%3Cb%3Eanything%20at%20all`);
        await two.page.waitForFunction(() => /Sign-in did not finish/.test(document.getElementById('trophies-signin')?.textContent || ''));
        assert.doesNotMatch(await accountRow(two.page), /anything at all/);
        assert.doesNotMatch(two.page.url(), /signin_error/, 'the address is cleaned');
        assert.deepEqual(two.errors, []);
    } finally { await two.ctx.close(); }
});
