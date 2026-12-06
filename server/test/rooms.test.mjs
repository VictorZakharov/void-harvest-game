// The relay's rooms (server/rooms.mjs) driven directly, no sockets: who
// may say what, and what a dropped connection does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Relay, MAX_MEMBERS, ROOMS_EACH } from '../rooms.mjs';
import { decodeFrame, encodeFrame } from '../../js/net/relayFrame.mjs';
import { CHAT } from '../../js/net/chatRules.mjs';

/** A relay and a way to make connections that keep what they're sent. */
function setup(opts) {
    const relay = new Relay(opts);
    const join = () => {
        const inbox = [];
        const c = relay.connect((bytes) => inbox.push(decodeFrame(bytes)));
        c.inbox = inbox;
        c.say = (head, payload = null) => relay.receive(c, head, payload);
        c.got = (kind) => inbox.filter(f => f.head.kind === kind).map(f => ({ ...f.head, payload: f.payload }));
        return c;
    };
    return { relay, join };
}

function room(join, opts = {}) {
    const host = join();
    host.say({ kind: 'open', code: 'BCDFG', create: true, public: !!opts.public, maxPlayers: 4 });
    return host;
}

test('a frame carries its header and bytes intact, and a broken one is refused', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    const f = decodeFrame(encodeFrame({ kind: 'msg', code: 'ABCDE', bin: 1 }, bytes));
    assert.deepEqual(f.head, { kind: 'msg', code: 'ABCDE', bin: 1 });
    assert.deepEqual([...f.payload], [...bytes]);
    assert.equal(decodeFrame(encodeFrame({ kind: 'x' })).payload, null);
    assert.equal(decodeFrame(new Uint8Array([0])), null, 'too short');
    assert.equal(decodeFrame(new Uint8Array([0, 9, 1, 2])), null, 'header longer than the frame');
    assert.equal(decodeFrame(new Uint8Array([0, 2, 0x5b, 0x5d])), null, 'header not an object');
    assert.equal(decodeFrame(new Uint8Array([0, 2, 0x7b, 0x7b])), null, 'header not JSON');
});

test('each connection is told its own id; a room code is taken once', () => {
    const { join } = setup();
    const a = join();
    const b = join();
    const ida = a.got('hello')[0].id;
    assert.ok(ida && ida !== b.got('hello')[0].id);
    a.say({ kind: 'open', code: 'BCDFG', create: true });
    assert.equal(a.got('opened').length, 1);
    b.say({ kind: 'open', code: 'BCDFG', create: true });
    assert.equal(b.got('open-fail')[0].error, 'taken');
    b.say({ kind: 'open', code: 'ZZZZZ' });
    assert.equal(b.got('open-fail')[1].error, 'not_found');
    b.say({ kind: 'open', code: 'abc' });
    assert.equal(b.got('open-fail')[2].error, 'invalid_room');
});

test('a join request reaches the host alone, as the connection that sent it', () => {
    const { join } = setup();
    const host = room(join);
    const ann = join();
    const bo = join();
    ann.say({ kind: 'open', code: 'BCDFG' });
    bo.say({ kind: 'open', code: 'BCDFG' });
    ann.say({ kind: 'join-req', code: 'BCDFG', player: { id: 'someone-else', username: 'Ann'.repeat(20), host: true } });
    const req = host.got('join-req')[0];
    assert.equal(req.player.id, ann.id, 'the id is the connection\'s, not what it claimed');
    assert.equal(req.player.host, false);
    assert.equal(req.player.username.length, 32);
    assert.equal(bo.got('join-req').length, 0, 'the other joiner never sees it');
});

test('only the host sends rosters and refusals', () => {
    const { join } = setup();
    const host = room(join);
    const ann = join();
    const bo = join();
    ann.say({ kind: 'open', code: 'BCDFG' });
    bo.say({ kind: 'open', code: 'BCDFG' });
    ann.say({ kind: 'roster', code: 'BCDFG', players: [], info: {} });
    ann.say({ kind: 'join-fail', code: 'BCDFG', id: bo.id, error: 'full' });
    assert.equal(bo.got('roster').length + bo.got('join-fail').length, 0, 'a guest\'s are dropped');
    host.say({ kind: 'roster', code: 'BCDFG', players: [{ id: host.id }, { id: ann.id }], info: { locked: false } });
    assert.equal(ann.got('roster').length, 1);
    assert.equal(bo.got('roster').length, 1);
    assert.equal(host.got('roster').length, 0, 'not echoed to the host');
});

test('a message is stamped with its sender; one sent to someone reaches only them', () => {
    const { join } = setup();
    const host = room(join);
    const ann = join();
    const bo = join();
    const out = join(); // not in the room
    ann.say({ kind: 'open', code: 'BCDFG' });
    bo.say({ kind: 'open', code: 'BCDFG' });
    ann.say({ kind: 'msg', code: 'BCDFG', from: host.id, data: { t: 'hi' } });
    const got = host.got('msg')[0];
    assert.equal(got.from, ann.id, 'whatever it claimed');
    assert.deepEqual(got.data, { t: 'hi' });
    assert.equal(bo.got('msg').length, 1, 'to everyone else');
    assert.equal(ann.got('msg').length, 0, 'not back to the sender');
    host.say({ kind: 'msg', code: 'BCDFG', to: ann.id, bin: 1 }, new Uint8Array([7, 8, 9]));
    assert.deepEqual([...ann.got('msg')[0].payload], [7, 8, 9]);
    assert.equal(ann.got('msg')[0].bin, 1);
    assert.equal(bo.got('msg').length, 1, 'bo got nothing more');
    out.say({ kind: 'msg', code: 'BCDFG', data: 'sneak' });
    assert.equal(host.got('msg').length, 1, 'a connection outside the room can\'t send into it');
});

test('a dropped guest leaves; a dropped host ends the room', () => {
    const { relay, join } = setup();
    const host = room(join);
    const ann = join();
    const bo = join();
    ann.say({ kind: 'open', code: 'BCDFG' });
    bo.say({ kind: 'open', code: 'BCDFG' });
    relay.disconnect(bo);
    assert.deepEqual(host.got('leave').map(l => l.id), [bo.id]);
    assert.deepEqual(ann.got('leave').map(l => l.id), [bo.id]);
    relay.disconnect(host);
    assert.deepEqual(ann.got('leave').map(l => l.id), [bo.id, host.id]);
    assert.equal(relay.rooms.size, 0);
    assert.equal(ann.rooms.size, 0);
    ann.say({ kind: 'open', code: 'BCDFG' });
    assert.equal(ann.got('open-fail')[0].error, 'not_found');
});

test('quick match finds the oldest open public room, never a locked, full or private one', () => {
    const { join } = setup();
    const priv = join();
    priv.say({ kind: 'open', code: 'PPPPP', create: true });
    const locked = join();
    locked.say({ kind: 'open', code: 'LLLLL', create: true, public: true });
    locked.say({ kind: 'roster', code: 'LLLLL', players: [{}, {}], info: { locked: true } });
    const full = join();
    full.say({ kind: 'open', code: 'FFFFF', create: true, public: true, maxPlayers: 2 });
    full.say({ kind: 'roster', code: 'FFFFF', players: [{}, {}], info: {} });
    const seeker = join();
    seeker.say({ kind: 'probe', id: 'x1' });
    assert.equal(seeker.got('probe-none')[0].id, 'x1');
    const open = join();
    open.say({ kind: 'open', code: 'OOOOO', create: true, public: true });
    seeker.say({ kind: 'probe', id: 'x2' });
    assert.deepEqual(seeker.got('probe-ok')[0], { kind: 'probe-ok', id: 'x2', code: 'OOOOO', payload: null });
    // Canary: the same probe finds the locked room once it unlocks
    locked.say({ kind: 'roster', code: 'LLLLL', players: [{}, {}], info: { locked: false } });
    seeker.say({ kind: 'probe', id: 'x3' });
    assert.equal(seeker.got('probe-ok')[1].code, 'LLLLL', 'the older room, once open');
});

test('a connection is in at most a couple of rooms, and a room holds a bounded crowd', () => {
    const { join } = setup();
    const a = join();
    for (let i = 0; i < ROOMS_EACH; i++) a.say({ kind: 'open', code: 'ABCD' + 'FGH'[i], create: true });
    a.say({ kind: 'open', code: 'ABCDK', create: true });
    assert.equal(a.got('open-fail')[0].error, 'rate');
    room(join);
    const crowd = Array.from({ length: MAX_MEMBERS }, () => join());
    crowd.forEach(c => c.say({ kind: 'open', code: 'BCDFG' }));
    assert.equal(crowd.filter(c => c.got('opened').length).length, MAX_MEMBERS - 1, 'the host is a member too');
    assert.equal(crowd[MAX_MEMBERS - 1].got('open-fail')[0].error, 'full');
});

// ---- chat (js/net/chatRules.mjs, after Last Stand's: the relay holds every connection to the games' own rules) ----

/** A room of three, its guests in, with a clock the test moves. */
function chatRoom() {
    const clock = { t: 1000 };
    const { relay, join } = setup({ now: () => clock.t });
    const host = room(join);
    const ann = join();
    const bo = join();
    ann.say({ kind: 'open', code: 'BCDFG' });
    bo.say({ kind: 'open', code: 'BCDFG' });
    const chat = (c, data, to) => c.say({ kind: 'msg', code: 'BCDFG', data, ...(to ? { to } : {}) });
    const heard = (c) => c.got('msg').filter(m => m.data && m.data.t === 'chat').map(m => m.data);
    return { relay, clock, host, ann, bo, chat, heard };
}

test('chat: a line reaches the whole room, stamped with its sender, with nothing but its text', () => {
    const { host, ann, bo, chat, heard } = chatRoom();
    chat(ann, { t: 'chat', text: 'hello <b>team</b>', color: '#ff0000', admin: true });
    const got = host.got('msg').filter(m => m.data && m.data.t === 'chat');
    assert.equal(got.length, 1);
    assert.equal(got[0].from, ann.id, 'stamped with the connection that said it');
    assert.deepEqual(got[0].data, { t: 'chat', text: 'hello <b>team</b>' }, 'extra fields stripped; the text as sent (each game cleans it)');
    assert.deepEqual(heard(bo), [{ t: 'chat', text: 'hello <b>team</b>' }]);
    assert.deepEqual(heard(ann), [], 'not echoed to its sender');
});

test('chat: the relay drops a line that is not text, empty, too long, or sent to one player', () => {
    const { relay, host, ann, bo, chat, heard } = chatRoom();
    chat(ann, { t: 'chat', text: 42 });
    chat(ann, { t: 'chat' });
    chat(ann, { t: 'chat', text: '' });
    chat(ann, { t: 'chat', text: 'x'.repeat(CHAT.wireMost + 1) });
    chat(ann, { t: 'chat', text: 'psst' }, host.id);
    assert.deepEqual(heard(host), []);
    assert.deepEqual(heard(bo), []);
    assert.equal(relay.stats().chatDropped, 5);
    chat(ann, { t: 'chat', text: 'x'.repeat(CHAT.wireMost) });
    assert.equal(heard(bo).length, 1, 'the longest line the wire allows passes (the games cut it to 200 characters)');
});

test('chat: each connection is held to 5 lines in 5 s; the others and the game\'s own messages are untouched', () => {
    const { relay, clock, host, ann, bo, chat, heard } = chatRoom();
    for (let i = 0; i < 9; i++) chat(ann, { t: 'chat', text: `a${i}` });
    assert.deepEqual(heard(bo).map(d => d.text), ['a0', 'a1', 'a2', 'a3', 'a4'], 'the first 5 pass, the rest dropped');
    assert.equal(relay.stats().chatDropped, 4);
    // Bo has his own 5; and game messages from Ann still go
    for (let i = 0; i < 5; i++) chat(bo, { t: 'chat', text: `b${i}` });
    assert.equal(heard(host).filter(d => d.text.startsWith('b')).length, 5);
    ann.say({ kind: 'msg', code: 'BCDFG', data: { t: 'pick', id: 1, skill: 'damage' } });
    assert.equal(host.got('msg').filter(m => m.data && m.data.t === 'pick').length, 1);
    // 5 s on, Ann may talk again
    clock.t += CHAT.per * 1000 - 1;
    chat(ann, { t: 'chat', text: 'too soon' });
    clock.t += 2;
    chat(ann, { t: 'chat', text: 'later' });
    assert.deepEqual(heard(bo).map(d => d.text).slice(-1), ['later']);
    assert.ok(!heard(bo).some(d => d.text === 'too soon'));
});

test('chat: a connection that drops and comes back is a new sender (its count is let go)', () => {
    const { relay, ann, chat } = chatRoom();
    for (let i = 0; i < 5; i++) chat(ann, { t: 'chat', text: `a${i}` });
    assert.ok(relay.chat.sent.has(ann.id));
    relay.disconnect(ann);
    assert.ok(!relay.chat.sent.has(ann.id), 'nothing kept for a gone connection');
});
