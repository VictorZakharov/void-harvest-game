// Shots and slows on the player, end to end in the dev build: a shot that strikes a teammate (friendly fire) takes
// no other shot with it; an ice stack lasts the same game time at any frame rate; a storm slows every local player
// by WEATHER_SLOW_AMOUNT. The page's own loop is held (state 'paused') and the test steps game.update() itself, so
// it picks each frame's length.
//
//   npm run test:e2e -- hits-and-slows
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { devBase, launch, shutdown } from './setup.mjs';

let browser;
before(async () => { browser = await launch(); }, { timeout: 240000 });
after(() => shutdown(browser));

/** A fresh run, its loop held so only the test steps it; no waves, no enemies, no damage. */
async function heldRun(twoPlayers = false) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(devBase());
    await page.waitForFunction(() => window.game && window.game.state === 'start');
    if (twoPlayers) await page.evaluate(() => { window.game.isMultiplayer = true; window.game.start(); });
    else await page.click('#start-btn');
    await page.waitForFunction((n) => window.game.state === 'playing' && window.game.players.length === n, twoPlayers ? 2 : 1);
    await page.evaluate(() => {
        const g = window.game;
        for (const p of g.players) p.armor = 1;
        g.spawnTimer = -1e9; // no enemy spawns
        g.autoshootEnabled = false;
        for (const e of g.enemies) e.health = 0;
        g.enemies.length = 0;
        g.state = 'paused'; // the page's loop updates nothing now; the test calls update() itself
    });
    return { ctx, page, errors };
}

/** Game time an ice stack holds when every frame is `ms` long. */
const iceLasts = (page, ms) => page.evaluate((ms) => {
    const g = window.game, p = g.player;
    p.slowEffects.length = 0;
    g.bulletManager.applyEnemyShot({ enemyType: 'ice', x: p.x, y: p.y }, p);
    const start = g.gameTime;
    let frames = 0;
    while (p.slowEffects.length && frames < 10000) { g.update(ms); frames++; }
    return { gameTime: g.gameTime - start, frames, step: g.timeScale * ms / 6.944 };
}, ms);

/** The judge: the same game time at both frame rates, within one frame's step of the slower one. */
const sameGameTime = (a, b) => Math.abs(a.gameTime - b.gameTime) <= Math.max(a.step, b.step) + 1e-6;

// canary: on main's timers (1 a frame) a stack lasts 102 game time at 144 Hz and 244.8 at 60 Hz, and this fails
test('an ice stack lasts the same game time at 144 Hz and 60 Hz', async () => {
    const { ctx, page, errors } = await heldRun();
    try {
        const fast = await iceLasts(page, 1000 / 144);
        const slow = await iceLasts(page, 1000 / 60);
        assert.ok(fast.frames > 0 && slow.frames > 0, 'the stack was applied and ran out');
        assert.ok(sameGameTime(fast, slow), `144 Hz ${fast.gameTime.toFixed(1)} vs 60 Hz ${slow.gameTime.toFixed(1)} game time`);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

/** How far each local player walks right in `n` frames of `ms`, with a storm on (past its fade-in) or off. */
const walk = (page, storm, n = 40, ms = 1000 / 144) => page.evaluate(({ storm, n, ms }) => {
    const g = window.game;
    if (storm) { if (g.weather.weatherState !== 'active') g.weather.triggerWeather(g.currentBiome); g.weather.weatherTimer = 600; }
    else if (g.weather.weatherState === 'active') g.weather.endWeather(g.currentBiome);
    g.weather.nextWeatherTimer = 1e6; // no storm of its own meanwhile
    g.update(ms); // the slow takes hold, or lets go
    const ps = g.players.filter(p => !p.netRemote);
    // each walk starts in the arena's cleared middle, so no ice, quicksand or rock changes the pace
    ps.forEach((p, i) => { p.x = 2150; p.y = 2200 + i * 100; p.vx = 0; p.vy = 0; });
    const k = g.input.keys; // P1 walks on WASD, P2 on the arrows
    k.d = true; k.arrowright = true;
    const x0 = ps.map(p => p.x);
    for (let i = 0; i < n; i++) g.update(ms);
    k.d = false; k.arrowright = false;
    return { moved: ps.map((p, i) => p.x - x0[i]), slow: ps.map(p => p.stormSlow) };
}, { storm, n, ms });

for (const twoPlayers of [false, true]) {
    test(`a storm slows ${twoPlayers ? 'both players in local 2P' : 'the player'} by 15%, and lets go when it ends`, async () => {
        const { ctx, page, errors } = await heldRun(twoPlayers);
        try {
            const calm = await walk(page, false);
            const inStorm = await walk(page, true);
            const after = await walk(page, false);
            calm.moved.forEach((d, i) => {
                assert.ok(d > 5, `player ${i + 1} walked ${d}`);
                const ratio = inStorm.moved[i] / d;
                // canary: main's storm slowed no player (its one-frame slow ran out before the player moved): ratio 1
                assert.ok(Math.abs(ratio - 0.85) < 0.03, `player ${i + 1} in a storm walks ${ratio.toFixed(3)} of their speed`);
                assert.ok(Math.abs(after.moved[i] / d - 1) < 0.03, `player ${i + 1}'s slow ends with the storm`);
                assert.equal(after.slow[i], 0);
            });
            assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
    });
}

// Friendly fire (custom game): a shot that strikes a teammate is gone, so it must strike no enemy after, and the
// loop must not remove another shot in its place (it once went on to the enemies with the removed shot's index).
test('a shot that hits a teammate hits nothing more and takes no other shot with it', async () => {
    const { ctx, page, errors } = await heldRun(true);
    try {
        const r = await page.evaluate(() => {
            const g = window.game, bm = g.bulletManager;
            const [p1, p2] = g.players;
            // near the arena's middle, which no rock, tree or zone covers (a shot on one would be stopped first)
            const mid = 2250;
            p1.x = mid - 300; p1.y = mid - 300; // out of the way
            const cx = mid + 150, cy = mid;
            p2.x = cx - p2.width / 2; p2.y = cy - p2.height / 2;
            const hp2 = p2.health;
            p2.armor = 0; // the teammate takes the hit
            // an enemy right behind the teammate, where the shot is
            const enemy = g.enemySpawner.createEnemy(cx - 20, cy - 20, 'tank', 1);
            if (!g.enemies.includes(enemy)) g.enemies.push(enemy);
            enemy.x = cx - enemy.width / 2; enemy.y = cy - enemy.height / 2;
            const hpEnemy = enemy.health;
            g.spatialHash.clear(); g.spatialHash.insert(enemy);
            // two shots: [0] on the teammate, [1] standing far from anyone
            bm.bullets.length = 0;
            bm.createPlayerBullets(p1);
            const Shot = bm.bullets[0].constructor;
            bm.bullets.length = 0;
            const onMate = new Shot(cx, cy, 0, 0, 5, true, 0);
            const bystander = new Shot(mid - 150, mid + 250, 0, 0, 5, true, 0);
            bm.bullets.push(onMate, bystander);
            bm.update(g.players, g.enemies, 1, true);
            return {
                mateHurt: p2.health < hp2,
                enemyHurt: enemy.health < hpEnemy,
                onMateLeft: bm.bullets.includes(onMate),
                bystanderLeft: bm.bullets.includes(bystander),
            };
        });
        assert.ok(r.mateHurt, 'the teammate took the shot');
        assert.ok(!r.onMateLeft, 'the shot is gone');
        // canary: main fails both of these (run the file with js/ from main)
        assert.ok(!r.enemyHurt, 'the removed shot hit the enemy behind the teammate too');
        assert.ok(r.bystanderLeft, 'another shot was removed in its place');
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});
