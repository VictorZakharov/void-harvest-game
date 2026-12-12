// What the Cassette files (cassette*.e2e.mjs) share: the Cassette build in headless Edge/Chrome, with
// Cassette's SDK swapped for a stand-in that answers like the real one and records every call.
// The real SDK answers null outside Cassette's frame, so only an uploaded build exercises it live.
import { before, after } from 'node:test';
import { cassetteBase, launch, shutdown } from './setup.mjs';

const BASE = cassetteBase();

// Shaped after https://cassette.gg/agents/runtime-sdk.md: submit/unlock answer null when signed out
// (window.__fake.offline makes them refuse while signed in), a board keeps each player's best.
const FAKE_SDK = `(() => {
    const calls = [];
    const fake = window.__fake = { calls, offline: false, player: null, boards: {}, unlocked: {}, bug: null, listeners: [] };
    try { const s = JSON.parse(sessionStorage.getItem('fake-player') || 'null'); if (s) fake.player = s; } catch {}
    const others = [{ id: 'p-aaaa1111', username: 'ace' }, { id: 'p-bbbb2222', username: null }];
    const seed = { 'kills-solo': [[others[0], 700], [others[1], 300]] };
    const rows = (id) => {
        const list = [...(seed[id] || []).map(([player, score]) => ({ player, score }))];
        for (const [pid, score] of Object.entries(fake.boards[id] || {})) list.push({ player: { id: pid, username: 'me' }, score });
        list.sort((a, b) => b.score - a.score);
        return list.map((e, i) => ({ rank: i + 1, player: e.player, score: e.score, at: '2026-12-06T00:00:00Z' }));
    };
    const client = {
        get player() { return fake.player; },
        on(ev, fn) { if (ev === 'player') fake.listeners.push(fn); },
        async signIn() {
            calls.push(['signIn']);
            fake.player = { id: 'p-me000042', username: 'me' };
            fake.listeners.forEach(fn => fn(fake.player));
            return fake.player;
        },
        leaderboards: {
            async submit(id, score, meta) {
                calls.push(['submit', id, score, meta]);
                if (!fake.player || fake.offline) return null;
                const b = fake.boards[id] = fake.boards[id] || {};
                b[fake.player.id] = Math.max(b[fake.player.id] || 0, score);
                const r = rows(id).find(e => e.player.id === fake.player.id);
                return { best: r.score, rank: r.rank };
            },
            async top(id, n = 10) { calls.push(['top', id]); return rows(id).slice(0, n); },
            async around(id, n = 10) { return fake.player ? rows(id).filter(e => e.player.id === fake.player.id) : []; },
        },
        achievements: {
            async unlock(id) {
                calls.push(['unlock', id]);
                if (!fake.player || fake.offline) return null;
                const isNew = !fake.unlocked[id];
                fake.unlocked[id] = true;
                return { unlocked: true, new: isNew };
            },
            async list() { return Object.keys(fake.unlocked).map(id => ({ id, unlockedAt: '2026-12-12T00:00:00Z' })); },
        },
    };
    // Rooms only when a test asks (sessionStorage 'fake-rooms'): a join records its code and finds no room
    if (sessionStorage.getItem('fake-rooms')) {
        client.rooms = {
            available: true, username: null, invited: null,
            async create() { throw Object.assign(new Error('no'), { code: 'unavailable' }); },
            async quickMatch() { throw Object.assign(new Error('no'), { code: 'unavailable' }); },
            async join(code) { calls.push(['join', code]); throw Object.assign(new Error('no'), { code: 'not_found' }); },
        };
    }
    window.Cassette = {
        ready: Promise.resolve(client),
        init: async () => client,
        started() { calls.push(['started']); },
        track(name, props) { calls.push(['track', name, props]); },
        section(name) { calls.push(['section', name]); },
        onBugReport(fn) { fake.bug = fn; },
    };
})();`;

let browser;

before(async () => {
    browser = await launch();
}, { timeout: 240000 });

after(() => shutdown(browser));


/**
 * A fresh page of the Cassette build; `signedIn` sets who the stand-in says is playing.
 * Playwright's browser says navigator.webdriver is true, which makes the game name its one section `auto`
 * (js/cassette/CassetteProgress.js). So a page is a player's, with webdriver false, unless it asks to be
 * `automated`: the tests of the section names above then see the names a player's Cassette gets.
 */
export async function open({ signedIn = true, rooms = false, automated = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    await ctx.route('https://cassette.gg/**', (route) => route.request().url().endsWith('/sdk/v2-shim.js')
        ? route.fulfill({ contentType: 'text/javascript', body: FAKE_SDK })
        : route.abort());
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    if (!automated) await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    if (rooms) await page.addInitScript(() => sessionStorage.setItem('fake-rooms', '1'));
    if (signedIn) await page.addInitScript(() => sessionStorage.setItem('fake-player', JSON.stringify({ id: 'p-me000042', username: 'me' })));
    await page.goto(`${BASE}/?fullscreen=0`);
    await page.waitForFunction(() => window.game && window.game.cassette && window.game.ui, null, { timeout: 90000 });
    return { ctx, page, errors };
}

export const calls = (page, kind) => page.evaluate((k) => window.__fake.calls.filter(c => c[0] === k), kind);

/** A solo run from the start screen, then the given wave; `end` closes it as a death or a win. */
export async function playRun(page, { wave = 1, kills = 0, seconds = 30, end = 'death', custom = false, started = false } = {}) {
    if (started) {
        // Play Again already began it
    } else if (custom) {
        await page.evaluate(() => { window.game.customBiome = 'snow'; window.game.isMultiplayer = false; window.game.start(); });
    } else {
        await page.click('#start-btn');
    }
    await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 30000 });
    await page.evaluate(async ({ wave, kills, seconds }) => {
        const g = window.game;
        g.wave = wave;
        g.kills = kills;
        g.gameTime = seconds * 60;
        g.cassette.tick();
        await new Promise(r => setTimeout(r, 100));
    }, { wave, kills, seconds });
    if (end) {
        await page.evaluate((end) => end === 'win' ? window.game.sessionManager.win() : window.game.sessionManager.gameOver(), end);
        if (!custom) await page.waitForFunction(() => window.game.cassette.lastResult && !window.game.cassette.lastResult.loading,
            null, { timeout: 15000 });
    }
}
