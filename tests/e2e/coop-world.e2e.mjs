// End-to-end online co-op, the shared world: real games (the dev build) in iframes
// of one headless Edge/Chrome page, linked by LocalRooms, stepped together on a fake clock
// (harness.browser.js, set up in coop-setup.mjs). Every test starts fresh games.
//
//   npm run test:e2e -- coop               (every co-op file; E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, party, noErrors, T } from './coop-setup.mjs';

// ---------------------------------------------------------------- the run

test('start: every game runs the same world with the same four players', T, async () => {
    await party(['Host', 'Ann', 'Bo', 'Cy']);
    const r = await run(() => ({
        states: H.W.map(w => w.game.state),
        biomes: H.W.map(w => w.game.currentBiome && w.game.currentBiome.name),
        mine: H.W.map(w => w.game.player.netName),
        names: H.W.map(w => H.players()[0].map(p => p.netName).join(',')),
        spots: H.players().map(list => list.map(p => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')),
        colors: H.players().map(list => list.map(p => p.color).join(' ')),
        hosts: H.W.map(w => w.game.net.isHost),
        mirrors: H.W.map(w => w.game.player.netMirror),
        p2Panel: H.W.map(w => H.visible(w, 'p2-panel')),
        multiplayer: H.W.map(w => w.game.isMultiplayer),
        // the biome's rocks, trees and pools, laid out from the host's seed
        layouts: H.W.map(w => JSON.stringify([w.game.obstacleField.solids.map(s => [s.kind, Math.round(s.x), Math.round(s.y), Math.round(s.r)]),
            w.game.obstacleField.zones.map(z => [z.kind, Math.round(z.x), Math.round(z.y)])])),
        solids: H.W.map(w => w.game.obstacleField.solids.length),
        // seat numbers whose torch casts shadows, on each screen
        shadows: H.players().map(list => list.filter(p => p.visuals.spotLight.castShadow).map(p => p.netSeat))
    }));
    assert.deepEqual(r.states, ['playing', 'playing', 'playing', 'playing']);
    assert.equal(new Set(r.biomes).size, 1, `one biome: ${r.biomes}`);
    assert.deepEqual(r.mine, ['Host', 'Ann', 'Bo', 'Cy']);
    assert.equal(new Set(r.spots).size, 1, 'everyone agrees where everyone stands');
    assert.equal(new Set(r.colors).size, 1);
    assert.equal(new Set(r.colors[0].split(' ')).size, 4, 'four seat colours');
    assert.deepEqual(r.hosts, [true, false, false, false]);
    assert.deepEqual(r.mirrors, [false, true, true, true]);
    assert.equal(new Set(r.layouts).size, 1, 'everyone walks round the same obstacles');
    assert.ok(r.solids[0] >= 25, `a field of obstacles: ${r.solids}`);
    assert.deepEqual(r.p2Panel, [false, false, false, false], 'no local-2P panel online');
    assert.deepEqual(r.shadows, [[0], [1], [2], [3]], 'only your own torch casts shadows (one shadow pass, not four)');
    await noErrors();
});

test('movement: each player walks with WASD and everyone else sees them arrive', T, async () => {
    await party(['Host', 'Ann', 'Bo'], 'ping=160&jitter=40');
    const r = await run(async () => {
        H.godMode();
        const press = (w, key, down) => w.dispatchEvent(new w.KeyboardEvent(down ? 'keydown' : 'keyup', { key, code: `Key${key.toUpperCase()}` }));
        const start = H.players()[0].map(p => [p.x, p.y]);
        // Host walks one way, Ann another, Bo stays
        press(H.W[0], 'a', true);
        press(H.W[1], 'd', true);
        await H.step(120);
        press(H.W[0], 'a', false);
        press(H.W[1], 'd', false);
        await H.step(60); // settle: half the ping each way plus a snapshot
        const truth = [H.W[0].game.players[0], H.W[1].game.player, H.W[2].game.player];
        const seen = H.players().map(list => list.map((p, seat) => Math.hypot(p.x - truth[seat].x, p.y - truth[seat].y)));
        return {
            moved: truth.map((p, i) => Math.hypot(p.x - start[i][0], p.y - start[i][1])),
            worstSeen: Math.max(...seen.flat())
        };
    });
    assert.ok(r.moved[0] > 100, `host walked (${r.moved[0]})`);
    assert.ok(r.moved[1] > 100, `Ann walked (${r.moved[1]})`);
    assert.ok(r.moved[2] < 1, 'Bo stood still');
    assert.ok(r.worstSeen < 2, `everyone sees everyone where they are (worst ${r.worstSeen.toFixed(2)})`);
    await noErrors();
});

test('enemies: peers run them in step with the host over a laggy link, and see every death', T, async () => {
    await party(['Host', 'Ann', 'Bo'], 'ping=200&jitter=60');
    const r = await run(async () => {
        H.godMode();
        H.spawnEnemies(250);
        // Ann walks a square (D, S, A, W) so enemies keep turning toward a moving target
        const ann = H.W[1];
        const key = (k, down) => ann.dispatchEvent(new ann.KeyboardEvent(down ? 'keydown' : 'keyup', { key: k, code: `Key${k.toUpperCase()}` }));
        const keys = ['d', 's', 'a', 'w'];
        const nearPlayers = e => H.W[0].game.players.some(p => Math.hypot(p.x - e.x, p.y - e.y) < 500);
        const nearSamples = [];
        for (let side = 0; side < 8; side++) {
            key(keys[side % 4], true);
            await H.step(30);
            key(keys[side % 4], false);
            // Near a walking player one moment can spike (she just turned): sample each side of the last lap
            if (side >= 4) nearSamples.push(H.enemyDrift(nearPlayers));
        }
        const drift = H.enemyDrift();
        nearSamples.sort((a, b) => a.p95 - b.p95);
        const near = { n: nearSamples[0].n, p95: (nearSamples[1].p95 + nearSamples[2].p95) / 2, all: nearSamples.map(d => d.p95.toFixed(1)).join(' ') };
        // Kill 60 on the host
        const host = H.W[0].game;
        const victims = host.enemies.filter(e => !e.isDying).slice(0, 60).map(e => e.netId);
        host.enemies.filter(e => victims.includes(e.netId)).forEach(e => host.killEnemy ? host.killEnemy(e) : e.startDeath());
        await H.step(45);
        const ghosts = H.W.slice(1).map(w => victims.filter(id => w.game.net.client.enemyMap.has(id)).length);
        const corpses = H.W.slice(1).map(w => w.game.enemies.filter(e => e.isDying).length);
        return { drift, near, ghosts, corpses, alive: host.enemies.filter(e => !e.isDying).length };
    });
    assert.equal(r.drift.missing, 0, `every enemy exists on every peer (${r.drift.why})`);
    // Enemies are 28-40 units wide. At 200±60 ms ping, with each snapshot led on by its own age,
    // the median measures about 2 and the 95th percentile about 8 (led by a smoothed half round
    // trip, they were 4-6 and 11-18: every moving enemy settled a steady 10-25 units behind)
    assert.ok(r.drift.median < 4, `median drift ${r.drift.median.toFixed(1)}`);
    assert.ok(r.drift.p95 < 15, `95th percentile drift ${r.drift.p95.toFixed(1)}`);
    assert.ok(r.near.n > 20, 'some enemies are near the players');
    // Near a walking player the copies differ most: every game's enemies chase where it shows
    // that player, a trip behind on the others' screens. Over the last lap's four samples the
    // 95th percentile runs 10-40 (most 12-25; the median sample about 17-21)
    assert.ok(r.near.p95 < 30, `near the players: 95th percentile, median of the last lap (${r.near.all}) ${r.near.p95.toFixed(1)} (median ${r.drift.median.toFixed(1)})`);
    console.log(`  drift at 200±60 ms: median ${r.drift.median.toFixed(1)}, p95 ${r.drift.p95.toFixed(1)}, near p95 ${r.near.p95.toFixed(1)}`);
    assert.deepEqual(r.ghosts, [0, 0], 'no enemy dead on the host lives on a peer');
    r.corpses.forEach(c => assert.ok(c >= 60, `the deaths play on the peers (${c} corpses)`));
    await noErrors();
});

test('sight: an enemy in a teammate\'s light shows on my screen, far from my own light (canary: no teammate light)', T, async () => {
    await party(['Host', 'Ann']);
    const r = await run(async () => {
        H.godMode();
        await H.noWaves();
        H.W.forEach(w => { w.game.autoshootEnabled = false; });
        const host = H.W[0].game;
        // Ann walks off, far from the host's cursor light
        const ann = H.W[1].game.player;
        ann.x = host.player.x + 1500;
        ann.y = host.player.y + 900;
        await H.step(60);
        const annOnHost = host.players.find(p => p.netSeat === ann.netSeat);
        const cursor = host.lighting.getCursorTarget();
        // An enemy beside her, held in place
        host.enemySpawner.createEnemy(annOnHost.x + 40, annOnHost.y + 40, 'basic', 1);
        const e = host.enemies[host.enemies.length - 1];
        e.speed = 0;
        const opacity = () => {
            const i = host.enemies.indexOf(e);
            return host.instancedRenderer.opacityAt(i);
        };
        await H.step(5);
        const out = {
            fromCursor: Math.hypot(e.x - cursor.x, e.y - cursor.z),
            fromAnn: Math.hypot(e.x - annOnHost.x, e.y - annOnHost.y),
            shown: opacity()
        };
        // Canary: the same enemy with her light not counted
        annOnHost.netRemote = false;
        await H.step(2);
        out.canary = opacity();
        annOnHost.netRemote = true;
        return out;
    });
    assert.ok(r.fromCursor > 1200, `the enemy is far outside the host's own light (${Math.round(r.fromCursor)})`);
    assert.ok(r.fromAnn < 100, `and beside Ann (${Math.round(r.fromAnn)})`);
    assert.equal(r.shown, 1, 'the host sees it in her light');
    assert.equal(r.canary, 0, 'canary: without her light it is hidden');
    await noErrors();
});

test('enemies: a walking enemy\'s copy is where the host has it, from its first frame, not a trip behind (canary: unled)', T, async () => {
    await party(['Host', 'Ann'], 'ping=200&jitter=60');
    const r = await run(async () => {
        H.godMode();
        await H.noWaves();
        H.W.forEach(w => { w.game.autoshootEnabled = false; });
        const host = H.W[0].game;
        const client = H.W[1].game.net.client;
        await H.step(120); // a couple of seconds in: the trip is measured
        const walk = async () => {
            // One enemy, far from everyone, walking straight at the host's player
            host.enemySpawner.createEnemy(host.player.x + 1100, host.player.y + 300, 'basic', 1);
            const e = host.enemies[host.enemies.length - 1];
            await H.stepUntil(() => e.netId && client.enemyMap.has(e.netId), 'its copy', 120);
            const copy = client.enemyMap.get(e.netId);
            const err = () => Math.hypot(copy.x - e.x, copy.y - e.y);
            const first = err();
            const errs = [];
            await H.step(150, (i) => { if (i >= 60) errs.push(err()); });
            errs.sort((a, b) => a - b);
            const out = { first, steady: errs[Math.floor(errs.length / 2)], moved: Math.hypot(e.vx, e.vy) };
            e.startDeath();
            await H.step(10);
            return out;
        };
        const fixed = await walk();
        // Canary: copies not led on by the snapshot's age (spawns and corrections alike)
        client.snapshotAge = () => 0;
        client._lead = () => {};
        const canary = await walk();
        return { fixed, canary };
    });
    assert.ok(r.fixed.moved > 1, 'it walks');
    assert.ok(r.fixed.first < 8, `it appears where the host has it (${r.fixed.first.toFixed(1)} off)`);
    assert.ok(r.fixed.steady < 4, `and stays there between corrections (median ${r.fixed.steady.toFixed(1)} off)`);
    assert.ok(r.canary.first > 15, `canary: unled, it appears a trip behind (${r.canary.first.toFixed(1)})`);
    assert.ok(r.canary.steady > 10, `canary: and trails it (${r.canary.steady.toFixed(1)})`);
    console.log(`  a lone walking enemy at 200±60 ms: ${r.fixed.first.toFixed(1)} off on arrival, median ${r.fixed.steady.toFixed(1)} (unled: ${r.canary.first.toFixed(1)}, ${r.canary.steady.toFixed(1)})`);
    await noErrors();
});

test('canary: the drift judge catches a peer that ignores the host\'s corrections', T, async () => {
    await party(['Host', 'Ann']);
    const r = await run(async () => {
        H.godMode();
        H.noLevelUps(); // a level-up mid-heal froze the drift wherever it was (1 run in 5)
        H.spawnEnemies(120);
        await H.step(60);
        // Break Ann: corrections are dropped
        const client = H.W[1].game.net.client;
        const apply = client._applyEnemies.bind(client);
        client._applyEnemies = (snap) => apply({ ...snap, enemyUpdates: [] });
        // Knock the host's enemies about (as hits do): only corrections can tell the peer
        H.W[0].game.enemies.forEach((e, i) => { if (!e.isDying) { e.x += (i % 2 ? 120 : -120); } });
        await H.step(180);
        const broken = H.enemyDrift();
        client._applyEnemies = apply;
        H.W[0].game.enemies.forEach((e, i) => { if (!e.isDying) { e.y += (i % 2 ? 90 : -90); } });
        await H.step(240);
        return { broken, fixed: H.enemyDrift(), paused: H.W.map(w => w.game.state) };
    });
    assert.deepEqual(r.paused, ['playing', 'playing'], 'the world ran the whole time');
    assert.ok(r.broken.median > 50, `without corrections the drift shows (${r.broken.median.toFixed(1)})`);
    assert.ok(r.fixed.median < 4, `with them it heals (${r.fixed.median.toFixed(1)})`);
});

test('shooting: a peer\'s trigger fires their gun on the host (real damage) and on every screen', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        H.godMode();
        const host = H.W[0].game;
        const ann = H.W[1].game;
        // One tank right in front of Ann
        host.enemySpawner.createEnemy(ann.player.x + 160, ann.player.y, 'tank', 1);
        await H.step(20);
        const tank = host.enemies.find(e => e.type === 'tank');
        const hp0 = tank.health;
        ann.autoshootEnabled = false;
        ann.input.mouseDown = true;
        let annShotsOnHost = 0, annShotsOnBo = 0;
        await H.step(90, () => {
            annShotsOnHost = Math.max(annShotsOnHost, host.bulletManager.bullets.filter(b => b.isPlayer && b.ownerId === ann.player.id).length);
            annShotsOnBo = Math.max(annShotsOnBo, H.W[2].game.bulletManager.bullets.filter(b => b.isPlayer && b.ownerId === 1).length);
        });
        ann.input.mouseDown = false;
        const mirrored = H.W[2].game.net.client.enemyMap.get(tank.netId);
        return {
            annShotsOnHost, annShotsOnBo,
            damage: hp0 - (tank.isDying ? 0 : tank.health),
            hostShotsOnAnn: ann.bulletManager.bullets.filter(b => b.ownerId === 0).length,
            mirroredHp: mirrored ? mirrored.health : null,
            hostHp: tank.isDying ? 0 : tank.health / tank.maxHealth * 100
        };
    });
    assert.ok(r.annShotsOnHost > 0, 'the host fires Ann\'s gun');
    assert.ok(r.annShotsOnBo > 0, 'Bo sees Ann\'s shots');
    assert.ok(r.damage > 0, `Ann's shots hurt the tank on the host (${r.damage})`);
    if (r.mirroredHp !== null) assert.ok(Math.abs(r.mirroredHp - r.hostHp) < 2, `peers show the tank's health (${r.mirroredHp} vs ${r.hostHp})`);
    await noErrors();
});

