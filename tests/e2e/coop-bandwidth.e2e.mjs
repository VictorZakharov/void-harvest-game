// End-to-end online co-op, the bandwidth with 400 enemies, and offline play (solo, local 2P): real
// games (the dev build) in iframes of one headless Edge/Chrome page, linked by LocalRooms, stepped
// together on a fake clock (harness.browser.js, set up in coop-setup.mjs). Every test starts fresh games.
//
//   npm run test:e2e -- coop               (every co-op file; E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, party, noErrors, T } from './coop-setup.mjs';

// ---------------------------------------------------------------- bandwidth

test('bandwidth: under 10 KB/s from the host and 3 KB/s from each peer, with 400 enemies and everyone firing', T, async () => {
    await party(['Host', 'Ann', 'Bo', 'Cy']);
    const r = await run(async () => {
        H.godMode();
        H.spawnEnemies(400);
        H.W.forEach(w => { w.game.input.mouseDown = true; });
        await H.step(60);
        let t = 0;
        const rates = await H.measureBandwidth(600, () => {
            t++;
            H.W.slice(1).forEach((w, i) => {
                const me = w.game.player;
                me.x += Math.cos(t / 25 + i) * 2;
                me.y += Math.sin(t / 25 + i) * 2;
            });
        });
        return { rates, enemies: H.W[0].game.enemies.filter(e => !e.isDying).length, drift: H.enemyDrift() };
    });
    assert.ok(r.enemies > 150, `a big wave the whole time (${r.enemies} left)`);
    assert.ok(r.rates.host < 10 * 1024, `host sends ${r.rates.host} B/s`);
    r.rates.peers.forEach(p => assert.ok(p < 3 * 1024, `a peer sends ${p} B/s`));
    assert.ok(r.drift.p95 < 25, `and the peers still agree with the host (95th percentile ${r.drift.p95.toFixed(1)})`);
    console.log(`  bandwidth: host ${r.rates.host} B/s, peers ${r.rates.peers.join('/')} B/s, ${r.enemies} enemies, drift median ${r.drift.median.toFixed(1)}`);
    await noErrors();
});

// ---------------------------------------------------------------- offline is unchanged

test('offline: autoshoot fires after level-ups, solo (two levels at once) and local 2P', T, async () => {
    const r = await run(async () => {
        await H.open(['Solo', 'Couch']);
        const [solo, couch] = H.W;
        solo.document.getElementById('start-btn').click();
        couch.document.getElementById('multiplayer-btn').click();
        await H.wait(() => H.visible(couch, 'lobby-modal'), 'local co-op lobby');
        couch.document.getElementById('start-coop-btn').click();
        await H.wait(() => solo.game.state === 'playing' && couch.game.state === 'playing', 'both to start');
        H.takeClock();
        await H.step(60);
        const games = H.W.map(w => w.game);
        const shots = [];
        for (const g of games) {
            g.enemySpawner.spawn = () => {};
            g.enemies.forEach(e => { if (!e.isDying) e.startDeath(); });
            g.players.forEach(p => { p.takeDamage = () => false; });
            const n = new Map(g.players.map(p => [p, 0]));
            const make = g.bulletManager.createPlayerBullets.bind(g.bulletManager);
            g.bulletManager.createPlayerBullets = (p) => { n.set(p, n.get(p) + 1); return make(p); };
            shots.push(n);
        }
        await H.step(30);
        for (const g of games) {
            for (const p of g.players) {
                g.enemySpawner.createEnemy(p.x + 150, p.y, 'tank', 1);
                const t = g.enemies[g.enemies.length - 1];
                t.speed = 0;
                t.health = t.maxHealth = 1e9;
            }
        }
        const fire = async () => {
            shots.forEach(n => n.forEach((_, p) => n.set(p, 0)));
            await H.step(240);
            return shots.map(n => [...n.values()]);
        };
        const out = { before: await fire() };
        // Solo: two levels at once (two picks in a row); 2P: both players level
        const sp = games[0].player;
        sp.addXP(sp.xpToLevel); games[0].itemManager.callbacks.onLevelUp(sp);
        sp.addXP(sp.xpToLevel); games[0].itemManager.callbacks.onLevelUp(sp);
        games[1].players.forEach(p => { if (p.addXP(p.xpToLevel)) games[1].itemManager.callbacks.onLevelUp(p); });
        let picks = 0;
        await H.stepUntil(() => {
            for (const w of H.W) {
                const cards = w.document.querySelectorAll('#levelup-modal:not(.hidden) .skill-option');
                if (cards.length && !w.game.skillCardEffect.isPlaying()) { cards[0].click(); picks++; }
            }
            return picks >= 4 && games.every(g => g.state === 'playing' && g.timeDilation === 1 && !g.ui.isLevelUpActive);
        }, 'every pick made and play resumed', 3000);
        out.after = await fire();
        out.state = games.map(g => ({ state: g.state, auto: g.autoshootEnabled, override: g.autoshootOverrideTimer, mouse: g.input.mouseDown,
            targets: g.players.map(p => !!g.targetingSystem.findTarget(p)), fireTimers: g.players.map(p => p.fireTimer) }));
        return out;
    });
    const names = ['solo', 'P1', 'P2'];
    const before = r.before.flat(), after = r.after.flat();
    before.forEach((n, i) => assert.ok(n > 5, `${names[i]} autoshoots before (${n})`));
    after.forEach((n, i) => assert.ok(n > 5, `${names[i]} autoshoots after the level-ups (${n}) ${JSON.stringify(r.state)}`));
    await noErrors();
});

test('offline: single player and local 2P play as before (no net session, P1/P2 level-ups)', T, async () => {
    const r = await run(async () => {
        await H.open(['Solo', 'Couch']);
        const [solo, couch] = H.W;
        solo.document.getElementById('start-btn').click();
        couch.document.getElementById('multiplayer-btn').click();
        await H.wait(() => H.visible(couch, 'lobby-modal'), 'local co-op lobby');
        couch.document.getElementById('start-coop-btn').click();
        await H.wait(() => solo.game.state === 'playing' && couch.game.state === 'playing', 'both to start');
        H.takeClock();
        await H.step(60);
        const out = {
            net: H.W.map(w => w.game.net),
            players: H.W.map(w => w.game.players.length),
            multiplayer: H.W.map(w => w.game.isMultiplayer)
        };
        for (const w of H.W) {
            const g = w.game;
            g.players.forEach(p => { if (p.addXP(p.xpToLevel)) g.itemManager.callbacks.onLevelUp(p); });
        }
        await H.stepUntil(() => H.W.every(w => w.document.querySelectorAll('.skill-option').length >= 3), 'level-up cards', 900);
        out.headers = H.W.map(w => H.text(w, '#levelup-modal h2'));
        out.picksPanel = H.W.map(w => H.visible(w, 'net-picks'));
        // ESC still pauses offline
        solo.document.querySelectorAll('.skill-option')[0].click();
        // (ESC is held off while the picked card flies to the HUD, as before)
        await H.stepUntil(() => solo.game.state === 'playing' && !solo.game.skillCardEffect.isPlaying(), 'single player to resume', 900);
        solo.dispatchEvent(new solo.KeyboardEvent('keydown', { key: 'Escape' }));
        await H.step(5);
        out.soloPaused = solo.game.state;
        out.restartShown = solo.getComputedStyle(solo.document.getElementById('restart-pause-btn')).display !== 'none';
        return out;
    });
    assert.deepEqual(r.net, [null, null]);
    assert.deepEqual(r.players, [1, 2]);
    assert.deepEqual(r.multiplayer, [false, true]);
    assert.match(r.headers[0], /^LEVEL UP!$/);
    assert.match(r.headers[1], /PLAYER 1 LEVEL UP!/);
    assert.deepEqual(r.picksPanel, [false, false]);
    assert.equal(r.soloPaused, 'paused');
    assert.equal(r.restartShown, true);
    await noErrors();
});
