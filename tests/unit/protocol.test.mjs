// The online co-op wire format (js/net/protocol.js): every record survives
// a round trip within its quantization, sizes are what the byte budget
// assumes, and values outside a field's range clamp instead of wrapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    encodeSnapshot, decodeSnapshot, encodeState, decodeState, snapshotFixedBytes,
    packPos, unpackPos, packEnemyHp,
    MSG_SNAPSHOT, MSG_STATE, MAX_SNAPSHOT_BYTES, STATE_BYTES, EVENT_BYTES, MAX_EVENTS,
    EV_HIT, EV_HIT_FREEZE, EV_CONTACT, EV_SHOT, EV_DEFLECT,
    HEADER_BYTES, PLAYER_BYTES, ENEMY_SPAWN_BYTES, ENEMY_UPDATE_BYTES, BULLET_BYTES, ITEM_BYTES,
    PF_DOWNED, PF_FIRING, BK_ICE
} from '../../js/net/protocol.js';

const POS_STEP = 1 / 8;
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b} (tolerance ${tol})`);
const angleNear = (a, b, tol, what) => {
    const d = Math.atan2(Math.sin(a - b), Math.cos(a - b));
    assert.ok(Math.abs(d) <= tol, `${what}: ${a} vs ${b}`);
};

const emptySnap = (fields = {}) => ({
    seq: 1, players: [], enemySpawns: [], enemyUpdates: [], enemyRemovals: [],
    bulletSpawns: [], bulletRemovals: [], itemSpawns: [], itemRemovals: [], ...fields
});

const player = (fields = {}) => ({
    seat: 2, x: 1234.56, y: 4321.12, angle: -2.5, vx: 3.1, vy: -1.7,
    health: 87.3, maxHealth: 160, xp: 12.5, xpToLevel: 33.75, level: 7,
    flags: PF_DOWNED | PF_FIRING, downedTimer: 1500, reviveProgress: 64, slow: 0.45, deflectCharges: 3,
    lx: -640, ly: 355,
    ...fields
});

test('a full snapshot round-trips every record kind', () => {
    const snap = emptySnap({
        seq: 0xfffffff0,
        players: [player(), player({ seat: 0, flags: 0, x: 10, y: 20 })],
        enemySpawns: [{ id: 65535, type: 4, x: -150, y: 4600, speed: 2.734, size: 40, hp: 0.5, frozen: true }],
        enemyUpdates: [{ id: 7, x: 2250.3, y: 2249.9, hp: 0.25, frozen: false }],
        enemyRemovals: [3, 9, 65535],
        bulletSpawns: [{ id: 12, kind: BK_ICE, owner: 255, x: 100, y: 200, angle: 1.234, speed: 5.5, range: 812, yHeight: 18 }],
        bulletRemovals: [44],
        itemSpawns: [{ id: 8, type: 1, x: 300, y: 400, tossAngle: 4.0, tossSpeed: 3.3, tossDuration: 27 }],
        itemRemovals: [{ id: 5, by: 3 }, { id: 6, by: 255 }]
    });
    const bytes = encodeSnapshot(snap);
    assert.equal(bytes[0], MSG_SNAPSHOT);
    const d = decodeSnapshot(bytes);
    assert.equal(d.seq, snap.seq);

    assert.equal(d.players.length, 2);
    const p = d.players[0], s = snap.players[0];
    assert.equal(p.seat, 2);
    near(p.x, s.x, POS_STEP, 'player x');
    near(p.y, s.y, POS_STEP, 'player y');
    angleNear(p.angle, s.angle, Math.PI / 128, 'player angle');
    near(p.vx, s.vx, 1 / 16, 'player vx');
    near(p.vy, s.vy, 1 / 16, 'player vy');
    near(p.health, s.health, 0.05, 'health');
    assert.equal(p.maxHealth, 160);
    assert.equal(p.xp, 12.5);
    assert.equal(p.xpToLevel, 33.75);
    assert.equal(p.level, 7);
    assert.equal(p.flags, PF_DOWNED | PF_FIRING);
    assert.equal(p.downedTimer, 1500);
    assert.equal(p.reviveProgress, 64);
    near(p.slow, 0.45, 0.005, 'slow');
    assert.equal(p.deflectCharges, 3);

    const es = d.enemySpawns[0];
    assert.equal(es.id, 65535);
    assert.equal(es.type, 4);
    near(es.x, -150, POS_STEP, 'spawn x');
    near(es.y, 4600, POS_STEP, 'spawn y');
    near(es.speed, 2.734, 0.001, 'speed');
    assert.equal(es.size, 40);
    near(es.hp, 0.5, 1 / 127, 'spawn hp');
    assert.equal(es.frozen, true);

    const eu = d.enemyUpdates[0];
    assert.equal(eu.id, 7);
    near(eu.x, 2250.3, POS_STEP, 'update x');
    near(eu.hp, 0.25, 1 / 127, 'update hp');
    assert.equal(eu.frozen, false);
    assert.deepEqual(d.enemyRemovals, [3, 9, 65535]);

    const b = d.bulletSpawns[0];
    assert.equal(b.kind, BK_ICE);
    assert.equal(b.owner, 255);
    angleNear(b.angle, 1.234, 1e-4, 'bullet angle');
    near(b.speed, 5.5, 0.01, 'bullet speed');
    assert.equal(b.range, 812);
    assert.equal(b.yHeight, 18);
    assert.deepEqual(d.bulletRemovals, [44]);

    const it = d.itemSpawns[0];
    assert.equal(it.type, 1);
    angleNear(it.tossAngle, 4.0, Math.PI / 128, 'toss angle');
    near(it.tossSpeed, 3.3, 1 / 40, 'toss speed');
    assert.equal(it.tossDuration, 27);
    assert.deepEqual(d.itemRemovals, [{ id: 5, by: 3 }, { id: 6, by: 255 }]);
});

test('record sizes are what the byte budget counts', () => {
    const snap = emptySnap({
        players: [player(), player()],
        enemySpawns: [{ id: 1, type: 0, x: 0, y: 0, speed: 1, size: 32, hp: 1, frozen: false }],
        enemyUpdates: [{ id: 1, x: 0, y: 0, hp: 1, frozen: false }, { id: 2, x: 0, y: 0, hp: 1, frozen: false }],
        enemyRemovals: [1],
        bulletSpawns: [{ id: 1, kind: 1, owner: 0, x: 0, y: 0, angle: 0, speed: 1, range: 1, yHeight: 0 }],
        bulletRemovals: [1, 2],
        itemSpawns: [{ id: 1, type: 0, x: 0, y: 0, tossAngle: 0, tossSpeed: 0, tossDuration: 0 }],
        itemRemovals: [{ id: 1, by: 0 }]
    });
    const expected = HEADER_BYTES + 2 * PLAYER_BYTES + ENEMY_SPAWN_BYTES + 2 * ENEMY_UPDATE_BYTES + 2 +
        BULLET_BYTES + 2 * 2 + ITEM_BYTES + 3;
    assert.equal(encodeSnapshot(snap).length, expected);
    assert.equal(snapshotFixedBytes(snap), expected - 2 * ENEMY_UPDATE_BYTES);
    // The numbers the bandwidth design rests on
    assert.equal(ENEMY_UPDATE_BYTES, 7);
    assert.equal(PLAYER_BYTES, 32);
    assert.equal(STATE_BYTES, 19);
    assert.equal(EVENT_BYTES, 3);
});

test('a snapshot never passes the 16 KB message cap: enemy updates past it are left out', () => {
    const enemyUpdates = Array.from({ length: 5000 }, (_, i) => ({ id: i + 1, x: i, y: i, hp: 1, frozen: false }));
    const bytes = encodeSnapshot(emptySnap({ players: [player()], enemyUpdates }));
    assert.ok(bytes.length <= MAX_SNAPSHOT_BYTES, `${bytes.length} bytes`);
    assert.ok(bytes.length <= 16 * 1024);
    const d = decodeSnapshot(bytes);
    assert.ok(d.enemyUpdates.length > 1000, 'most still fit');
    assert.ok(d.enemyUpdates.length < 5000);
    assert.equal(d.enemyUpdates[0].id, 1, 'the first (highest priority) ones are kept');
});

test('positions clamp at the edges of their range instead of wrapping', () => {
    assert.equal(packPos(-10000), 0);
    assert.equal(packPos(1e9), 65535);
    near(unpackPos(packPos(-200)), -200, 0, 'lowest position');
    near(unpackPos(packPos(4500)), 4500, 0, 'far edge of the world');
});

test('enemy health and frozen share a byte', () => {
    assert.equal(packEnemyHp(1, false), 127);
    assert.equal(packEnemyHp(0, true), 128);
    assert.equal(packEnemyHp(2, true), 255, 'overheal clamps');
    assert.equal(packEnemyHp(-1, false), 0);
});

test('player fields clamp: huge health, velocity, slow and charges stay in range', () => {
    const d = decodeSnapshot(encodeSnapshot(emptySnap({
        players: [player({ health: 1e6, maxHealth: 1e6, vx: 50, vy: -50, slow: 9, deflectCharges: 999, reviveProgress: 999 })]
    }))).players[0];
    assert.equal(d.health, 6553.5);
    near(d.vx, 127 / 16, 1e-9, 'vx clamps');
    near(d.vy, -128 / 16, 1e-9, 'vy clamps');
    assert.equal(d.slow, 2.55);
    assert.equal(d.deflectCharges, 255);
    assert.equal(d.reviveProgress, 255);
});

test('a peer state report round-trips, with no revive target as -1', () => {
    const s = { t: 4000000123, x: 2222.2, y: 1111.1, a: 2.9, vx: -2, vy: 0.5, f: true, rv: 3, lx: 812.4, ly: -97.6 };
    const bytes = encodeState(s);
    assert.equal(bytes.length, STATE_BYTES);
    assert.deepEqual(decodeState(bytes).ev, [], 'no events');
    assert.equal(decodeState(bytes).t, 4000000123, 'the sender clock (playout timing)');
    assert.equal(bytes[0], MSG_STATE);
    const d = decodeState(bytes);
    near(d.x, s.x, POS_STEP, 'x');
    near(d.y, s.y, POS_STEP, 'y');
    angleNear(d.a, s.a, Math.PI / 128, 'aim');
    near(d.vx, -2, 1 / 16, 'vx');
    assert.equal(d.f, true);
    assert.equal(d.rv, 3);
    assert.equal(d.lx, 812, 'where its cursor light shines, from it (whole units)');
    assert.equal(d.ly, -98);
    assert.equal(decodeState(encodeState({ ...s, f: false, rv: -1 })).rv, -1);
});

test('a state report carries the hits, contacts and shots its game judged', () => {
    const ev = [[EV_HIT, 1], [EV_HIT_FREEZE, 65535], [EV_CONTACT, 300], [EV_SHOT, 7], [EV_DEFLECT, 8]];
    const bytes = encodeState({ x: 0, y: 0, a: 0, vx: 0, vy: 0, f: false, rv: -1, ev });
    assert.equal(bytes.length, STATE_BYTES + ev.length * EVENT_BYTES);
    assert.deepEqual(decodeState(bytes).ev, ev);
    // At most MAX_EVENTS ride one report (the count is a byte)
    const many = Array.from({ length: 300 }, (_, i) => [EV_HIT, i + 1]);
    const d = decodeState(encodeState({ x: 0, y: 0, a: 0, vx: 0, vy: 0, f: false, rv: -1, ev: many }));
    assert.equal(d.ev.length, MAX_EVENTS);
    assert.deepEqual(d.ev[MAX_EVENTS - 1], [EV_HIT, MAX_EVENTS]);
});

test('the wrong message type is refused, not misread', () => {
    assert.equal(decodeSnapshot(encodeState({ x: 0, y: 0, a: 0, vx: 0, vy: 0, f: false, rv: -1 })), null);
    assert.equal(decodeState(encodeSnapshot(emptySnap())), null);
});

test('each player row carries where their cursor light shines, from them; far offsets clamp', () => {
    const d = decodeSnapshot(encodeSnapshot(emptySnap({ players: [player(), player({ seat: 1, lx: 99999, ly: -99999 })] }))).players;
    assert.equal(d[0].lx, -640);
    assert.equal(d[0].ly, 355);
    assert.equal(d[1].lx, 32767);
    assert.equal(d[1].ly, -32768);
});
