// End-to-end online co-op, level-ups, the menu, revives and the end of a run: real games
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

// ---------------------------------------------------------------- level-ups

test('level-up: all pick at once, see each other\'s picks, 2 s summary, gradual unpause; same skill pool', T, async () => {
    await party(['Host', 'Ann', 'Bo', 'Cy'], 'ping=120&jitter=30');
    const r = await run(async () => {
        H.godMode();
        const host = H.W[0].game;
        // Cy is down: forfeits this pick
        const cy = host.players[3];
        delete cy.takeDamage;
        cy.takeDamage(99999);
        await H.step(20);
        host.players.forEach(p => { if (p.addXP(p.xpToLevel)) host.net.levelUp.hostOnLevelUp(p); });
        await H.stepUntil(() => H.W.slice(0, 3).every(w => w.document.querySelectorAll('.skill-option').length >= 3), 'cards for the three standing players', 900);
        const out = {
            paused: H.W.map(w => w.game.state),
            cyCards: H.W[3].document.querySelectorAll('.skill-option').length,
            cyPanel: H.text(H.W[3], '#net-picks'),
            offered: H.W.slice(0, 3).map(w => [...w.document.querySelectorAll('.skill-option h3')].map(h => h.innerText))
        };
        const t0 = H.now;
        // Ann and Bo pick; the host is still choosing
        H.W[1].document.querySelectorAll('.skill-option')[0].click();
        H.W[2].document.querySelectorAll('.skill-option')[1].click();
        await H.stepUntil(() => /Choosing/.test(H.text(H.W[1], '#net-picks') || '') && /Choosing/.test(H.text(H.W[2], '#net-picks') || ''), 'Ann and Bo to see who is choosing', 600);
        out.annPanel = H.text(H.W[1], '#net-picks');
        out.stillPaused = H.W.map(w => w.game.state);
        H.W[0].document.querySelectorAll('.skill-option')[2].click();
        const clickAt = H.now;
        out.timeline = [];
        let firstIn = 0; // the round completes: the first screen shows every pick
        const seen = () => H.W.map(w => (/All picks in/i.test(H.text(w, '#net-picks') || '') ? 'A' : '-') + w.game.state[0]).join('');
        await H.stepUntil(() => {
            out.timeline.push(`${Math.round(H.now - clickAt)}:${seen()}`);
            if (!firstIn && H.W.some(w => /All picks in/i.test(H.text(w, '#net-picks') || ''))) firstIn = H.now;
            return H.W.every(w => /All picks in/i.test(H.text(w, '#net-picks') || ''));
        }, 'everyone to see all picks', 600);
        out.summary = H.W.map(w => H.text(w, '#net-picks'));
        await H.stepUntil(() => {
            out.timeline.push(`${Math.round(H.now - clickAt)}:${seen()}`);
            return H.W.every(w => w.game.state === 'playing');
        }, 'play to resume', 600);
        out.heldMs = H.now - firstIn; // (a player's own card flight may hide it for them at first)
        out.dilationAtResume = H.W.map(w => w.game.timeDilation);
        await H.step(45);
        out.dilationMid = H.W[1].game.timeDilation;
        await H.step(90);
        out.dilationEnd = H.W.map(w => w.game.timeDilation);
        out.builds = H.W.map(w => JSON.stringify(H.players()[H.W.indexOf(w)].map(p => p.skills)));
        out.roundMs = H.now - t0;
        return out;
    });
    assert.deepEqual(r.paused, ['paused', 'paused', 'paused', 'paused'], 'the world pauses for everyone');
    assert.equal(r.cyCards, 0, 'the downed player gets no cards');
    assert.match(r.cyPanel, /Cy \(you\) Downed: no pick/);
    for (const names of r.offered) {
        assert.ok(names.length >= 3);
        assert.ok(!names.includes('Personal Light'), 'the local-P2-only skill is never offered online');
    }
    assert.match(r.annPanel, /Waiting for picks/i);
    assert.match(r.annPanel, /Host Choosing…/);
    assert.match(r.annPanel, /Ann \(you\) \S/);
    assert.deepEqual(r.stillPaused, ['paused', 'paused', 'paused', 'paused']);
    for (const s of r.summary) assert.doesNotMatch(s, /Choosing/);
    assert.ok(r.heldMs >= 1950 && r.heldMs <= 2300, `all picks shown for ~2 s (${Math.round(r.heldMs)} ms) ${r.timeline.filter((_, i) => i % 6 === 0).join(' ')}`);
    r.dilationAtResume.forEach(d => assert.ok(d < 0.1, `resumes from a near stop (${d})`));
    assert.ok(r.dilationMid > 0.1 && r.dilationMid < 0.95, `then speeds up (${r.dilationMid})`);
    r.dilationEnd.forEach(d => assert.equal(d, 1));
    assert.equal(new Set(r.builds).size, 1, 'every game agrees on every build');
    const builds = JSON.parse(r.builds[0]);
    assert.equal(builds.filter(b => Object.keys(b).length === 1).length, 3, 'three picks made');
    assert.deepEqual(builds[3], {}, 'the downed player picked nothing');
    await noErrors();
});

test('autoshoot fires on every screen after a level-up round, as before it', T, async () => {
    await party(['Host', 'Ann']);
    const r = await run(async () => {
        await H.noWaves();
        H.godMode();
        const games = H.W.map(w => w.game);
        // Each player's own shots, counted on their own screen
        const shots = games.map(g => {
            const n = { v: 0 };
            const make = g.bulletManager.createPlayerBullets.bind(g.bulletManager);
            g.bulletManager.createPlayerBullets = (p) => { if (p === g.player) n.v++; return make(p); };
            return n;
        });
        // A tank that never dies stands beside each player
        for (const g of games) {
            const t = await H.still('tank', g.player.x + 150, g.player.y);
            t.health = t.maxHealth = 1e9;
        }
        const fire = async () => {
            shots.forEach(n => { n.v = 0; });
            await H.step(240);
            return shots.map(n => n.v);
        };
        const state = () => games.map(g => ({ state: g.state, dil: g.timeDilation, auto: g.autoshootEnabled,
            override: g.autoshootOverrideTimer, mouse: g.input.mouseDown, target: !!g.targetingSystem.findTarget(g.player),
            fireTimer: g.player.fireTimer, firing: g.net.isHost ? g.net.host.hostFiring : g.net.client.firing }));
        const out = { before: await fire(), stateBefore: state() };
        const host = games[0];
        host.players.forEach(p => { if (p.addXP(p.xpToLevel)) host.net.levelUp.hostOnLevelUp(p); });
        await H.stepUntil(() => H.W.every(w => w.document.querySelectorAll('.skill-option').length >= 3), 'cards', 900);
        H.W.forEach(w => w.document.querySelectorAll('.skill-option')[0].click());
        await H.stepUntil(() => games.every(g => g.state === 'playing' && g.timeDilation === 1), 'play to resume', 1200);
        out.after = await fire();
        out.stateAfter = state();
        return out;
    });
    r.before.forEach((n, i) => assert.ok(n > 5, `player ${i} autoshoots before the round (${n}) ${JSON.stringify(r.stateBefore[i])}`));
    r.after.forEach((n, i) => assert.ok(n > 5, `player ${i} autoshoots after the round (${n}) ${JSON.stringify(r.stateAfter[i])}`));
    await noErrors();
});

test('a key held as a game\'s window loses focus is let go: the player stops (two windows on one PC)', T, async () => {
    await party(['Host', 'Ann']);
    const r = await run(async () => {
        await H.noWaves();
        H.godMode();
        H.noLevelUps();
        const annWin = H.W[1];
        const ann = annWin.game.player;
        const walked = async (n) => {
            const x = ann.x, y = ann.y;
            await H.step(n);
            return Math.round(Math.hypot(ann.x - x, ann.y - y));
        };
        annWin.dispatchEvent(new annWin.KeyboardEvent('keydown', { key: 'd', code: 'KeyD' }));
        const holding = await walked(60);
        // Focus goes to the other window: its key-up never reaches this one
        const stillHeld = await walked(30); // canary: until then it walks on
        annWin.dispatchEvent(new annWin.Event('blur'));
        await H.step(10); // slowing to a stop
        const afterBlur = await walked(60);
        // And the host's own keys never move her
        H.W[0].dispatchEvent(new H.W[0].KeyboardEvent('keydown', { key: 'w', code: 'KeyW' }));
        const hostKeys = await walked(60);
        H.W[0].dispatchEvent(new H.W[0].KeyboardEvent('keyup', { key: 'w', code: 'KeyW' }));
        return { holding, stillHeld, afterBlur, hostKeys };
    });
    assert.ok(r.holding > 50, `holding D walks (${r.holding})`);
    assert.ok(r.stillHeld > 20, `canary: with no blur it keeps walking (${r.stillHeld})`);
    assert.ok(r.afterBlur <= 2, `after the window loses focus she stands still (${r.afterBlur})`);
    assert.ok(r.hostKeys <= 2, `the host's keys don't move her (${r.hostKeys})`);
    await noErrors();
});

// ---------------------------------------------------------------- menu, revive, end

test('ESC opens the menu for that player only: the world keeps running, no restart, no freeze', T, async () => {
    await party(['Host', 'Ann']);
    const r = await run(async () => {
        H.godMode();
        const ann = H.W[1];
        const key = (w, k) => w.dispatchEvent(new w.KeyboardEvent('keydown', { key: k }));
        const gt0 = H.W.map(w => w.game.gameTime);
        key(ann, 'Escape');
        await H.step(60);
        const out = {
            menu: H.W.map(w => H.visible(w, 'pause-modal')),
            states: H.W.map(w => w.game.state),
            advanced: H.W.map((w, i) => w.game.gameTime - gt0[i]),
            restartShown: ann.getComputedStyle(ann.document.getElementById('restart-pause-btn')).display !== 'none',
            exitText: H.label(ann, '#exit-pause-btn .btn-label'),
            resumeText: H.label(ann, '#resume-btn .btn-label')
        };
        // Keys pressed under the menu do not move Ann
        const x0 = ann.game.player.x;
        ann.dispatchEvent(new ann.KeyboardEvent('keydown', { key: 'd' }));
        await H.step(30);
        ann.dispatchEvent(new ann.KeyboardEvent('keyup', { key: 'd' }));
        out.movedUnderMenu = Math.abs(ann.game.player.x - x0);
        key(ann, 'Escape');
        await H.step(5);
        out.menuAfter = H.visible(ann, 'pause-modal');
        key(H.W[0], ' ');
        await H.step(5);
        out.afterSpace = H.W[0].game.state;
        return out;
    });
    assert.deepEqual(r.menu, [false, true]);
    assert.deepEqual(r.states, ['playing', 'playing']);
    r.advanced.forEach(a => assert.ok(a > 30, `time runs on (${a})`));
    assert.equal(r.restartShown, false);
    assert.equal(r.exitText, 'Leave Room');
    assert.equal(r.resumeText, 'Back to Game');
    assert.ok(r.movedUnderMenu < 0.5, 'no walking behind the menu');
    assert.equal(r.menuAfter, false);
    assert.equal(r.afterSpace, 'playing', 'Quick Freeze is off online');
    await noErrors();
});

test('revive: a downed player is revived by a teammate holding E', T, async () => {
    await party(['Host', 'Ann', 'Bo'], 'ping=100&jitter=20');
    const r = await run(async () => {
        const host = H.W[0].game;
        const victim = host.players[0];
        victim.shieldActive = false;
        victim.takeDamage(99999);
        H.W[0].game.players.slice(1).forEach(p => { p.takeDamage = () => false; });
        await H.step(30);
        const out = {
            downedEverywhere: H.players().map(list => list[0].isDowned),
            bannerHost: H.text(H.W[0], '#downed-banner') || H.text(H.W[0], '.downed-banner'),
            bannerBo: H.text(H.W[2], '#downed-banner') || H.text(H.W[2], '.downed-banner')
        };
        const bo = H.W[2];
        const press = (k, down) => bo.dispatchEvent(new bo.KeyboardEvent(down ? 'keydown' : 'keyup', { key: k }));
        // Bo stands beside the host (placed after each frame's own movement)
        out.prompt = false;
        await H.step(4, () => {
            bo.game.player.x = host.players[0].x + 40;
            bo.game.player.y = host.players[0].y;
            out.prompt = out.prompt || H.visible(bo, 'revive-prompt');
        });
        // Cassette's No One Left Behind trophy goes to the reviver's game alone (js/cassette/CassetteProgress.js)
        const revives = [0, 0, 0];
        H.W.forEach((w, i) => { w.game.cassette.onRevive = () => { revives[i]++; }; });
        press('e', true);
        await H.stepUntil(() => !host.players[0].isDowned, 'the host to be revived', 400);
        press('e', false);
        await H.step(30);
        out.revivedEverywhere = H.players().map(list => !list[0].isDowned);
        out.health = host.players[0].health;
        out.revivesByGuest = [...revives];

        // Then the host revives Ann
        // The host downs her copy, as it did its own player above (its blow-proofing lifted for her alone)
        const annOnHost = host.players[1];
        delete annOnHost.takeDamage;
        annOnHost.shieldActive = false;
        annOnHost.takeDamage(99999);
        annOnHost.takeDamage = () => false;
        await H.stepUntil(() => host.players[1].isDowned, 'Ann to be down on the host', 200);
        const hostPress = (k, down) => H.W[0].dispatchEvent(new H.W[0].KeyboardEvent(down ? 'keydown' : 'keyup', { key: k }));
        hostPress('e', true);
        for (let i = 0; i < 400 && host.players[1].isDowned; i++) {
            await H.step(1, () => { host.player.x = host.players[1].x + 40; host.player.y = host.players[1].y; });
        }
        out.annRevived = !host.players[1].isDowned;
        hostPress('e', false);
        await H.step(30);
        out.revivesByHost = [...revives];
        return out;
    });
    assert.deepEqual(r.downedEverywhere, [true, true, true]);
    assert.match(r.bannerHost, /Host is down/i);
    assert.match(r.bannerHost, /Hang on/i);
    assert.match(r.bannerBo, /Come revive — hold \[E\]/i);
    assert.equal(r.prompt, true, 'Bo is offered the revive');
    assert.deepEqual(r.revivedEverywhere, [true, true, true]);
    assert.ok(r.health > 0);
    assert.deepEqual(r.revivesByGuest, [0, 0, 1], 'the trophy is Bo\'s, the guest who held E');
    assert.equal(r.annRevived, true, 'the host revives Ann');
    assert.deepEqual(r.revivesByHost, [1, 0, 1], 'then the host\'s');
    await noErrors();
});

test('game over: when all are down every game ends together; souls are banked; back to the lobby; a second run starts clean', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        const host = H.W[0].game;
        host.kills = 23;
        const souls0 = H.W.map(w => w.game.metaProgress.souls || 0);
        await H.step(40);
        host.players.forEach(p => { p.shieldActive = false; p.takeDamage(99999); });
        await H.stepUntil(() => H.W.every(w => w.game.state === 'gameover'), 'game over everywhere', 400);
        const out = {
            modal: H.W.map(w => H.visible(w, 'gameover-modal')),
            restart: H.W.map(w => H.label(w, '#restart-btn')),
            exit: H.W.map(w => H.label(w, '#gameover-exit-btn')),
            soulsGained: H.W.map((w, i) => (w.game.metaProgress.souls || 0) - souls0[i]),
            kills: H.W.map(w => w.game.kills)
        };
        H.W.forEach(w => w.document.getElementById('restart-btn').click());
        await H.step(5);
        out.lobby = H.W.map(w => H.visible(w, 'online-modal'));
        out.netAfter = H.W.map(w => !!w.game.net);
        out.rosterAfter = H.text(H.W[2], '#online-roster');
        H.W[0].document.getElementById('online-start-btn').click();
        await H.stepUntil(() => H.W.every(w => w.game.state === 'playing'), 'the second run', 300);
        await H.step(30);
        out.second = H.W.map(w => ({
            level: w.game.player.level, health: Math.round(w.game.player.health), kills: w.game.kills,
            downed: w.game.players.some(p => p.isDowned)
        }));
        return out;
    });
    assert.deepEqual(r.modal, [true, true, true]);
    assert.deepEqual(r.restart, ['Back to Lobby', 'Back to Lobby', 'Back to Lobby']);
    assert.deepEqual(r.exit, ['Main Menu', 'Main Menu', 'Main Menu']);
    assert.deepEqual(r.kills, [23, 23, 23], 'everyone ends on the host\'s numbers');
    assert.equal(new Set(r.soulsGained).size, 1, `everyone banks the same souls (${r.soulsGained})`);
    assert.ok(r.soulsGained[0] >= 4, 'souls from 23 kills');
    assert.deepEqual(r.lobby, [true, true, true]);
    assert.deepEqual(r.netAfter, [false, false, false]);
    assert.match(r.rosterAfter, /Host.*Ann.*Bo/);
    for (const s of r.second) assert.deepEqual(s, { level: 1, health: s.health, kills: 0, downed: false });
    await noErrors();
});

test('leaving: a peer who leaves mid-run leaves a body; one who leaves mid-level-up is not waited for', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        H.godMode();
        const host = H.W[0].game;
        host.players.forEach(p => { if (p.addXP(p.xpToLevel)) host.net.levelUp.hostOnLevelUp(p); });
        await H.stepUntil(() => H.W.every(w => w.document.querySelectorAll('.skill-option').length >= 3), 'cards', 900);
        H.W[0].document.querySelectorAll('.skill-option')[0].click();
        H.W[1].document.querySelectorAll('.skill-option')[0].click();
        await H.step(120);
        // Bo leaves through the menu while everyone waits on Bo's pick
        H.W[2].game.ui.online.leaveToMenu();
        H.W = H.W.slice(0, 2); // Bo's game is out of the room; step only the others
        await H.stepUntil(() => /All picks in/i.test(H.text(H.W[1], '#net-picks') || ''), 'the round to stop waiting for Bo', 300);
        const summary = H.text(H.W[1], '#net-picks');
        await H.stepUntil(() => H.W.every(w => w.game.state === 'playing'), 'play to resume without Bo', 600);
        await H.step(30);
        const bo = host.players[2];
        return {
            summary,
            boBody: { downed: bo.isDowned, bledOut: bo.isBledOut, left: bo.netLeft, revivable: bo.canBeRevived },
            annSeesBo: { left: H.W[1].game.players[2].netLeft },
            stillRunning: H.W.map(w => w.game.state)
        };
    });
    assert.match(r.summary, /Bo Left the game/);
    assert.deepEqual(r.boBody, { downed: true, bledOut: true, left: true, revivable: false });
    assert.deepEqual(r.annSeesBo, { left: true });
    assert.deepEqual(r.stillRunning, ['playing', 'playing']);
    await noErrors();
});

test('leaving: when the host leaves the run ends for everyone, saying why', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        H.W[0].game.ui.online.leaveToMenu();
        const peers = H.W.slice(1);
        H.W = peers;
        await H.stepUntil(() => peers.every(w => w.game.state === 'gameover'), 'game over for the peers', 300);
        const out = {
            reason: peers.map(w => H.text(w, '#gameover-modal .go-subtitle')),
            restart: peers.map(w => H.label(w, '#restart-btn'))
        };
        peers.forEach(w => w.document.getElementById('restart-btn').click());
        await H.step(5);
        out.menu = peers.map(w => H.visible(w, 'start-screen'));
        out.net = peers.map(w => !!w.game.net);
        return out;
    });
    assert.deepEqual(r.reason, ['The host left the room', 'The host left the room']);
    assert.deepEqual(r.menu, [true, true], 'the room is gone, so back to the main menu');
    assert.deepEqual(r.net, [false, false]);
    await noErrors();
});

