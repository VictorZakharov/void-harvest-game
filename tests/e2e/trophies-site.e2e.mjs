// Trophies without Cassette (the dev build, as the site): earned in a run, kept in this browser
// (js/cassette/localTrophies.js, `vh_trophies`), listed on the start screen's Trophies with no shares and no
// Sign in, and named on the game-over panel with no board. A custom game earns none (the canary).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { devBase, launch, shutdown } from './setup.mjs';

const BASE = devBase();
let browser;
before(async () => { browser = await launch(); }, { timeout: 240000 });
after(() => shutdown(browser));

async function open() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(BASE);
    await page.waitForFunction(() => window.game && window.game.state === 'start');
    return { ctx, page, errors };
}

const held = (page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('vh_trophies') || '{}')).sort());

async function playToWave3(page) {
    await page.waitForFunction(() => window.game.state === 'playing' && window.game.player, null, { timeout: 60000 });
    await page.evaluate(() => { for (const p of window.game.players) p.armor = 1; window.game.wave = 3; });
    await page.waitForTimeout(1500);
}

async function dieToMenu(page) {
    await page.evaluate(() => { window.game.gameOver(); window.game.gameOverTimer = 0; });
    await page.waitForFunction(() => window.game.state === 'gameover'
        && !document.getElementById('gameover-modal').classList.contains('hidden'), null, { timeout: 30000 });
}

test('a run earns trophies in this browser; the list and the game-over panel show them', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        assert.ok(await page.isVisible('#trophies-btn'), 'the site shows Trophies too');
        await page.click('#trophies-btn');
        await page.waitForSelector('.tr-row:not(.tr-skeleton)');
        assert.match(await page.textContent('#trophies-summary'), /0 of \d+ earned/i);
        assert.ok(await page.isHidden('#trophies-signin'), 'no account here: no Sign in');
        await page.keyboard.press('Escape');

        await page.click('#start-btn');
        await playToWave3(page);
        assert.deepEqual(await held(page), ['first-run', 'wave-3']);
        await dieToMenu(page);
        await page.waitForFunction(() => /First Steps/.test(document.getElementById('go-cassette')?.textContent || ''), null, { timeout: 10000 });
        const panel = await page.textContent('#go-cassette');
        assert.match(panel, /New trophies/);
        assert.doesNotMatch(panel, /Leaderboard|Sign in/, 'no board without Cassette');

        await page.reload();
        await page.waitForFunction(() => window.game && window.game.state === 'start');
        await page.click('#trophies-btn');
        await page.waitForSelector('.tr-row.earned');
        assert.match(await page.textContent('#trophies-summary'), /2 of \d+ earned/i, 'kept across a reload');
        const text = await page.textContent('#trophies-list');
        assert.doesNotMatch(text, /of players|No one yet/, 'no shares without Cassette');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('canary: a custom game earns none', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await page.click('#start-btn');
        await page.waitForFunction(() => window.game.state === 'playing' && window.game.player, null, { timeout: 60000 });
        await page.evaluate(() => { localStorage.removeItem('vh_trophies'); window.game.isCustomGame = true; window.game.cassette.onRunStart(); window.game.wave = 3; });
        await page.waitForTimeout(1500);
        assert.deepEqual(await held(page), []);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});
