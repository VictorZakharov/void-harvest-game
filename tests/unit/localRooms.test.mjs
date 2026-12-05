// LocalRooms (js/net/LocalRooms.js), the dev-server stand-in for Cassette
// rooms: several instances in one process play the tabs, linked by a real
// BroadcastChannel (each test on its own channel name).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { LocalRooms, DelayLink, seededRandom } from '../../js/net/LocalRooms.js';

let open = [];
let channelNo = 0;

/** n tabs on one fresh channel, named A, B, C... */
function tabs(n, extra = {}) {
    const channel = `test-rooms-${process.pid}-${++channelNo}`;
    const list = Array.from({ length: n }, (_, i) =>
        new LocalRooms({ search: `?name=${String.fromCharCode(65 + i)}`, channel, ...extra }));
    open.push(...list);
    return list;
}

afterEach(() => {
    open.forEach(r => r.close());
    open = [];
});

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

/** Waits until `cond()` holds (BroadcastChannel delivery has no fixed timing). */
async function until(cond, what, ms = 3000) {
    const t0 = Date.now();
    while (!cond()) {
        if (Date.now() - t0 > ms) assert.fail(`timed out waiting for ${what}`);
        await tick(5);
    }
}

/** Resolves with the next `event` the room emits. */
const next = (room, event) => new Promise(resolve => {
    const off = room.on(event, (...args) => { off(); resolve(args); });
});

test('the creator hosts seat 0 and joiners fill the next seats', async () => {
    const [a, b, c] = tabs(3);
    const host = await a.create({ maxPlayers: 4 });
    assert.match(host.code, /^[A-Z]{5}$/);
    assert.equal(host.isHost, true);
    assert.equal(host.me, 0);

    const rb = await b.join(host.code.toLowerCase()); // codes are case-insensitive
    const rc = await c.join(host.code);
    await until(() => rb.players.length === 3, 'B to see C');
    assert.equal(rb.me, 1);
    assert.equal(rc.me, 2);
    assert.equal(rb.isHost, false);
    for (const room of [host, rb, rc]) {
        assert.deepEqual(room.players.map(p => p.username), ['A', 'B', 'C']);
        assert.equal(room.hostPlayer.username, 'A');
    }
});

test('a seat freed by a leaver is the next one given', async () => {
    const [a, b, c, d] = tabs(4);
    const host = await a.create();
    await b.join(host.code);
    const rc = await c.join(host.code);
    await until(() => host.players.length === 3, 'C seated');
    rc.leave();
    await until(() => host.players.length === 2, 'C gone');
    assert.deepEqual(host.players.map(p => p.seat), [0, 1]);
    const rd = await d.join(host.code);
    assert.equal(rd.me, 2);
});

test('players joining at the same moment both get a seat (a roster that does not list you yet is not a kick)', async () => {
    const [a, b, c, d] = tabs(4);
    const host = await a.create();
    const [rb, rc, rd] = await Promise.all([b.join(host.code), c.join(host.code), d.join(host.code)]);
    await until(() => [rb, rc, rd].every(r => r.players.length === 4), 'everyone to see a full room');
    assert.deepEqual([rb.me, rc.me, rd.me].sort(), [1, 2, 3]);
    let closed = 0;
    [rb, rc, rd].forEach(r => r.on('close', () => closed++));
    await tick(30);
    assert.equal(closed, 0);
});

test('joining fails clearly: bad code, no room, full, locked', async () => {
    const [a, b, c, d] = tabs(4);
    await assert.rejects(b.join('AB'), { code: 'invalid_room' });
    await assert.rejects(b.join('ZZZZZ'), { code: 'not_found' });

    const host = await a.create({ maxPlayers: 2 });
    await b.join(host.code);
    await assert.rejects(c.join(host.code), { code: 'full' });

    const [e, f] = tabs(2);
    const host2 = await e.create();
    host2.lock();
    await assert.rejects(f.join(host2.code), { code: 'locked' });
    host2.unlock();
    await until(() => !host2.info.locked, 'unlocked');
    assert.equal((await f.join(host2.code)).me, 1);
    void d;
});

test('messages reach everyone else, or only the one they are sent to', async () => {
    const [a, b, c] = tabs(3);
    const host = await a.create();
    const rb = await b.join(host.code);
    const rc = await c.join(host.code);
    await until(() => rb.players.length === 3 && rc.players.length === 3, 'everyone seated');

    const got = { a: [], b: [], c: [] };
    host.on('message', (d, from) => got.a.push([d.n, from.username]));
    rb.on('message', (d, from) => got.b.push([d.n, from.username]));
    rc.on('message', (d, from) => got.c.push([d.n, from.username]));

    rb.send({ n: 1 });                  // everyone but the sender
    rc.send({ n: 2 }, { to: 'host' });  // the host only
    host.send({ n: 3 }, { to: rb.self.id }); // one player
    host.send({ n: 4 }, { to: host.self.id }); // yourself: arrives locally
    await until(() => got.a.length >= 3 && got.b.length >= 1 && got.c.length >= 1, 'deliveries');
    await tick(30); // and nothing more arrives
    // (a send to yourself arrives on a microtask, ahead of the other tabs')
    assert.deepEqual(got.a.sort(), [[1, 'B'], [2, 'C'], [4, 'A']]);
    assert.deepEqual(got.b, [[3, 'A']]);
    assert.deepEqual(got.c, [[1, 'B']]);
});

test('binary messages arrive as bytes', async () => {
    const [a, b] = tabs(2);
    const host = await a.create();
    const rb = await b.join(host.code);
    const arrived = next(rb, 'message');
    host.send(new Uint8Array([1, 2, 3, 250]));
    const [data] = await arrived;
    assert.deepEqual([...data], [1, 2, 3, 250]);
});

test('join and leave events, and the room closing when the host leaves', async () => {
    const [a, b, c] = tabs(3);
    const host = await a.create();
    const rb = await b.join(host.code);
    const joined = next(rb, 'join');
    const rc = await c.join(host.code);
    assert.equal((await joined)[0].username, 'C');

    const left = next(host, 'leave');
    rc.leave();
    assert.equal((await left)[0].username, 'C');

    const closed = next(rb, 'close');
    host.leave();
    assert.deepEqual(await closed, ['lost']);
    assert.throws(() => rb.send({}), { code: 'closed' });
});

test('quick match joins an open public room, or makes one', async () => {
    const [a, b, c] = tabs(3);
    const first = await a.quickMatch({ maxPlayers: 4 });
    assert.equal(first.isHost, true);
    assert.equal(first.info.public, true);
    const second = await b.quickMatch({ maxPlayers: 4 });
    assert.equal(second.code, first.code);
    assert.equal(second.isHost, false);

    // A private room is never quick-matched into
    const [d, e] = tabs(2);
    const priv = await d.create();
    const other = await e.quickMatch();
    assert.notEqual(other.code, priv.code);
    void c;
});

test('the invite code comes from ?room=', () => {
    const [r] = [new LocalRooms({ search: '?room=QWRTY&name=Zed', channel: `test-invite-${process.pid}` })];
    open.push(r);
    assert.equal(r.invited, 'QWRTY');
    assert.equal(r.username, 'Zed');
});

// ---- the simulated slow link ----

test('a link delays every message by half the ping plus jitter, never reordering them', () => {
    const link = new DelayLink({ ping: 300, jitter: 60, seed: 7 });
    for (let i = 0; i < 200; i++) link.push(i, i * 16);
    const dues = link.queue.map(q => q.due);
    dues.forEach((due, i) => {
        assert.ok(due >= i * 16 + 150, 'no message comes sooner than half the ping');
        assert.ok(due <= Math.max(i * 16 + 210, dues[i - 1] ?? 0), 'nor later than ping/2 + jitter, unless held behind one ahead');
        if (i) assert.ok(due >= dues[i - 1], 'none overtakes the one sent before it');
    });
    const firstDue = link.queue[0].due;
    assert.deepEqual(link.take(firstDue - 1), []);
    assert.deepEqual(link.take(firstDue), [0]);
    assert.equal(link.take(1e9).length, 199);
});

test('the same seed gives the same jitter', () => {
    const a = seededRandom(42), b = seededRandom(42), c = seededRandom(43);
    const sa = Array.from({ length: 5 }, a), sb = Array.from({ length: 5 }, b);
    assert.deepEqual(sa, sb);
    assert.notDeepEqual(sa, Array.from({ length: 5 }, c));
    sa.forEach(v => assert.ok(v >= 0 && v < 1));
});

test('rooms over a slow link still connect, and deliver late but in order', async () => {
    const [a, b] = tabs(2, { link: { ping: 120, jitter: 30, seed: 3 } });
    const host = await a.create();
    const rb = await b.join(host.code);
    const got = [];
    rb.on('message', d => got.push([d.n, performance.now()]));
    const sentAt = performance.now();
    for (let n = 0; n < 20; n++) host.send({ n });
    await tick(5);
    assert.equal(got.length, 0, 'nothing arrives before half the ping');
    await tick(200);
    assert.deepEqual(got.map(g => g[0]), Array.from({ length: 20 }, (_, n) => n));
    assert.ok(got[0][1] - sentAt >= 60);
});
