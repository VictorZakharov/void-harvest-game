// Cassette's boards, trophies, events, sections and bug-report state end to end
// (js/cassette/CassetteProgress.js): the Cassette build (development mode) in headless Edge/Chrome,
// with Cassette's SDK swapped for a stand-in that answers like the real one and records every call.
//
//   npm run test:e2e -- cassette           (with cassette-mastery; E2E_BROWSER=chrome for Chrome)
//
// The real SDK answers null outside Cassette's frame, so only an uploaded build exercises it live.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, calls, playRun } from './cassette-setup.mjs';

/** Waits until Cassette was told a section of this shape. */
const named = (page, shape) => page.waitForFunction((re) => window.__fake.calls.some(c => c[0] === 'section' && new RegExp(re).test(c[1])),
    shape.source, { timeout: 30000 });

test('a solo run names its sections, tracks its start, earns trophies mid-run with a toast', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        assert.equal(await page.evaluate(() => navigator.webdriver), false, 'this page plays as a person\'s browser');
        await page.waitForFunction(() => window.__fake.calls.some(c => c[0] === 'section'), null, { timeout: 10000 });
        assert.deepEqual((await calls(page, 'section')).map(c => c[1]), ['menu'], 'the menu, named once');
        await playRun(page, { wave: 10, end: null });
        await named(page, /^(high|low)\.solo\.wave-4-10$/); // once the loading screen's own section is over
        const sections = (await calls(page, 'section')).map(c => c[1]);
        assert.ok(sections.some(s => /^(high|low)\.solo\.wave-4-10$/.test(s)), sections.join());
        assert.ok(!sections.includes('auto'), `a player's run is never marked auto: ${sections.join()}`);
        const start = (await calls(page, 'track')).find(c => c[1] === 'run_start');
        assert.ok(start && start[2].mode === 'solo' && start[2].custom === false, JSON.stringify(start));
        assert.equal(start[2].auto, undefined, 'events of a player carry no auto mark');
        // Each wave reached is its own event, once: wave_2 .. wave_10 (run_start stands for wave 1)
        const waves = (await calls(page, 'track')).filter(c => /^wave_/.test(c[1]));
        assert.deepEqual(waves.map(c => c[1]), ['wave_2', 'wave_3', 'wave_4', 'wave_5', 'wave_6', 'wave_7', 'wave_8', 'wave_9', 'wave_10']);
        assert.equal(waves[0][2].mode, 'solo');
        await page.evaluate(() => window.game.cassette.tick());
        assert.equal((await calls(page, 'track')).filter(c => /^wave_/.test(c[1])).length, 9, 'told once');
        const unlocks = (await calls(page, 'unlock')).map(c => c[1]);
        for (const id of ['wave-3', 'untouchable', 'ghost', 'wave-10']) assert.ok(unlocks.includes(id), `${id} in ${unlocks}`);
        assert.equal(new Set(unlocks).size, unlocks.length, 'each once');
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
        // Every event of a script's browser carries auto: true, so Cassette's breakdowns set the owner's checks apart
        const tracked = await calls(page, 'track');
        assert.ok(tracked.length >= 4, tracked.map(c => c[1]).join());
        assert.deepEqual(tracked.filter(c => c[2].auto !== true).map(c => c[1]), [], 'each marked auto');
        // It marks the session and nothing else: the run still posts and earns
        const submits = (await calls(page, 'submit')).map(c => c[1]);
        assert.ok(submits.includes('kills-solo') && submits.includes('survival'), submits.join());
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

for (const automated of [false, true]) {
    test(`local co-op: ${automated ? 'an automated browser reports auto' : 'a player gets coop.wave-4-10'}`, { timeout: 180000 }, async () => {
        const { ctx, page, errors } = await open({ automated });
        try {
            await page.click('#multiplayer-btn');
            await page.click('#lobby-modal #start-coop-btn');
            await page.waitForFunction(() => window.game.state === 'playing' && window.game.players.length === 2, null, { timeout: 30000 });
            await page.evaluate(() => { window.game.wave = 6; window.game.cassette.tick(); });
            await named(page, automated ? /^auto$/ : /^(high|low)\.coop\.wave-4-10$/);
            const sections = (await calls(page, 'section')).map(c => c[1]);
            if (automated) assert.deepEqual(sections, ['auto']);
            else {
                assert.equal(sections[0], 'menu');
                assert.ok(sections.some(s => /^(high|low)\.coop\.wave-4-10$/.test(s)), sections.join());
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
        for (const id of ['survivor', want, 'kills-500', 'kills-800', 'wave-25']) assert.ok(unlocks.includes(id), `${id} in ${unlocks}`);
        assert.ok(!unlocks.includes('coop-win'));
        const survival = (await calls(page, 'submit')).find(c => c[1] === 'survival');
        assert.equal(survival[2], 600000);
    } finally { await ctx.close(); }
});

test('the in-run and menu trophies: each earned by its own deed, once', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        // Upgrades bought (any, then all): Soul Trader, Fully Awakened
        await page.evaluate(async () => { window.game.cassette.onUpgrades(); await new Promise(r => setTimeout(r, 50)); });
        let unlocks = (await calls(page, 'unlock')).map(c => c[1]);
        assert.ok(!unlocks.includes('first-upgrade'), 'nothing bought yet');
        await page.evaluate(async () => {
            const ups = window.game.metaProgress.upgrades;
            for (const id of ['start_damage', 'start_health', 'start_speed', 'xp_gain']) ups[id] = 9;
            window.game.cassette.onUpgrades();
            await new Promise(r => setTimeout(r, 50));
        });
        unlocks = (await calls(page, 'unlock')).map(c => c[1]);
        for (const id of ['first-upgrade', 'max-upgrades']) assert.ok(unlocks.includes(id), `${id} in ${unlocks}`);
        await page.evaluate(() => { window.game.metaProgress.upgrades = {}; });

        await playRun(page, { wave: 4, end: null });
        const before = (await calls(page, 'unlock')).length;
        await page.evaluate(async () => {
            const g = window.game, p = g.player, c = g.cassette;
            const step = async () => { c.tick(); await new Promise(r => setTimeout(r, 30)); };
            // Close Call: under 10% health, then the next wave
            p.health = p.maxHealth * 0.05; await step();
            g.wave = 5; await step();
            // Deep Freeze: frozen in place (four 25% ice slows) for 1.5 s is not enough; for 2 s, then alive at the
            // next wave, is (not before that wave)
            p.health = p.maxHealth;
            const ice = () => Array.from({ length: 4 }, () => ({ amount: 0.25, timer: 999 }));
            const hold = async (secs) => {
                p.slowEffects = ice(); await step();
                g.gameTime += secs * 60; await step();
                p.slowEffects = []; await step();
            };
            const freezes = () => window.__fake.calls.filter(c => c[0] === 'unlock' && c[1] === 'deep-freeze').length;
            await hold(1.5);
            g.wave++; await step();
            window.__shortFreeze = freezes();
            await hold(2);
            window.__beforeWave = freezes();
            g.wave++; await step();
            // Growing Stronger: level 10
            p.level = 10; await step();
            // Weathered: a storm comes and goes
            g.weather.weatherState = 'active'; await step();
            g.weather.weatherState = 'none'; await step();
            // Grandmaster: three skills to the top; Field Medic: five revives
            for (const id of ['damage', 'firerate', 'speed']) {
                const s = { id, maxLevel: 5 };
                c.onSkillPicked(s, 5);
            }
            for (let i = 0; i < 5; i++) c.onRevive();
            await new Promise(r => setTimeout(r, 100));
        });
        unlocks = (await calls(page, 'unlock')).slice(before).map(c => c[1]);
        for (const id of ['close-call', 'deep-freeze', 'level-10', 'weathered', 'grandmaster', 'field-medic'])
            assert.ok(unlocks.includes(id), `${id} in ${unlocks}`);
        for (const id of ['grandmaster', 'field-medic', 'close-call'])
            assert.equal(unlocks.filter(u => u === id).length, 1, `${id} once`);
        assert.ok(!unlocks.includes('ghost'), 'not at wave 10');
        assert.equal(await page.evaluate(() => window.__shortFreeze), 0, 'canary: 1.5 s frozen earns no Deep Freeze');
        assert.equal(await page.evaluate(() => window.__beforeWave), 0, 'not until the next wave');

        // Void Conqueror: a win in the last biome while the other two are held
        await page.evaluate(() => { window.__fake.unlocked['win-plains'] = window.__fake.unlocked['win-tundra'] = window.__fake.unlocked['win-wasteland'] = true; });
        await page.evaluate(() => window.game.sessionManager.win());
        await page.waitForFunction(() => window.game.cassette.lastResult && !window.game.cassette.lastResult.loading, null, { timeout: 15000 });
        unlocks = (await calls(page, 'unlock')).map(c => c[1]);
        assert.ok(unlocks.includes('all-biomes'), unlocks.join());
        // No tanky skill picked and nothing bought: the hidden niche wins too
        for (const id of ['glass-cannon', 'self-made']) assert.ok(unlocks.includes(id), `${id} in ${unlocks}`);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('Deep Freeze: frozen 2 s in the last wave, then a win, counts', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await playRun(page, { wave: 40, kills: 600, seconds: 590, end: null });
        await page.evaluate(async () => {
            const g = window.game, p = g.player, c = g.cassette;
            const step = async () => { c.tick(); await new Promise(r => setTimeout(r, 30)); };
            p.slowEffects = Array.from({ length: 4 }, () => ({ amount: 0.25, timer: 999 })); await step();
            g.gameTime += 2 * 60; await step();
        });
        assert.ok(!(await calls(page, 'unlock')).some(c => c[1] === 'deep-freeze'), 'not before the win');
        await page.evaluate(() => window.game.sessionManager.win());
        await page.waitForFunction(() => window.game.cassette.lastResult && !window.game.cassette.lastResult.loading, null, { timeout: 15000 });
        assert.ok((await calls(page, 'unlock')).some(c => c[1] === 'deep-freeze'));
        assert.deepEqual(errors, []);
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

for (const [reason, how] of [['menu', 'Main Menu in the pause menu'], ['restart', 'Restart in the pause menu'], ['closed', 'the tab closed']]) {
    test(`a run left by ${how} says how far it got (run_quit, ${reason})`, { timeout: 180000 }, async () => {
        const { ctx, page, errors } = await open();
        try {
            await playRun(page, { wave: 4, kills: 12, seconds: 50, end: null });
            if (reason === 'closed') {
                await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
            } else {
                await page.keyboard.press('Escape');
                await page.waitForSelector('#pause-modal:not(.hidden)', { timeout: 10000 });
                await page.click(reason === 'menu' ? '#exit-pause-btn' : '#restart-pause-btn');
                await page.waitForTimeout(300);
            }
            const quits = (await calls(page, 'track')).filter(c => c[1] === 'run_quit');
            assert.equal(quits.length, 1, JSON.stringify(quits));
            const q = quits[0][2];
            assert.equal(q.reason, reason);
            assert.equal(q.wave, 4);
            assert.equal(q.kills, 12);
            assert.equal(q.seconds, 50);
            assert.equal(q.mode, 'solo');
            assert.equal((await calls(page, 'track')).filter(c => c[1] === 'run_end').length, 0, 'no run_end for a run left');
            if (reason === 'restart') {
                // Restart begins a new run: the tab closed then quits that one, at its first wave
                await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 30000 });
                await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
                const again = (await calls(page, 'track')).filter(c => c[1] === 'run_quit');
                assert.equal(again.length, 2);
                assert.equal(again[1][2].reason, 'closed');
                assert.equal(again[1][2].wave, 1);
            } else {
                // The run left, a tab closed after tells nothing more
                await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
                assert.equal((await calls(page, 'track')).filter(c => c[1] === 'run_quit').length, 1, 'once');
            }
            assert.deepEqual(errors, []);
        } finally { await ctx.close(); }
    });
}

test('a run that ends in a death sends run_end and no run_quit, even when the tab then closes', { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open();
    try {
        await playRun(page, { wave: 3, kills: 5, seconds: 40, end: 'death' });
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
        const names = (await calls(page, 'track')).map(c => c[1]);
        assert.equal(names.filter(n => n === 'run_end').length, 1);
        assert.equal(names.filter(n => n === 'run_quit').length, 0);
        assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
});

test('with no run on, a tab closed sends nothing', { timeout: 180000 }, async () => {
    const { ctx, page } = await open();
    try {
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
        assert.equal((await calls(page, 'track')).filter(c => c[1] === 'run_quit').length, 0);
    } finally { await ctx.close(); }
});
