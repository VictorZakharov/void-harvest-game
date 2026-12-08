// End-to-end online co-op: real games (the dev build) in iframes of one
// headless Edge/Chrome page, linked by LocalRooms, stepped together on a
// fake clock (harness.browser.js). Every test starts fresh games.
//
//   npm run test:e2e                       (Edge; E2E_BROWSER=chrome for Chrome)
//
// Judges that could pass vacuously have a canary: the same judge run on a
// deliberately broken game must fail.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.E2E_PORT || 3123);
const BASE = `http://localhost:${PORT}`;

let server;
let browser;
let page;

async function startServer() {
    const cli = join(ROOT, 'node_modules', 'webpack-cli', 'bin', 'cli.js');
    server = spawn(process.execPath, [cli, 'serve', '--mode', 'development', '--port', String(PORT), '--no-open',
        '--no-hot', '--no-live-reload'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    let log = '';
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`dev server did not compile in 120 s:\n${log.slice(-2000)}`)), 120000);
        const onData = (d) => {
            log += d.toString().replace(/\x1b\[[0-9;]*m/g, ''); // no colour codes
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
    browser = await chromium.launch({
        channel: process.env.E2E_BROWSER || 'msedge',
        headless: true,
        args: ['--mute-audio']
    });
    page = await browser.newPage({ viewport: { width: 1300, height: 820 }, bypassCSP: true }); // the blank 404 page forbids scripts
    page.setDefaultTimeout(180000);
    await page.goto(`${BASE}/__e2e`); // a blank page on the game's origin
    await page.addScriptTag({ path: join(ROOT, 'tests', 'e2e', 'harness.browser.js') });
}, { timeout: 240000 });

after(async () => {
    try {
        // A page's worker can hold close() up: never wait on it for long
        if (browser) await Promise.race([browser.close(), new Promise(r => setTimeout(r, 10000))]);
    } finally {
        if (server) {
            server.kill();
            if (process.platform === 'win32') spawn('taskkill', ['/PID', String(server.pid), '/T', '/F']);
        }
        // Whatever is left (a browser that would not close) must not keep the run open
        setTimeout(() => process.exit(process.exitCode || 0), 15000).unref();
    }
});

/** Runs `fn` in the test page (where `H` is the harness). */
const run = (fn, arg) => page.evaluate(fn, arg);

/** Fresh games for `names`, in one room, the run started. */
async function party(names, query = '') {
    await run(async ([n, q]) => { await H.open(n, q); await H.lobby(); await H.start(); }, [names, query]);
}

async function noErrors() {
    const errors = await run(() => H.errors);
    assert.deepEqual(errors, [], 'no errors in any game');
}

const T = { timeout: 300000 };

// ---------------------------------------------------------------- lobby

test('lobby: four players fill the room; only the host can start; a bad code is refused', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Ann', 'Bo', 'Cy']);
        const code = await H.lobby();
        const out = {
            code,
            rosters: H.W.map(w => H.text(w, '#online-roster')),
            start: H.W.map(w => H.visible(w, 'online-start-btn')),
            startEnabled: !H.W[0].document.getElementById('online-start-btn').disabled,
            wait: H.W.map(w => !w.document.getElementById('online-wait').classList.contains('blank')), // (a blank line keeps its height)
            codeShown: H.W.map(w => H.text(w, '#online-code'))
        };
        // A fifth player with a wrong code
        const w = H.W[1];
        const s = w.game.ui.online.session;
        s.leave();
        await w.game.ui.online.act('join', 'QQQQQ');
        out.badCode = H.text(w, '#online-status');
        await w.game.ui.online.act('join', 'AB');
        out.shortCode = H.text(w, '#online-status');
        return out;
    });
    assert.match(r.code, /^[A-Z]{5}$/);
    for (const roster of r.rosters) {
        assert.match(roster, /Host.*HOST.*Ann.*Bo.*Cy/i);
        assert.doesNotMatch(roster, /Open slot/);
    }
    assert.match(r.rosters[2], /Bo YOU/i, 'each player sees which one they are');
    assert.deepEqual(r.start, [true, false, false, false]);
    assert.equal(r.startEnabled, true);
    assert.deepEqual(r.wait, [false, true, true, true]);
    assert.deepEqual(r.codeShown, [r.code, r.code, r.code, r.code]);
    assert.equal(r.badCode, 'No room with that code.');
    assert.equal(r.shortCode, 'Room codes are 5 characters.');
    await noErrors();
});

test('lobby: a player on another game version leaves before the run, and the host cannot start with them', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Old']);
        await H.lobby();
        const host = H.W[0].game.ui.online.session;
        const guest = H.W[1].game.ui.online.session;
        const guestId = guest.room.self.id;
        // Canary for canStart: a peer whose hello names another version
        host.peers.set(guestId, { meta: {}, v: 999 });
        const blocked = !host.canStart();
        host.peers.set(guestId, { meta: {}, v: 1 });
        // The host's hello, as a newer build would send it
        host.send({ t: 'hi', v: 999, meta: {} });
        await H.wait(() => !guest.room, 'old client to leave');
        await H.wait(() => host.lobbyPlayers.length === 1, 'host to see them go');
        return { blocked, notice: H.text(H.W[1], '#online-status') };
    });
    assert.equal(r.blocked, true);
    assert.equal(r.notice, 'That room runs a different version of the game.');
});

test('lobby: players pick nicknames before the start, and the run uses them', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Ann', 'Bo']);
        await H.lobby();
        const type = async (w, text, how) => {
            const input = w.document.getElementById('online-name-input');
            input.focus();
            input.value = text;
            input.dispatchEvent(new w.Event(how === 'enter' ? 'change' : 'input'));
            if (how === 'blur') { input.blur(); input.dispatchEvent(new w.Event('change')); }
        };
        await type(H.W[1], '  Annie   the Bold ', 'blur');
        // Typing alone saves it after a short pause
        await type(H.W[2], 'Bo 🚀', 'pause');
        await H.wait(() => H.W[2].game.ui.online.session.nickname === 'Bo 🚀', 'typed name to settle', 3000);
        await H.wait(() => H.W.every(w => /Annie the Bold/.test(H.text(w, '#online-roster')) && /Bo 🚀/.test(H.text(w, '#online-roster'))),
            'names on every roster');
        const out = { rosters: H.W.map(w => H.text(w, '#online-roster')), stored: sessionStorage.getItem('vh_nickname') };
        await H.start();
        out.names = H.players().map(list => list.map(p => p.netName).join(','));
        out.input = H.W[1].document.getElementById('online-name-input').value;
        return out;
    });
    for (const roster of r.rosters) assert.match(roster, /Host.*Annie the Bold.*Bo 🚀/);
    assert.match(r.rosters[1], /Annie the Bold YOU/i);
    assert.equal(r.stored, 'Bo 🚀', 'kept in the session (the frames share one tab)');
    assert.deepEqual(r.names, ['Host,Annie the Bold,Bo 🚀', 'Host,Annie the Bold,Bo 🚀', 'Host,Annie the Bold,Bo 🚀']);
    assert.equal(r.input, 'Annie the Bold', 'the field shows the cleaned name');
    await noErrors();
});

// ---------------------------------------------------------------- chat

test('lobby: guests press Ready; the host starts only once every guest is ready (canary: Start enabled with one not ready)', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Ann', 'Bo']);
        await H.lobby(); // every guest presses Ready
        const host = H.W[0].game.ui.online.session;
        const start = H.W[0].document.getElementById('online-start-btn');
        const out = { allReady: !start.disabled, cards: H.W.map(w => H.text(w, '#online-roster')) };
        // Bo takes it back: Start is off, and the host is told who it waits for
        H.W[2].document.getElementById('online-ready-btn').click();
        await H.wait(() => !host.canStart(), 'the host to see Bo not ready', 5000);
        await H.wait(() => start.disabled, 'Start to go off', 5000);
        out.notReady = { start: start.disabled, wait: H.text(H.W[0], '#online-wait'), card: H.text(H.W[1], '#online-roster') };
        H.W[2].document.getElementById('online-ready-btn').click();
        await H.wait(() => !start.disabled, 'Start back on', 5000);
        out.readyAgain = !start.disabled;
        out.readyBtn = H.W.map(w => H.visible(w, 'online-ready-btn'));
        return out;
    });
    assert.equal(r.allReady, true);
    for (const cards of r.cards) assert.match(cards, /Host.*HOST.*Ann.*READY.*Bo.*READY/i);
    assert.equal(r.notReady.start, true, 'Start is off while a guest is not ready');
    assert.equal(r.notReady.wait, 'Waiting for Bo to get ready…');
    assert.match(r.notReady.card, /Bo NOT READY/i, 'every lobby shows it');
    assert.equal(r.readyAgain, true);
    assert.deepEqual(r.readyBtn, [false, true, true], 'only guests have Ready');
    await noErrors();
});

test('chat: the lobby talks; lines are text, cleaned, cut to 200 and held to 5 in 5 s on every screen; typing is never the game\'s', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Ann', 'Bo']);
        await H.lobby();
        const lines = (w) => [...w.document.querySelectorAll('#chat .chat-line')].map(l => l.textContent.replace(/\s+/g, ' ').trim());
        const typeChat = (w, text) => {
            const f = w.document.querySelector('#chat .chat-input');
            f.value = text;
            w.document.querySelector('#chat .chat-send').click();
        };
        await H.wait(() => H.W.every(w => !w.document.getElementById('chat').classList.contains('hidden')), 'the chat in every lobby', 5000);
        const out = {
            docked: H.W.map(w => !!w.document.getElementById('chat').closest('#online-chat-slot')),
            notes: H.W.map(w => lines(w).filter(l => /joined/.test(l)))
        };
        // A modified game floods the room past the rules: every other game shows 5
        const bo = H.W[2].game.ui.online.session;
        for (let i = 0; i < 10; i++) bo.room.send({ t: 'chat', text: `flood ${i}` });
        await H.wait(() => [0, 1].every(i => lines(H.W[i]).filter(l => l.startsWith('Bo: flood')).length >= 5), 'the flood to arrive', 5000);
        await new Promise(res => setTimeout(res, 200));
        out.flood = [0, 1].map(i => lines(H.W[i]).filter(l => l.startsWith('Bo: flood')).length);
        // Ann: control characters, markup, a tab
        typeChat(H.W[1], '  hello\u202e   team\t<b>bold</b>  ');
        await H.wait(() => H.W.every(w => lines(w).some(l => l.includes('<b>bold</b>'))), 'Ann\'s line everywhere', 5000);
        out.annLine = H.W.map(w => lines(w).find(l => l.includes('bold')));
        out.boldTags = H.W.map(w => w.document.querySelectorAll('#chat .chat-line b').length);
        out.fieldAfter = H.W[1].document.querySelector('#chat .chat-input').value;
        // Ann: 500 characters, cut to 200
        typeChat(H.W[1], 'x'.repeat(500));
        await H.wait(() => H.W.every(w => lines(w).some(l => l.startsWith('Ann: xxx'))), 'the long line', 5000);
        out.longLen = H.W.map(w => lines(w).find(l => l.startsWith('Ann: xxx')).length - 'Ann: '.length);
        // The host says 7 at once: 5 go, then "Too fast", on its own screen only
        const host = H.W[0].game.ui.online.session;
        out.said = [];
        for (let i = 0; i < 7; i++) out.said.push(host.say(`n${i}`));
        typeChat(H.W[0], 'one more');
        out.hostField = H.W[0].document.querySelector('#chat .chat-input').value;
        await H.wait(() => [1, 2].every(i => lines(H.W[i]).filter(l => /^Host: n\d$/.test(l)).length >= 5), 'the host\'s lines', 5000);
        await new Promise(res => setTimeout(res, 200));
        out.hostLines = [1, 2].map(i => lines(H.W[i]).filter(l => /^Host: n\d$/.test(l)).length);
        out.tooFast = lines(H.W[0]).filter(l => /Too fast/.test(l)).length;
        // Typing is the box's: W in the field never walks, Esc pauses nothing (canary: W outside it does)
        const ann = H.W[1];
        const field = ann.document.querySelector('#chat .chat-input');
        const key = (target, k, code) => {
            target.dispatchEvent(new ann.KeyboardEvent('keydown', { key: k, code, bubbles: true }));
            target.dispatchEvent(new ann.KeyboardEvent('keyup', { key: k, code, bubbles: true }));
        };
        field.dispatchEvent(new ann.KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
        out.wInField = !!ann.game.input.keys.w;
        key(field, 'Escape', 'Escape');
        out.escInField = { escape: ann.game.input.escapePressed, lobby: H.visible(ann, 'online-modal') };
        ann.document.body.dispatchEvent(new ann.KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
        out.wOutside = !!ann.game.input.keys.w;
        ann.document.body.dispatchEvent(new ann.KeyboardEvent('keyup', { key: 'w', code: 'KeyW', bubbles: true }));
        // Bo leaves: the others are told
        bo.leave();
        await H.wait(() => [0, 1].every(i => lines(H.W[i]).some(l => /Bo left the room/.test(l))), 'Bo\'s leave', 5000);
        out.boLines = lines(H.W[2]).length;
        return out;
    });
    assert.deepEqual(r.docked, [true, true, true], 'docked in the lobby\'s chat column');
    assert.deepEqual(r.notes[0], ['Ann joined the room', 'Bo joined the room'], 'the host is told who came in');
    assert.deepEqual(r.notes[1], ['Bo joined the room']);
    assert.deepEqual(r.notes[2], [], 'no "joined" for those already there');
    assert.deepEqual(r.flood, [5, 5], 'a flood past the burst shows 5 on every screen');
    for (const line of r.annLine) assert.equal(line, 'Ann: hello team <b>bold</b>');
    assert.deepEqual(r.boldTags, [0, 0, 0], 'a line is text, never markup');
    assert.equal(r.fieldAfter, '', 'the box empties once sent');
    assert.deepEqual(r.longLen, [200, 200, 200]);
    assert.deepEqual(r.said, ['sent', 'sent', 'sent', 'sent', 'sent', 'tooFast', 'tooFast']);
    assert.equal(r.hostField, 'one more', 'too fast: what was typed is kept');
    assert.deepEqual(r.hostLines, [5, 5]);
    assert.equal(r.tooFast, 1, '"Too fast" said once, on the sender\'s screen');
    assert.equal(r.wInField, false, 'W typed in the chat never reaches the game');
    assert.equal(r.escInField.escape, false, 'Esc in the chat pauses nothing');
    assert.equal(r.escInField.lobby, true, 'nor closes the lobby');
    assert.equal(r.wOutside, true, 'canary: W outside the chat does reach the game');
    assert.equal(r.boLines, 0, 'leaving clears the chat');
    await noErrors();
});

test('lobby: a name typed, a colour picked, Ready, a notice and chat lines redraw no other card and move nothing', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Ann']);
        await H.lobby();
        const [host, ann] = H.W;
        const online = host.game.ui.online;
        const doc = host.document;
        const roster = () => [...doc.getElementById('online-roster').children];
        const box = (sel) => { const b = doc.querySelector(sel).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.height)]; };
        const layout = () => ({ modal: box('#online-modal .modal-content'), actions: box('.online-room-actions'), chat: box('#chat') });
        // (the lobby's rise and the cards' entrance done: what runs after is a redraw's)
        const settle = () => Promise.all(doc.getAnimations().filter(a => a.effect.getComputedTiming().endTime !== Infinity).map(a => a.finished));
        await settle();
        const before = { cards: roster(), layout: layout() };
        // Judges: which seats were redrawn, and whether a redrawn card replays its entrance
        const redrawn = () => roster().map((c, i) => c !== before.cards[i]);
        const entering = () => roster().filter(c => c.getAnimations().some(a => a.animationName === 'online-card-in')).length;
        const out = {};
        // The host renames: only the host's card is redrawn, without the entrance
        online.setName('Hosty');
        await H.wait(() => /Hosty/.test(H.text(host, '#online-roster') || ''), 'the new name', 5000);
        out.rename = { redrawn: redrawn(), entering: entering(), name: H.text(host, '#online-roster .online-card') };
        // Ann's Ready off and on, a colour picked, a notice: the other cards stay the same nodes
        ann.document.getElementById('online-ready-btn').click();
        ann.document.getElementById('online-ready-btn').click();
        const color = doc.getElementById('online-color-input');
        color.value = '#ff8800';
        color.dispatchEvent(new host.Event('change'));
        await H.wait(() => ann.game.ui.online.session.lobbyPlayers.length === 2 && !!online.session.canStart(), 'Ann ready again', 5000);
        await new Promise(res => setTimeout(res, 100));
        out.changes = { entering: entering(), annSame: roster()[1] === before.cards[1] || roster()[1].classList.contains('settled') };
        online.notice = 'Room code copied.';
        online.render();
        out.noticeLayout = layout();
        online.notice = '';
        online.render();
        // Ten chat lines: the log scrolls, the lobby doesn't grow
        for (let i = 0; i < 5; i++) { online.session.say(`h${i}`); ann.game.ui.online.session.say(`a${i}`); }
        await H.wait(() => /Ann: a4/.test(H.text(host, '#chat .chat-log') || ''), 'the lines at the host', 5000);
        out.chatLayout = layout();
        out.before = before.layout;
        // canary: the old render (the whole roster rewritten) replays every card's entrance
        const el = doc.getElementById('online-roster');
        el.innerHTML = el.innerHTML.replace(/ settled/g, '');
        out.canaryEntering = entering();
        // canary: a notice line that takes no room when blank moves the buttons
        const status = doc.getElementById('online-status');
        status.style.display = 'none';
        out.canaryLayout = layout();
        status.style.display = '';
        // (the colour picked is saved, in storage every game here shares: later tests start without it)
        delete host.game.metaProgress.onlineColor;
        host.game.saveMetaProgress();
        return out;
    });
    assert.deepEqual(r.rename.redrawn, [true, false, false, false], 'renaming redraws the host\'s own card alone');
    assert.equal(r.rename.entering, 0, 'and with no entrance');
    assert.match(r.rename.name, /Hosty/);
    assert.equal(r.changes.entering, 0, 'Ready and a colour replay no entrance');
    assert.equal(r.changes.annSame, true);
    assert.deepEqual(r.noticeLayout, r.before, 'a notice moves nothing');
    assert.deepEqual(r.chatLayout, r.before, 'chat lines grow nothing');
    assert.ok(r.canaryEntering >= 2, 'canary: rewriting the roster replays the entrance');
    assert.notDeepEqual(r.canaryLayout, r.before, 'canary: a blank line taking no room moves the buttons');
    await noErrors();
});

test('chat: on Cassette rooms the game uses Cassette\'s own chat (room.chat), a second apart', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Ann']);
        // Cassette's rooms: room.chat(text) and a 'chat' event, as https://cassette.gg/agents/multiplayer.md has them
        H.cassetteSent = [];
        H.W.forEach(w => {
            const rooms = w.game.ui.online.rooms;
            for (const k of ['create', 'join']) {
                const f = rooms[k].bind(rooms);
                rooms[k] = async (...a) => {
                    const room = await f(...a);
                    room.chat = (text) => {
                        H.cassetteSent.push(text);
                        H.W.forEach(o => {
                            const other = o.game.ui.online.session && o.game.ui.online.session.room;
                            if (o !== w && other) setTimeout(() => other._emit('chat', text, room.self), 0);
                        });
                    };
                    return room;
                };
            }
        });
        await H.lobby();
        const sends = [];
        H.W.forEach(w => {
            const room = w.game.ui.online.session.room;
            const send = room.send.bind(room);
            room.send = (data, o) => { if (data && data.t === 'chat') sends.push(data); return send(data, o); };
        });
        const ann = H.W[1].game.ui.online.session;
        const out = { first: ann.say('hi from Cassette'), second: ann.say('again') };
        await H.wait(() => /Ann: hi from Cassette/.test(H.text(H.W[0], '#chat .chat-log') || ''), 'the host to hear it', 5000);
        await new Promise(res => setTimeout(res, 1050));
        out.later = ann.say('a second later');
        await H.wait(() => /a second later/.test(H.text(H.W[0], '#chat .chat-log') || ''), 'the later line', 5000);
        out.cassetteSent = H.cassetteSent;
        out.roomSends = sends.length;
        return out;
    });
    assert.equal(r.first, 'sent');
    assert.equal(r.second, 'tooFast', 'Cassette takes one a second');
    assert.equal(r.later, 'sent');
    assert.deepEqual(r.cassetteSent, ['hi from Cassette', 'a second later']);
    assert.equal(r.roomSends, 0, 'no chat over the game\'s own messages');
    await noErrors();
});

test('chat: open at a level-up round (Enter, send, Esc); hidden, shut and refused mid-fight', T, async () => {
    await party(['Host', 'Ann', 'Bo']);
    const r = await run(async () => {
        H.godMode();
        await H.noWaves();
        const chatEl = (w) => w.document.getElementById('chat');
        const lines = (w) => [...w.document.querySelectorAll('#chat .chat-line')].map(l => l.textContent.replace(/\s+/g, ' ').trim());
        const enter = (w) => w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
        await H.step(5);
        const fight = () => H.W.map(w => ({
            hidden: chatEl(w).classList.contains('hidden'),
            open: chatEl(w).classList.contains('open'),
            focused: w.document.activeElement === chatEl(w).querySelector('.chat-input')
        }));
        const out = { fight: fight() };
        enter(H.W[1]);
        await H.step(2);
        out.fightEnter = fight()[1];
        out.fightSay = H.W.map(w => w.game.ui.online.session.say('gg'));
        // A level-up round: the world pauses for everyone, and the chat shows
        const host = H.W[0].game;
        host.players.forEach(p => { if (p.addXP(p.xpToLevel)) host.net.levelUp.hostOnLevelUp(p); });
        await H.stepUntil(() => H.W.every(w => w.document.querySelectorAll('.skill-option').length >= 3), 'cards', 900);
        await H.step(2);
        out.round = H.W.map(w => ({ state: w.game.state, shown: !chatEl(w).classList.contains('hidden'), corner: chatEl(w).classList.contains('levelup') }));
        // Ann presses Enter: the box opens; she types (W stays hers) and sends
        const ann = H.W[1];
        enter(ann);
        const field = chatEl(ann).querySelector('.chat-input');
        out.annOpen = chatEl(ann).classList.contains('open');
        field.dispatchEvent(new ann.KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
        out.annW = !!ann.game.input.keys.w;
        field.value = 'take damage, I\'ll go speed';
        chatEl(ann).querySelector('.chat-send').click();
        await H.stepUntil(() => [0, 2].every(i => lines(H.W[i]).includes('Ann: take damage, I\'ll go speed')), 'Ann\'s line at the round', 120);
        out.annShutAfterSend = chatEl(ann).classList.contains('open');
        // Bo opens it and leaves with Esc: shut, and no pause menu
        const boField = chatEl(H.W[2]).querySelector('.chat-input');
        enter(H.W[2]);
        boField.dispatchEvent(new H.W[2].KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        await H.step(2);
        out.boEsc = { open: chatEl(H.W[2]).classList.contains('open'), pause: H.visible(H.W[2], 'pause-modal'), state: H.W[2].game.state };
        out.shownLines = H.W.map(w => [...w.document.querySelectorAll('#chat .chat-line')].filter(l => getComputedStyle(l).display !== 'none').length);
        // Above the HUD (the lines' foot over the player's vitals and skills) where the HUD shows; where the
        // cards cover it (a phone held sideways), at the screen's foot. The host's screen 1280x720, Ann's 844x390
        const clear = (w) => {
            const c = chatEl(w).querySelector('.chat-log').getBoundingClientRect();
            const p = w.document.getElementById('p1-panel').getBoundingClientRect();
            return c.height > 0 && p.height > 0 && Math.round(c.bottom) <= Math.round(p.top);
        };
        const where = (w) => {
            const c = chatEl(w).querySelector('.chat-log').getBoundingClientRect();
            const p = w.document.getElementById('p1-panel').getBoundingClientRect();
            const m = w.document.querySelector('#levelup-modal .modal-content').getBoundingClientRect();
            return { covered: p.top < m.bottom && p.left < m.right, above: clear(w), foot: Math.round(w.innerHeight - c.bottom) };
        };
        const slid = (w) => chatEl(w).getAnimations().some(a => a.transitionProperty === 'bottom');
        const moved = (w) => Promise.all(chatEl(w).getAnimations().map(a => a.finished));
        H.frames[0].style.width = '1280px';
        H.frames[0].style.height = '720px';
        H.frames[1].style.width = '844px';
        H.frames[1].style.height = '390px';
        [0, 1].forEach(i => H.W[i].game.screenFit.fitAll()); // (ScreenFit waits on requestAnimationFrame, the fake clock's)
        await H.step(3);
        out.slides = [0, 1].map(i => slid(H.W[i]));
        await Promise.all([0, 1].map(i => moved(H.W[i])));
        out.wide = where(H.W[0]);
        out.short = where(H.W[1]);
        // canary: the chat back at the screen's foot (its old place) lands on the vitals
        const panel0 = H.W[0].game.ui.online.chatPanel;
        const place = panel0._place;
        panel0._place = () => {};
        chatEl(H.W[0]).style.transition = 'none'; // (read where it is put, not mid-slide)
        chatEl(H.W[0]).style.bottom = '16px';
        out.clearCanary = clear(H.W[0]);
        panel0._place = place;
        panel0._bottom = null;
        await H.step(1);
        out.clearBack = clear(H.W[0]);
        chatEl(H.W[0]).style.transition = '';
        // Many lines: only the newest four show
        for (let k = 0; k < 3; k++) [0, 1, 2].forEach(i => H.W[i].game.ui.online.session.say(`line ${i}.${k}`));
        await H.stepUntil(() => H.W.every(w => lines(w).includes('Bo: line 2.2')), 'the lines everywhere', 120);
        const shown = (w) => [...w.document.querySelectorAll('#chat .chat-line')]
            .filter(l => getComputedStyle(l).display !== 'none').map(l => l.textContent.replace(/\s+/g, ' ').trim());
        out.newest = H.W.map(w => ({ shown: shown(w), last4: lines(w).slice(-4), all: lines(w).length }));
        // Quiet: the lines fade 7 s after the last one, not before; the next one brings them back
        const idle = (w) => chatEl(w).classList.contains('idle');
        const opacity = (w) => {
            const l = chatEl(w).querySelector('.chat-log');
            l.style.transition = 'none'; // (the value the fade ends at)
            const o = Number(getComputedStyle(l).opacity);
            l.style.transition = '';
            return o;
        };
        await H.step(6 * 60);
        out.at6s = H.W.map(w => ({ idle: idle(w), opacity: opacity(w) }));
        await H.step(90);
        out.at7s = H.W.map(w => ({ idle: idle(w), opacity: opacity(w) }));
        H.W[1].game.ui.online.session.say('back');
        await H.stepUntil(() => H.W.every(w => lines(w).includes('Ann: back')), 'Ann\'s line', 120);
        out.back = H.W.map(w => ({ idle: idle(w), opacity: opacity(w) }));
        // Faded again, Enter shows the lines while typing; Esc shuts the box
        await H.step(8 * 60);
        out.fadedAgain = idle(H.W[0]);
        enter(H.W[0]);
        out.typing = { open: chatEl(H.W[0]).classList.contains('open'), idle: idle(H.W[0]), opacity: opacity(H.W[0]) };
        chatEl(H.W[0]).querySelector('.chat-input').dispatchEvent(new H.W[0].KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        await H.step(2);
        out.afterEsc = { open: chatEl(H.W[0]).classList.contains('open'), idle: idle(H.W[0]) };
        // Picks made: the fight resumes, and the chat goes
        H.W.forEach(w => w.document.querySelectorAll('.skill-option')[0].click());
        enter(H.W[0]); // the host had the box open as the round ended
        await H.stepUntil(() => H.W.every(w => w.game.state === 'playing'), 'play to resume', 1200);
        await H.step(2);
        out.after = fight();
        out.afterSay = H.W.map(w => w.game.ui.online.session.say('anyone?'));
        out.afterKeys = (() => {
            const w = H.W[0];
            w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
            const down = !!w.game.input.keys.w;
            w.document.body.dispatchEvent(new w.KeyboardEvent('keyup', { key: 'w', code: 'KeyW', bubbles: true }));
            return down;
        })();
        return out;
    });
    for (const g of r.fight) assert.deepEqual(g, { hidden: true, open: false, focused: false }, 'mid-fight the chat is hidden');
    assert.deepEqual(r.fightEnter, { hidden: true, open: false, focused: false }, 'Enter mid-fight opens nothing');
    assert.deepEqual(r.fightSay, ['closed', 'closed', 'closed'], 'and nothing can be said');
    for (const g of r.round) assert.deepEqual(g, { state: 'paused', shown: true, corner: true });
    assert.equal(r.annOpen, true, 'Enter opens the box at a round');
    assert.equal(r.annW, false, 'W typed in it never reaches the game');
    assert.equal(r.annShutAfterSend, false, 'sending shuts the box');
    assert.deepEqual(r.boEsc, { open: false, pause: false, state: 'paused' }, 'Esc shuts the box, pausing nothing');
    assert.deepEqual(r.slides, [true, true], 'a new place slides');
    assert.equal(r.wide.covered, false);
    assert.equal(r.wide.above, true, 'the lines sit above the HUD (vitals and skills) where it shows');
    assert.equal(r.short.covered, true, 'at 844x390 the cards cover the HUD');
    assert.ok(r.short.foot >= 0 && r.short.foot <= 16, `there the lines go to the screen's foot (${r.short.foot} px)`);
    assert.equal(r.clearCanary, false, 'canary: at the screen\'s foot they cover the vitals');
    assert.equal(r.clearBack, true);
    for (const n of r.newest) {
        assert.ok(n.all > 9, 'the log keeps more');
        assert.deepEqual(n.shown, n.last4, 'only the newest four show');
    }
    for (const g of r.at6s) assert.deepEqual(g, { idle: false, opacity: 1 }, 'shown 6 s after the last line');
    for (const g of r.at7s) assert.deepEqual(g, { idle: true, opacity: 0 }, 'faded 7.5 s after it');
    for (const g of r.back) assert.deepEqual(g, { idle: false, opacity: 1 }, 'a new line shows them again');
    assert.equal(r.fadedAgain, true);
    assert.deepEqual(r.typing, { open: true, idle: false, opacity: 1 }, 'Enter shows the lines while typing');
    assert.deepEqual(r.afterEsc, { open: false, idle: false }, 'shut, they stay a moment before fading');
    r.shownLines.forEach(n => assert.ok(n >= 1 && n <= 4, `shut, the newest few lines show (${n})`));
    for (const g of r.after) assert.deepEqual(g, { hidden: true, open: false, focused: false }, 'back in the fight: hidden, shut, unfocused');
    assert.deepEqual(r.afterSay, ['closed', 'closed', 'closed']);
    assert.equal(r.afterKeys, true, 'the game has its keys back');
    await noErrors();
});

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
        await H.step(90);
        out.iceSlows = annOnHost.slowEffects.length - slow0;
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
