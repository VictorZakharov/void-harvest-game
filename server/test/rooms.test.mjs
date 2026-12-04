// The relay's rooms (server/rooms.mjs) driven directly, no sockets: who
// may say what, and what a dropped connection does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Relay, MAX_MEMBERS, ROOMS_EACH } from '../rooms.mjs';
import { decodeFrame, encodeFrame } from '../../js/net/relayFrame.mjs';

/** A relay and a way to make connections that keep what they're sent. */
function setup() {
    const relay = new Relay();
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
