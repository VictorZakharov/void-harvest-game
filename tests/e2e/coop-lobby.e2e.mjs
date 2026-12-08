// End-to-end online co-op, the lobby and chat: real games (the dev build) in iframes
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
            wait: H.W.map(w => H.visible(w, 'online-wait')),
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
    r.shownLines.forEach(n => assert.ok(n >= 1 && n <= 4, `shut, the newest few lines show (${n})`));
    for (const g of r.after) assert.deepEqual(g, { hidden: true, open: false, focused: false }, 'back in the fight: hidden, shut, unfocused');
    assert.deepEqual(r.afterSay, ['closed', 'closed', 'closed']);
    assert.equal(r.afterKeys, true, 'the game has its keys back');
    await noErrors();
});

