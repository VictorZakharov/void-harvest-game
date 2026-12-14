// End-to-end online co-op, hits judged where they happen and slow or hidden tabs: real games
// (the dev build) in iframes of one headless Edge/Chrome page, linked by LocalRooms, stepped together
// on a fake clock (harness.browser.js, set up in coop-setup.mjs). Every test starts fresh games.
//
//   npm run test:e2e -- coop               (every co-op file; E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, party, noErrors, T } from './coop-setup.mjs';

// ---------------------------------------------------------------- judged where it happened (Last Stand's rule)
// At high ping the host's copy of a peer, and the peer's copies of the
// enemies, are somewhere else than the real ones. These put an enemy in
// one place on the peer's screen and another on the host's, and check
// that what the peer saw is what counts.

test('a hit on the shooter\'s screen counts on the host, whatever the ping (canary: host-judged hits miss)', T, async () => {
    await party(['Host', 'Ann'], 'ping=300&jitter=60');
    const r = await run(async () => {
        await H.noWaves();
        H.godMode();
        const [host, ann] = H.W.map(w => w.game);
        H.W.forEach(w => { w.game.autoshootEnabled = false; });
        const shoot = async (dropEvents) => {
            const me = ann.player;
            // On the host the tank stands well off to Ann's side; on Ann's screen, right in front of her
            const tank = await H.still('tank', me.x + 40, me.y + 400);
            tank.health = tank.maxHealth = 1e6;
            const undo = H.holdCopy(H.W[1], tank.netId);
            const copy = ann.net.client.enemyMap.get(tank.netId);
            copy.x = me.x + 180;
            copy.y = me.y;
            ann.autoshootEnabled = true; // aims at the nearest enemy on her screen: the copy
            const events = ann.net.client.events;
            if (dropEvents) events.push = () => events.length; // her game reports nothing
            await H.step(120);
            ann.autoshootEnabled = false;
            await H.step(60); // the last events arrive
            delete events.push;
            undo();
            const dealt = tank.maxHealth - tank.health;
            host.enemies.splice(host.enemies.indexOf(tank), 1); // out of the way of the next round
            return dealt;
        };
        const judged = await shoot(false);
        const canary = await shoot(true);
        return { judged, canary, annDamage: host.players[1].damage };
    });
    assert.ok(r.judged >= r.annDamage * 3, `Ann's hits count on the host (${r.judged} damage, ${r.annDamage} a shot)`);
    assert.equal(r.canary, 0, `without her reports the host sees only misses: its copy of her shots flies past (${r.canary} damage)`);
    await noErrors();
});

test('a dodge on the victim\'s screen never hurts, and contact there always does (canary: host-judged contact)', T, async () => {
    await party(['Host', 'Ann'], 'ping=300&jitter=60');
    const r = await run(async () => {
        await H.noWaves();
        const [host, ann] = H.W.map(w => w.game);
        H.W.forEach(w => { w.game.autoshootEnabled = false; });
        host.players[0].takeDamage = () => false; // only Ann is under test
        const annOnHost = host.players[1];
        [annOnHost, ann.player].forEach(p => { p.shieldUnlocked = false; p.shieldActive = false; });
        const out = {};

        // 1. Dodged: on the host the enemy sits on Ann; on her screen it is far away
        const e1 = await H.still('basic', annOnHost.x + 400, annOnHost.y);
        const undo1 = H.holdCopy(H.W[1], e1.netId);
        const hp1 = annOnHost.health;
        await H.step(60, () => { e1.x = annOnHost.x; e1.y = annOnHost.y; });
        out.dodgedHurt = hp1 - annOnHost.health;
        out.dodgedAlive = !e1.isDying;
        undo1();
        host.enemies.splice(host.enemies.indexOf(e1), 1);

        // 2. Struck: on her screen the enemy runs into her; on the host it is far away
        const e2 = await H.still('basic', annOnHost.x + 500, annOnHost.y);
        const undo2 = H.holdCopy(H.W[1], e2.netId);
        const copy = ann.net.client.enemyMap.get(e2.netId);
        const hp2 = annOnHost.health;
        copy.x = ann.player.x;
        copy.y = ann.player.y;
        await H.step(1);
        out.copyExpendedAtOnce = copy.isDying;
        await H.step(60);
        out.struckHurt = hp2 - annOnHost.health;
        out.struckExpended = e2.isDying;
        out.enemyDamage = e2.damage;
        undo2();

        // Canary: had the host judged her contact, the dodge would have hurt
        annOnHost.netRemote = false;
        const e3 = await H.still('basic', annOnHost.x + 400, annOnHost.y);
        H.holdCopy(H.W[1], e3.netId);
        const hp3 = annOnHost.health;
        await H.step(10, () => { if (!e3.isDying) { e3.x = annOnHost.x; e3.y = annOnHost.y; } });
        out.canaryHurt = hp3 - annOnHost.health;
        annOnHost.netRemote = true;
        await H.step(60); // the snapshot reaches her
        out.annSeesHealth = Math.abs(ann.player.health - annOnHost.health) < 0.2;
        return out;
    });
    assert.equal(r.dodgedHurt, 0, 'an enemy on the host\'s copy of Ann but nowhere near her on her screen does no harm');
    assert.equal(r.dodgedAlive, true, 'and is not used up');
    assert.equal(r.copyExpendedAtOnce, true, 'an enemy that runs into Ann on her screen is gone there at once');
    assert.ok(Math.abs(r.struckHurt - r.enemyDamage) < 0.5, `it hurts her on the host (${r.struckHurt} of ${r.enemyDamage})`);
    assert.equal(r.struckExpended, true, 'and is used up there too');
    assert.ok(r.canaryHurt > 0, 'canary: with the host judging, the dodged blow hurts');
    assert.equal(r.annSeesHealth, true, 'Ann\'s health bar shows the host\'s number');
    await noErrors();
});

test('enemy shots are judged on the victim\'s screen: struck, slowed by ice, or deflected', T, async () => {
    await party(['Host', 'Ann'], 'ping=200&jitter=40');
    const r = await run(async () => {
        await H.noWaves();
        const [host, ann] = H.W.map(w => w.game);
        H.W.forEach(w => { w.game.autoshootEnabled = false; });
        host.players[0].takeDamage = () => false;
        const annOnHost = host.players[1];
        [annOnHost, ann.player].forEach(p => { p.shieldUnlocked = false; p.shieldActive = false; });
        const out = {};
        // A shot is fired from just beside Ann on the host; it flies on both screens
        const fire = (type, fromAngle) => {
            const src = { x: annOnHost.x + Math.cos(fromAngle) * 120, y: annOnHost.y + Math.sin(fromAngle) * 120 };
            const fake = {
                type, damage: 15, isDummy: false, isKneeling: false,
                x: src.x - 16, y: src.y - 16, width: 32, height: 32,
                angle: type === 'ice' ? fromAngle + Math.PI : undefined, // an ice shooter's muzzle faces her
                getBounds: () => ({ centerX: src.x, centerY: src.y })
            };
            host.bulletManager.createEnemyBullet(fake, annOnHost.x + annOnHost.width / 2, annOnHost.y + annOnHost.height / 2);
            return host.bulletManager.bullets[host.bulletManager.bullets.length - 1];
        };
        // The host stands well away, so no shot meant for Ann reaches it first
        host.players[0].x += 700;
        await H.step(30);
        const hp0 = annOnHost.health;
        const b1 = fire('basic', 0);
        await H.step(90);
        out.struck = hp0 - annOnHost.health;
        out.goneOnHost = !host.bulletManager.bullets.includes(b1);
        const slow0 = annOnHost.slowEffects.length;
        fire('ice', Math.PI / 2);
        // the most stacks seen while it flies and lands: a stack lasts ICE_SLOW_TIME of game time (about 50 of
        // these frames), so it may be gone again by the end
        let mostSlows = slow0;
        for (let k = 0; k < 18; k++) { await H.step(5); mostSlows = Math.max(mostSlows, annOnHost.slowEffects.length); }
        out.iceSlows = mostSlows - slow0;
        // Deflect: Ann faces the shot (her screen), with charges
        [annOnHost, ann.player].forEach(p => { p.deflectUnlocked = true; p.deflectCharges = 3; });
        const hp1 = annOnHost.health;
        let deflected = 0;
        const ons = host.bulletManager.onSpawn;
        host.bulletManager.onSpawn = (b) => { if (b.isPlayer && b.ownerId === annOnHost.id) deflected++; ons(b); };
        const aim = ann.rendering.getMouseWorldPosition;
        ann.rendering.getMouseWorldPosition = () => ({ x: ann.player.x - 300, z: ann.player.y + ann.player.height / 2 });
        await H.step(10); // she turns to face it
        fire('basic', Math.PI);
        await H.step(90);
        ann.rendering.getMouseWorldPosition = aim;
        host.bulletManager.onSpawn = ons;
        out.deflectHurt = hp1 - annOnHost.health;
        out.deflected = deflected;
        out.charges = annOnHost.deflectCharges;
        // Canary: with her reports dropped the same shot does nothing (the host never judges it)
        [annOnHost, ann.player].forEach(p => { p.deflectUnlocked = false; });
        const events = ann.net.client.events;
        events.push = () => events.length;
        const hp2 = annOnHost.health;
        fire('basic', 0);
        await H.step(90);
        delete events.push;
        out.unreportedHurt = hp2 - annOnHost.health;
        return out;
    });
    assert.ok(r.struck >= 14.5, `a shot that strikes Ann on her screen hurts her (${r.struck})`);
    assert.equal(r.goneOnHost, true, 'and is gone on the host');
    assert.equal(r.iceSlows, 1, 'an ice shot slows her once');
    assert.equal(r.deflectHurt, 0, 'a shot she deflects does not hurt');
    assert.equal(r.deflected, 1, 'it comes back as her shot');
    assert.equal(r.charges, 2, 'using a charge');
    assert.equal(r.unreportedHurt, 0, 'canary: unreported, the shot through her copy on the host does nothing');
    await noErrors();
});

test('a level-3 Polar Vortex holds an enemy shot still on the victim\'s screen; it flies on when she leaves, and fades after 4 s held (canary: no vortex, struck)', T, async () => {
    await party(['Host', 'Ann'], 'ping=200&jitter=40');
    const r = await run(async () => {
        await H.noWaves();
        const [host, ann] = H.W.map(w => w.game);
        H.W.forEach(w => { w.game.autoshootEnabled = false; });
        host.players[0].takeDamage = () => false;
        const annOnHost = host.players[1];
        [annOnHost, ann.player].forEach(p => { p.shieldUnlocked = false; p.shieldActive = false; });
        const vortex = (on) => [annOnHost, ann.player].forEach(p => {
            p.skills.stasis = on ? 3 : 0;
            p.stasisUnlocked = on;
            p.stasisSlow = on ? 0.6 : 0;
            p.stasisBulletFreeze = on;
        });
        // A shot from 300 away, outside her 150 storm, aimed at Ann
        const fire = () => {
            const src = { x: annOnHost.x + 300, y: annOnHost.y };
            const fake = {
                type: 'basic', damage: 15, isDummy: false, isKneeling: false,
                x: src.x - 16, y: src.y - 16, width: 32, height: 32,
                getBounds: () => ({ centerX: src.x, centerY: src.y })
            };
            host.bulletManager.createEnemyBullet(fake, annOnHost.x + annOnHost.width / 2, annOnHost.y + annOnHost.height / 2);
        };
        const shotOnAnn = () => ann.bulletManager.bullets.find(b => !b.isPlayer);
        const shotOnHost = () => host.bulletManager.bullets.find(b => !b.isPlayer);
        host.players[0].x += 700;
        await H.step(30);
        const out = {};
        vortex(true);
        const hp0 = annOnHost.health;
        fire();
        await H.step(90); // it reaches her screen and flies into the storm
        const b = shotOnAnn();
        out.seen = !!b;
        const at = b && { x: b.x, y: b.y };
        await H.step(60);
        out.heldMoved = b ? Math.hypot(b.x - at.x, b.y - at.y) : -1;
        out.heldOnHost = !!shotOnHost() && shotOnHost().heldTime > 0;
        // Held until it fades: frames until it is gone on her screen
        let frames = 150;
        while (ann.bulletManager.bullets.includes(b) && frames < 900) { await H.step(10); frames += 10; }
        out.fadeFrames = frames;
        out.heldHurt = hp0 - annOnHost.health;
        await H.step(60);
        out.goneOnHost = !shotOnHost();
        // Leaving the storm: she steps away and the shot flies on
        fire();
        await H.step(150);
        const b2 = shotOnAnn();
        const at2 = b2 && { x: b2.x, y: b2.y };
        ann.player.x -= 500;
        await H.step(20);
        out.releasedMoved = b2 ? Math.hypot(b2.x - at2.x, b2.y - at2.y) : -1;
        await H.step(400); // and flies out of range
        // Canary: without the vortex the same shot strikes her
        vortex(false);
        ann.player.x += 500;
        await H.step(60);
        const hp1 = annOnHost.health;
        fire();
        await H.step(150);
        out.canaryHurt = hp1 - annOnHost.health;
        return out;
    });
    assert.equal(r.seen, true, 'the shot reaches Ann\'s screen');
    assert.ok(r.heldMoved >= 0 && r.heldMoved < 1, `it hangs still in her storm (moved ${r.heldMoved})`);
    assert.equal(r.heldOnHost, true, 'and is held on the host too');
    assert.equal(r.heldHurt, 0, 'a held shot never hurts her');
    // Fired at frame 0, in the storm by about frame 60, then held 4 s (240 frames of 1/60 s)
    assert.ok(r.fadeFrames >= 270 && r.fadeFrames <= 360, `it fades 4 s after it was caught (${r.fadeFrames} frames from the shot)`);
    assert.equal(r.goneOnHost, true, 'and is gone on the host');
    assert.ok(r.releasedMoved > 20, `when she leaves the storm it flies on (${r.releasedMoved})`);
    assert.ok(r.canaryHurt >= 14.5, `canary: without the vortex it strikes her (${r.canaryHurt})`);
    await noErrors();
});

test('co-op: wave enemies have +60% health per extra standing player, and less when one leaves (canary: spawned as if solo)', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        H.godMode();
        const host = H.W[0].game;
        const sp = host.enemySpawner;
        const make = sp.createEnemy.bind(sp);
        // Each natural spawn's health, beside a solo enemy of its type and wave
        const ratios = [];
        sp.createEnemy = (x, y, type, wave, standing) => {
            const e = make(x, y, type, wave, standing);
            const solo = make(x, y, type, wave, 1);
            host.enemies.splice(host.enemies.indexOf(solo), 1);
            if (sp.healthBarSystem) sp.healthBarSystem.unregister(solo);
            ratios.push(e.maxHealth / solo.maxHealth);
            return e;
        };
        const sample = async () => {
            ratios.length = 0;
            await H.stepUntil(() => ratios.length >= 3, 'three wave spawns', 900);
            return ratios.slice(0, 3).map(x => Math.round(x * 10) / 10); // health is floored
        };
        const out = {};
        out.three = await sample();
        // Bo leaves: two stand
        H.W[2].game.ui.online.leaveToMenu();
        H.W = H.W.slice(0, 2);
        await H.step(60);
        out.two = await sample();
        // Canary: the same judge on a spawner told everyone is solo
        const spawn = sp.spawn.bind(sp);
        sp.spawn = (wave, anchor, custom) => spawn(wave, anchor, custom, 1);
        out.canary = await sample();
        return out;
    });
    assert.deepEqual(r.three, [2.2, 2.2, 2.2], 'three standing: x2.2');
    assert.deepEqual(r.two, [1.6, 1.6, 1.6], 'Bo gone, two standing: x1.6');
    assert.notDeepEqual(r.canary, [1.6, 1.6, 1.6], 'canary: spawned as if solo, the judge fails');
    await noErrors();
});

// ---------------------------------------------------------------- slow and hidden tabs (Last Stand's steady steps)

test('a hidden host tab keeps the world going for everyone (canary: without steady steps it stops)', T, async () => {
    await party(['Host', 'Ann'], 'ping=100&jitter=20');
    const r = await run(async () => {
        H.godMode();
        H.spawnEnemies(60);
        await H.step(60);
        const [host, ann] = H.W.map(w => w.game);
        const out = { tickers: H.W.map(w => !!w.game.net.stopTicker) };
        H.W.forEach(w => w.game.net.stopTicker()); // the test fires them on its own clock
        // Hidden: the host draws nothing; its timer fires 30 times a second
        const hidden = async (steady) => {
            const seq0 = ann.net.client.lastSeq;
            const gt0 = host.gameTime;
            const steps0 = host.steadySteps || 0;
            await H.stepEach(180, (i, idx) => idx === 0 ? (steady && i % 2 === 1 ? 'steady' : null) : 'frame');
            return {
                snapshots: ann.net.client.lastSeq - seq0,
                hostTime: host.gameTime - gt0,
                steps: (host.steadySteps || 0) - steps0
            };
        };
        out.steady = await hidden(true);
        out.canary = await hidden(false);
        await H.step(30); // visible again
        out.drift = H.enemyDrift();
        return out;
    });
    assert.deepEqual(r.tickers, [true, true], 'every online game runs the steady step timer');
    assert.ok(r.steady.steps >= 85, `the host stepped without drawing (${r.steady.steps} steps in 3 s)`);
    assert.ok(r.steady.snapshots >= 25, `Ann kept getting the world: ${r.steady.snapshots} snapshots in 3 s`);
    assert.ok(r.steady.hostTime > 300, `and the host's clock ran (${Math.round(r.steady.hostTime)})`);
    assert.equal(r.canary.hostTime, 0, 'canary: with no steady steps a hidden host stands still');
    assert.ok(r.canary.snapshots <= 1, `and sends nothing (${r.canary.snapshots} was already on the wire)`);
    assert.ok(r.drift.median < 8, `enemies still agree afterwards (median ${r.drift.median.toFixed(1)})`);
    await noErrors();
});

test('a peer drawing at 2 fps still reports on time: the host sees it move smoothly (canary: frames only)', T, async () => {
    await party(['Host', 'Ann'], 'ping=100&jitter=20');
    const r = await run(async () => {
        H.godMode();
        const [host, ann] = H.W.map(w => w.game);
        const annOnHost = host.players[1];
        H.W.forEach(w => w.game.net.stopTicker()); // the test fires them on its own clock
        const press = (down) => H.W[1].dispatchEvent(new H.W[1].KeyboardEvent(down ? 'keydown' : 'keyup', { key: 'd', code: 'KeyD' }));
        const walk = async (steady) => {
            const reports = [];
            const onState = host.net.host.onState.bind(host.net.host);
            host.net.host.onState = (seat, msg) => { reports.push(H.now); onState(seat, msg); };
            const x0 = annOnHost.x;
            let worstJump = 0;
            let stalls = 0;
            let last = annOnHost.x;
            press(true);
            // Ann draws a frame every 30 (2 fps); her steady timer fires at 30 Hz
            await H.stepEach(180, (i, idx) => {
                if (idx === 0) {
                    const step = Math.abs(annOnHost.x - last);
                    worstJump = Math.max(worstJump, step);
                    // Once she is under way (past the first report's round trip), the copy never stands still
                    if (i >= 30 && step < 0.5) stalls++;
                    last = annOnHost.x;
                    return 'frame';
                }
                if (i % 30 === 0) return 'frame';
                return steady && i % 2 === 1 ? 'steady' : null;
            });
            press(false);
            await H.step(30);
            host.net.host.onState = onState;
            const gaps = reports.slice(1).map((t, i) => t - reports[i]);
            return { reports: reports.length, maxGap: Math.max(...gaps), moved: annOnHost.x - x0, worstJump, stalls };
        };
        return { steady: await walk(true), canary: await walk(false) };
    });
    assert.ok(r.steady.reports >= 35, `the host heard from Ann ${r.steady.reports} times in 3 s`);
    assert.ok(r.steady.maxGap < 250, `never more than a quarter second apart (${Math.round(r.steady.maxGap)} ms)`);
    assert.ok(r.steady.moved > 200, `and saw her walk (${Math.round(r.steady.moved)})`);
    // Smoothly: no frame more than twice her walking speed (the copy eases onto her first reports, ~10 at
    // most, but never takes a whole report at once), and never standing still while she walks
    assert.ok(r.steady.worstJump < 12, `at most ${r.steady.worstJump.toFixed(1)} units in a frame (she walks ~6)`);
    assert.equal(r.steady.stalls, 0, 'the copy never stalls while she walks');
    assert.ok(r.canary.maxGap >= 450, `canary: on frames alone her reports come half a second apart (${Math.round(r.canary.maxGap)} ms)`);
    assert.ok(r.canary.stalls > 20, `canary: and her copy stands still between them (${r.canary.stalls} frames)`);
    await noErrors();
});

test('enemy shots and pickups: replayed on peers; a pickup goes to whoever walks over it', T, async () => {
    await party(['Host', 'Ann']);
    const r = await run(async () => {
        H.godMode();
        const host = H.W[0].game;
        const ann = H.W[1].game;
        // Nobody shoots back (autoshoot would kill it first)
        H.W.forEach(w => { w.game.autoshootEnabled = false; });
        // A shooter in range of Ann starts its burst
        host.enemySpawner.createEnemy(ann.player.x + 250, ann.player.y, 'shooter', 1);
        let enemyShotsOnAnn = 0, enemyShotsOnHost = 0, received = 0, sentKinds = [];
        const cl = ann.net.client;
        const ab = cl._applyBullets.bind(cl);
        cl._applyBullets = (snap) => { received += snap.bulletSpawns.length; ab(snap); };
        const ons = host.bulletManager.onSpawn;
        host.bulletManager.onSpawn = (b) => { sentKinds.push(`${b.isPlayer}/${b.enemyType}/${b.maxDistance}`); ons(b); };
        await H.step(260, () => {
            enemyShotsOnAnn = Math.max(enemyShotsOnAnn, ann.bulletManager.bullets.filter(b => !b.isPlayer).length);
            enemyShotsOnHost = Math.max(enemyShotsOnHost, host.bulletManager.bullets.filter(b => !b.isPlayer).length);
        });
        const shooter = host.enemies.find(e => e.type === 'shooter');
        // An XP orb dropped near Ann (on her feet it is taken before any snapshot)
        const xp0 = host.players[1].xp + host.players[1].level * 1000;
        host.itemManager._spawn(ann.player.x + 60, ann.player.y, 'xp', 0, 0, 1); // inside the magnet
        const id = host.itemManager.items[host.itemManager.items.length - 1].netId;
        let seenOnAnn = false;
        await H.step(120, () => { if (ann.net.client.itemMap.has(id)) seenOnAnn = true; });
        return {
            enemyShotsOnAnn, enemyShotsOnHost, received, sentKinds: sentKinds.slice(0, 5).join(','),
            shooterInfo: shooter ? `state ${shooter.shooterState} dist ${Math.round(Math.hypot(shooter.x - host.players[1].x, shooter.y - host.players[1].y))} dying ${shooter.isDying}` : 'none',
            seenOnAnn,
            goneEverywhere: !host.itemManager.items.some(i => i.netId === id) && !ann.net.client.itemMap.has(id),
            xpGained: host.players[1].xp + host.players[1].level * 1000 > xp0,
            annSeesXp: Math.abs(ann.player.xp - host.players[1].xp) < 1e-6
        };
    });
    assert.ok(r.enemyShotsOnHost > 0, `the shooter fires on the host (${r.shooterInfo})`);
    assert.ok(r.enemyShotsOnAnn > 0, `the shooter's shots fly on Ann's screen (${r.received} received; ${r.sentKinds})`);
    assert.ok(r.seenOnAnn, 'the orb appears for Ann');
    assert.ok(r.goneEverywhere, 'and is gone for everyone once collected');
    assert.ok(r.xpGained, 'XP is gained');
    assert.ok(r.annSeesXp, 'Ann\'s XP bar shows the host\'s number');
    await noErrors();
});

