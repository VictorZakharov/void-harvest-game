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
        // Typed in the box: the host's own card follows each key at once, and the room's with the next message
        const nameInput = doc.getElementById('online-name-input');
        nameInput.value = 'Hosty2';
        nameInput.dispatchEvent(new host.Event('input'));
        out.typed = { own: H.text(host, '#online-roster .online-card'), entering: entering() };
        const t0 = performance.now();
        await H.wait(() => /Hosty2/.test(H.text(ann, '#online-roster') || ''), 'Ann to hear the typed name', 5000);
        out.typed.annMs = performance.now() - t0;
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
    assert.match(r.typed.own, /Hosty2/, 'a typed name shows on your own card as you type');
    assert.ok(r.typed.annMs < 300, `the room sees it with the next message, no waiting for a pause (${Math.round(r.typed.annMs)} ms)`);
    assert.equal(r.typed.entering, 0, 'with no entrance replayed');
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


test('lobby: upgrades bought from the room (and the local lobby) keep you in it, and ride into the run (canary: the room told)', T, async () => {
    const r = await run(async () => {
        await H.open(['Host', 'Ann']);
        await H.lobby();
        const [host, ann] = H.W;
        const doc = ann.document;
        const shown = (w, id) => !w.document.getElementById(id).classList.contains('hidden');
        ann.game.totalSouls = 500;
        ann.game.ui.updateMainMenuSouls();
        const out = { soulsOnButton: doc.querySelector('#online-upgrades-btn [data-souls-count]').textContent };
        doc.getElementById('online-upgrades-btn').click();
        out.metaOpen = shown(ann, 'meta-modal');
        out.lobbyUnder = shown(ann, 'online-modal');
        // buy the first upgrade
        const before = JSON.stringify(ann.game.metaProgress.upgrades || {});
        doc.querySelector('#meta-upgrades .meta-upgrade').click();
        const bought = Object.entries(ann.game.metaProgress.upgrades).find(([, lv]) => lv > 0);
        out.bought = bought;
        out.before = before;
        out.soulsAfter = doc.querySelector('#online-upgrades-btn [data-souls-count]').textContent;
        // the host hears it before the run
        const annId = String(ann.game.ui.online.session.room.self.id);
        const heard = () => {
            const peer = [...host.game.ui.online.session.peers.entries()].find(([id]) => String(id) === annId);
            return peer && peer[1].meta && peer[1].meta[bought[0]] === bought[1];
        };
        await H.wait(heard, 'the host to hear Ann\'s upgrade');
        out.heard = true;
        // Esc closes the upgrades back to the room, still joined
        ann.dispatchEvent(new ann.KeyboardEvent('keydown', { key: 'Escape' }));
        out.afterEsc = { meta: shown(ann, 'meta-modal'), lobby: shown(ann, 'online-modal'), start: shown(ann, 'start-screen'),
            inRoom: !!(ann.game.ui.online.session && ann.game.ui.online.session.room) };
        // and the run gives Ann's player, on the host, the level bought
        await H.start();
        out.inRun = (host.game.players[1].netMeta || {})[bought[0]];

        return out;
    });
    assert.equal(r.soulsOnButton, '500', 'the button shows the souls to spend');
    assert.equal(r.metaOpen, true);
    assert.equal(r.lobbyUnder, true, 'the room stays open under the upgrades');
    assert.equal(r.before, '{}');
    assert.ok(r.bought && r.bought[1] === 1, `an upgrade bought (${JSON.stringify(r.bought)})`);
    assert.notEqual(r.soulsAfter, '500', 'the button shows what is left');
    assert.equal(r.heard, true);
    assert.deepEqual(r.afterEsc, { meta: false, lobby: true, start: false, inRoom: true });
    assert.equal(r.inRun, r.bought[1], 'the run uses it');
    await noErrors();
});

test('local lobby: Upgrades opens over it and Close returns to it, not the main menu', T, async () => {
    const r = await run(async () => {
        await H.open(['Solo']);
        const w = H.W[0], doc = w.document;
        const shown = (id) => !doc.getElementById(id).classList.contains('hidden');
        doc.getElementById('multiplayer-btn').click();
        const out = { lobby: shown('lobby-modal') };
        doc.getElementById('lobby-upgrades-btn').click();
        out.meta = shown('meta-modal');
        doc.getElementById('close-meta-btn').click();
        out.after = { meta: shown('meta-modal'), lobby: shown('lobby-modal'), start: shown('start-screen') };
        // from the main menu it still returns to the main menu
        doc.getElementById('close-lobby-modal').click();
        doc.getElementById('meta-btn').click();
        doc.getElementById('close-meta-btn').click();
        out.fromMenu = { meta: shown('meta-modal'), start: shown('start-screen') };
        return out;
    });
    assert.equal(r.lobby, true);
    assert.equal(r.meta, true);
    assert.deepEqual(r.after, { meta: false, lobby: true, start: false });
    assert.deepEqual(r.fromMenu, { meta: false, start: true });
    await noErrors();
});
