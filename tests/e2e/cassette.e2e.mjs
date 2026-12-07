// Cassette's boards, trophies, events, sections and bug-report state end to end
// (js/cassette/CassetteProgress.js): the Cassette build on the dev server in headless Edge/Chrome,
// with Cassette's SDK swapped for a stand-in that answers like the real one and records every call.
//
//   npm run test:e2e                       (Edge; E2E_BROWSER=chrome for Chrome)
//
// The real SDK answers null outside Cassette's frame, so only an uploaded build exercises it live.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.E2E_CASSETTE_PORT || 3125);
const BASE = `http://localhost:${PORT}`;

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
            async list() { return []; },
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

let server;
let browser;

async function startServer() {
    const cli = join(ROOT, 'node_modules', 'webpack-cli', 'bin', 'cli.js');
    server = spawn(process.execPath, [cli, 'serve', '--mode', 'development', '--env', 'cassette', '--port', String(PORT),
        '--no-open', '--no-hot', '--no-live-reload'],
        { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    let log = '';
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`dev server did not compile in 120 s:\n${log.slice(-2000)}`)), 120000);
        const onData = (d) => {
            log += d.toString().replace(/\x1b\[[0-9;]*m/g, '');
            if (/compiled successfully/.test(log)) { clearTimeout(timer); resolve(); }
            if (/compiled with \d+ errors?|EADDRINUSE/.test(log)) { clearTimeout(timer); reject(new Error(log.slice(-2000))); }
        };
        server.stdout.on('data', onData);
        server.stderr.on('data', onData);
        server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`dev server exited (${code}):\n${log.slice(-2000)}`)); });
    });
}

before(async () => {
    await startServer();
    browser = await chromium.launch({ channel: process.env.E2E_BROWSER || 'msedge', headless: true, args: ['--mute-audio'] });
}, { timeout: 240000 });

after(async () => {
    try {
        if (browser) await Promise.race([browser.close(), new Promise(r => setTimeout(r, 10000))]);
    } finally {
        if (server) {
            server.kill();
            if (process.platform === 'win32') spawn('taskkill', ['/PID', String(server.pid), '/T', '/F']);
        }
        setTimeout(() => process.exit(process.exitCode || 0), 15000).unref();
    }
});

/**
 * A fresh page of the Cassette build; `signedIn` sets who the stand-in says is playing.
 * Playwright's browser says navigator.webdriver is true, which makes the game name its one section `auto`
 * (js/cassette/CassetteProgress.js). So a page is a player's, with webdriver false, unless it asks to be
 * `automated`: the tests of the section names above then see the names a player's Cassette gets.
 */
async function open({ signedIn = true, rooms = false, automated = false } = {}) {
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

const calls = (page, kind) => page.evaluate((k) => window.__fake.calls.filter(c => c[0] === k), kind);

/** A solo run from the start screen, then the given wave; `end` closes it as a death or a win. */
async function playRun(page, { wave = 1, kills = 0, seconds = 30, end = 'death', custom = false, started = false } = {}) {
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

test('a solo run names its sections, tracks its start, earns trophies mid-run with a toast', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        assert.equal(await page.evaluate(() => navigator.webdriver), false, 'this page plays as a person\'s browser');
        await page.waitForFunction(() => window.__fake.calls.some(c => c[0] === 'section'), null, { timeout: 10000 });
        assert.deepEqual((await calls(page, 'section')).map(c => c[1]), ['menu'], 'the menu, named once');
        await playRun(page, { wave: 10, end: null });
        const sections = (await calls(page, 'section')).map(c => c[1]);
        assert.ok(sections.includes('solo.wave-10'), sections.join());
        assert.ok(!sections.includes('auto'), `a player's run is never marked auto: ${sections.join()}`);
        const start = (await calls(page, 'track')).find(c => c[1] === 'run_start');
        assert.ok(start && start[2].mode === 'solo' && start[2].custom === false, JSON.stringify(start));
        const unlocks = (await calls(page, 'unlock')).map(c => c[1]);
        assert.deepEqual(unlocks.sort(), ['untouchable', 'wave-10'], 'wave 10 with no hit taken');
        await page.waitForSelector('#trophy-toast.show', { timeout: 5000 });
        assert.match(await page.textContent('#trophy-toast'), /Holding the Line|Untouchable/);
        // The bug key's report carries the run
        const bug = await page.evaluate(() => window.__fake.bug());
        assert.equal(bug.wave, 10);
        assert.equal(bug.mode, 'solo');
        assert.equal(bug.state, 'playing');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('an automated browser reports the one section `auto`, from the menu to the game over, and keeps it', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open({ automated: true });
    try {
        assert.equal(await page.evaluate(() => navigator.webdriver), true, 'a script drives this page');
        await page.waitForFunction(() => window.__fake.calls.some(c => c[0] === 'section'), null, { timeout: 10000 });
        const sections = async () => (await calls(page, 'section')).map(c => c[1]);
        assert.deepEqual(await sections(), ['auto'], 'the menu is auto, told once');
        await playRun(page, { wave: 1, end: null });
        for (const wave of [5, 10, 25]) {
            await page.evaluate((w) => { window.game.wave = w; window.game.cassette.tick(); }, wave);
        }
        assert.deepEqual(await sections(), ['auto'], 'no wave name reaches Cassette, and auto is not told again');
        await page.evaluate(() => window.game.sessionManager.gameOver());
        await page.waitForFunction(() => window.game.cassette.lastResult && !window.game.cassette.lastResult.loading,
            null, { timeout: 15000 });
        await page.evaluate(() => window.game.cassette.tick());
        assert.notEqual(await page.evaluate(() => window.game.state), 'playing', 'the run is over');
        assert.deepEqual(await sections(), ['auto'], 'the game over, which a player\'s Cassette reads as the menu, is auto too');
        // A second run in the same session stays auto
        await page.click('#restart-btn');
        await playRun(page, { wave: 3, seconds: 20, started: true });
        assert.deepEqual(await sections(), ['auto'], 'the next run too');
        // It marks the session and nothing else: the run still posts and earns
        const submits = (await calls(page, 'submit')).map(c => c[1]);
        assert.ok(submits.includes('kills-solo') && submits.includes('survival'), submits.join());
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

for (const automated of [false, true]) {
    test(`local co-op: ${automated ? 'an automated browser reports auto' : 'a player gets coop.wave-N'}`, { timeout: 180000 }, async () => {
        const { ctx, page, errors } = await open({ automated });
        try {
            await page.click('#multiplayer-btn');
            await page.click('#lobby-modal #start-coop-btn');
            await page.waitForFunction(() => window.game.state === 'playing' && window.game.players.length === 2, null, { timeout: 30000 });
            await page.evaluate(() => { window.game.wave = 6; window.game.cassette.tick(); });
            const sections = (await calls(page, 'section')).map(c => c[1]);
            if (automated) assert.deepEqual(sections, ['auto']);
            else {
                assert.equal(sections[0], 'menu');
                assert.ok(sections.includes('coop.wave-6'), sections.join());
                assert.ok(!sections.includes('auto'), sections.join());
            }
            assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
    });
}

test('a hit before wave 5 keeps Untouchable locked', { timeout: 180000 }, async () => {
    const { ctx, page } = await open();
    try {
        await page.click('#start-btn');
        await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 30000 });
        await page.evaluate(() => { window.game.player.takeDamage(5, 'basic'); window.game.wave = 5; window.game.cassette.tick(); });
        const unlocks = (await calls(page, 'unlock')).map(c => c[1]);
        assert.ok(!unlocks.includes('untouchable'), unlocks.join());
    } finally { await ctx.close(); }
});

test('a death posts kills and time, and the game-over panel shows the board and the rank', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await playRun(page, { wave: 12, kills: 420, seconds: 170 });
        const submits = await calls(page, 'submit');
        assert.deepEqual(submits.map(c => c[1]).sort(), ['kills-solo', 'survival']);
        assert.equal(submits.find(c => c[1] === 'kills-solo')[2], 420);
        const ms = submits.find(c => c[1] === 'survival')[2];
        assert.ok(ms >= 170000 && ms < 175000, `survival ${ms} ms: the run's clock, which ran on a little`);
        assert.match(submits[0][3], / · wave 12$/);
        const end = (await calls(page, 'track')).find(c => c[1] === 'run_end');
        assert.ok(end && end[2].wave === 12 && end[2].kills === 420 && end[2].victory === false, JSON.stringify(end));
        const panel = await page.textContent('#go-cassette');
        assert.match(panel, /Most kills, solo/);
        assert.match(panel, /#1\s*@ace\s*700/);
        assert.match(panel, /#2\s*@me\s*420/);
        assert.match(panel, /#3\s*player 2222\s*300/, 'a player with no @username');
        assert.match(panel, /You #2/);
        assert.match(panel, /Holding the Line/, 'the run\'s new trophies');
        assert.equal(await page.isVisible('#go-cassette-signin'), false);
        assert.equal(await page.$('#trophy-toast.show'), null, 'the mid-run trophy card is off the game-over title');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('a win earns the biome and survivor trophies', { timeout: 180000 }, async () => {
    const { ctx, page } = await open();
    try {
        await playRun(page, { wave: 41, kills: 850, seconds: 600, end: 'win' });
        const biome = await page.evaluate(() => window.game.currentBiome.id);
        const want = { neutral: 'win-plains', snow: 'win-tundra', desert: 'win-wasteland' }[biome];
        const unlocks = (await calls(page, 'unlock')).map(c => c[1]);
        for (const id of ['survivor', want, 'kills-500', 'wave-25']) assert.ok(unlocks.includes(id), `${id} in ${unlocks}`);
        assert.ok(!unlocks.includes('coop-win'));
        const survival = (await calls(page, 'submit')).find(c => c[1] === 'survival');
        assert.equal(survival[2], 600000);
    } finally { await ctx.close(); }
});

test('signed out, the run is kept; Sign in on the panel posts it', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open({ signedIn: false });
    try {
        await playRun(page, { wave: 11, kills: 380, seconds: 160 });
        assert.ok(await page.isVisible('#go-cassette-signin'), 'the panel offers to sign in');
        const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('vh_cassette_pending')));
        assert.equal(kept.scores['kills-solo'].score, 380);
        assert.ok(kept.trophies.includes('wave-10'));
        await page.click('#go-cassette-signin');
        await page.waitForFunction(() => !localStorage.getItem('vh_cassette_pending')
            && window.__fake.boards['kills-solo'], null, { timeout: 10000 });
        assert.equal(await page.evaluate(() => window.__fake.boards['kills-solo']['p-me000042']), 380);
        assert.equal(await page.evaluate(() => window.__fake.unlocked['wave-10']), true);
        await page.waitForFunction(() => /You #2/.test(document.getElementById('go-cassette').textContent), null, { timeout: 5000 });
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('refused while signed in (offline), the run is kept and sent after the next run', { timeout: 180000 }, async () => {
    const { ctx, page } = await open();
    try {
        await page.evaluate(() => { window.__fake.offline = true; });
        await playRun(page, { wave: 3, kills: 90, seconds: 40 });
        const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('vh_cassette_pending')));
        assert.equal(kept.scores['kills-solo'].score, 90);
        await page.evaluate(() => { window.__fake.offline = false; });
        await page.click('#restart-btn');
        await playRun(page, { wave: 2, kills: 40, seconds: 20, started: true });
        await page.waitForFunction(() => !localStorage.getItem('vh_cassette_pending'), null, { timeout: 10000 });
        assert.equal(await page.evaluate(() => window.__fake.boards['kills-solo']['p-me000042']), 90, 'the kept best, not the later 40');
    } finally { await ctx.close(); }
});

test('Mastery: picking one skill on the level-up screen until its top level', { timeout: 300000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await page.click('#start-btn');
        await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 30000 });
        const picks = [];
        for (let i = 0; i < 30; i++) {
            // A real level-up: the XP to the next level, through the item manager's callback as a gem's pickup does
            await page.evaluate(() => {
                const g = window.game, p = g.player;
                p.addXP(p.xpToLevel - p.xp);
                g.itemManager.callbacks.onLevelUp(p);
            });
            await page.waitForSelector('#levelup-modal:not(.hidden) #skill-choices .skill-option', { state: 'visible', timeout: 15000 });
            await page.waitForTimeout(700); // the cards' entrance
            // The card of the skill furthest up its ladder (one-level Extra Choice is no ladder)
            const cards = await page.$$eval('#skill-choices .skill-option', els => els.map((el, i) => ({
                i, name: el.querySelector('h3').textContent,
                level: Number((el.querySelector('.skill-level') || {}).textContent || 0),
            })));
            const pick = cards.filter(c => c.name !== 'Extra Choice').sort((a, b) => b.level - a.level)[0];
            const before = (await calls(page, 'unlock')).filter(c => c[1] === 'mastery').length;
            assert.equal(before, 0, `no Mastery before a skill is at its top (picks: ${JSON.stringify(picks)})`);
            await page.click(`#skill-choices .skill-option:nth-child(${pick.i + 1})`);
            picks.push(`${pick.name} ${pick.level + 1}`);
            await page.waitForFunction(() => window.game.state === 'playing'
                && window.game.ui.dom.levelupModal.classList.contains('hidden'), null, { timeout: 15000 });
            if (pick.level + 1 === 3) break;
        }
        await page.waitForFunction(() => window.__fake.calls.some(c => c[0] === 'unlock' && c[1] === 'mastery'), null, { timeout: 5000 });
        assert.match(picks.at(-1), / 3$/, picks.join(', '));
        const tracked = (await calls(page, 'track')).filter(c => c[1] === 'skill_pick');
        assert.equal(tracked.length, picks.length, 'each pick is an event');
        assert.equal(tracked.at(-1)[2].level, 3);
        await page.waitForSelector('#trophy-toast.show', { timeout: 5000 });
        assert.match(await page.textContent('#trophy-toast'), /Mastery/);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('No One Left Behind: holding E over a downed partner in local co-op', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await page.click('#multiplayer-btn');
        await page.click('#lobby-modal #start-coop-btn');
        await page.waitForFunction(() => window.game.state === 'playing' && window.game.players.length === 2, null, { timeout: 30000 });
        await page.evaluate(() => {
            // P2 goes down to a real blow; nothing else hurts either of them afterwards
            const [p1, p2] = window.game.players;
            p2.shieldActive = false;
            p2.takeDamage(99999, 'basic');
            p1.takeDamage = () => false;
            p2.takeDamage = () => false;
        });
        await page.waitForFunction(() => window.game.players[1].isDowned && window.game.players[1].canBeRevived, null, { timeout: 5000 });
        assert.deepEqual((await calls(page, 'unlock')).filter(c => c[1] === 'lifeline'), []);
        // P1 stands by P2 and holds E (a real key press) until P2 is up
        const stay = setInterval(() => page.evaluate(() => {
            const [p1, p2] = window.game.players;
            p1.x = p2.x + 40; p1.y = p2.y;
        }).catch(() => {}), 50);
        await page.keyboard.down('e');
        try {
            await page.waitForFunction(() => !window.game.players[1].isDowned, null, { timeout: 20000 });
        } finally {
            clearInterval(stay);
            await page.keyboard.up('e');
        }
        await page.waitForFunction(() => window.__fake.calls.some(c => c[0] === 'unlock' && c[1] === 'lifeline'), null, { timeout: 5000 });
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('the join box keeps digits: Cassette\'s room codes have them ("5 characters with no vowels", e.g. V3G83)', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open({ rooms: true });
    try {
        await page.click('#online-btn');
        await page.fill('#online-code-input', 'v3g83');
        assert.equal(await page.inputValue('#online-code-input'), 'V3G83');
        await page.click('#online-join-btn');
        await page.waitForFunction(() => window.__fake.calls.some(c => c[0] === 'join'), null, { timeout: 10000 });
        assert.deepEqual((await calls(page, 'join')).map(c => c[1]), ['V3G83'], 'the whole code reaches Cassette');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('a custom game posts nothing and shows no board', { timeout: 180000 }, async () => {
    const { ctx, page } = await open();
    try {
        await playRun(page, { wave: 30, kills: 600, seconds: 400, custom: true, end: 'win' });
        await page.waitForTimeout(500);
        assert.deepEqual(await calls(page, 'submit'), []);
        assert.deepEqual(await calls(page, 'unlock'), []);
        assert.equal(await page.$('#go-cassette'), null);
        const end = (await calls(page, 'track')).find(c => c[1] === 'run_end');
        assert.equal(end[2].custom, true, 'still counted in analytics');
    } finally { await ctx.close(); }
});
