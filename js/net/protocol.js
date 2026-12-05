// ==================== ONLINE CO-OP WIRE FORMAT ====================
// Binary messages for the two streams that run all game long; everything
// else (lobby, level-up rounds, the heartbeat) is small JSON.
//
// Bandwidth is the design constraint: Cassette's relay counts 96 bytes
// per message on top of the payload, and the target is well under
// 10 KB/s for the host even with hundreds of enemies. So:
//  - peers simulate enemy movement themselves (it only depends on player
//    positions), and the host sends each enemy once when it spawns, then
//    small position/health corrections as its byte budget allows;
//  - nobody sends player bullets: every peer fires each player's gun
//    from their aim and trigger state, as the host does;
//  - positions are quantized to 1/8 unit, angles to a byte.
//
// Snapshot (host -> all, MSG_SNAPSHOT), little endian:
//   u8 type, u32 seq, u32 host clock (ms), u8 nPlayers,
//   u16 nEnemySpawns, nEnemyUpdates, nEnemyRemovals,
//   u16 nBulletSpawns, nBulletRemovals, nItemSpawns, nItemRemovals
//   players[]        PLAYER_BYTES
//   enemySpawns[]    ENEMY_SPAWN_BYTES  (id, type, pos, speed, size, hp|frozen)
//   enemyUpdates[]   ENEMY_UPDATE_BYTES (id, pos, hp|frozen)
//   enemyRemovals[]  u16 id (died)
//   bulletSpawns[]   BULLET_BYTES (enemy shots and deflected shots only)
//   bulletRemovals[] u16 id
//   itemSpawns[]     ITEM_BYTES
//   itemRemovals[]   u16 id + u8 collector seat (255 = none)
//
// State (peer -> host, MSG_STATE), 15-20 times a second:
//   u8 type, u32 sender clock (ms), own position, aim, velocity, trigger,
//   revive target, light (i16 x, y from its position: where its cursor
//   light shines, drawn on every screen), u8 nEvents, events[] EVENT_BYTES (u8 kind, u16 id).
// Events are what the peer's own game judged since its last report, as
// its screen showed them (the host applies them as they come):
//   EV_HIT / EV_HIT_FREEZE  its shot struck enemy `id` (and froze it)
//   EV_CONTACT              enemy `id` ran into it (and expends itself)
//   EV_SHOT / EV_DEFLECT    enemy shot `id` struck it / it deflected it

export const MSG_SNAPSHOT = 1;
export const MSG_STATE = 2;

export const ENEMY_TYPES = ['basic', 'fast', 'tank', 'shooter', 'ice'];
export const ITEM_TYPES = ['xp', 'health'];

// Player flags
export const PF_DOWNED = 1;
export const PF_BLED_OUT = 2;
export const PF_REVIVABLE = 4;
export const PF_SHIELD = 8;
export const PF_FIRING = 16;
export const PF_LEFT = 32;

// Bullet kinds (player shots are never sent)
export const BK_ENEMY = 1;
export const BK_ICE = 2;
export const BK_DEFLECT = 3; // an enemy shot a player deflected back

export const HEADER_BYTES = 1 + 4 + 4 + 1 + 2 * 7;
export const PLAYER_BYTES = 1 + 2 + 2 + 1 + 1 + 1 + 2 + 2 + 4 + 4 + 2 + 1 + 2 + 1 + 1 + 1 + 2 + 2;
export const ENEMY_SPAWN_BYTES = 2 + 1 + 2 + 2 + 2 + 1 + 1;
export const ENEMY_UPDATE_BYTES = 2 + 2 + 2 + 1;
export const BULLET_BYTES = 2 + 1 + 1 + 2 + 2 + 2 + 2 + 2 + 1;
export const ITEM_BYTES = 2 + 1 + 2 + 2 + 1 + 1 + 1;
export const STATE_BYTES = 1 + 4 + 2 + 2 + 1 + 1 + 1 + 1 + 1 + 1 + 2 + 2;
export const EVENT_BYTES = 1 + 2;
export const MAX_EVENTS = 255;

// Event kinds (peer -> host, on MSG_STATE)
export const EV_HIT = 1;
export const EV_HIT_FREEZE = 2;
export const EV_CONTACT = 3;
export const EV_SHOT = 4;
export const EV_DEFLECT = 5;

// Keep a snapshot comfortably under Cassette's 16 KB message cap
export const MAX_SNAPSHOT_BYTES = 15 * 1024;

const POS_OFFSET = 200; // enemies may stand a little outside the field
const POS_SCALE = 8;
const TAU = Math.PI * 2;
const HP_MAX = 127;     // enemy health: 7 bits of fraction + the frozen bit
const VEL_SCALE = 16;   // player velocity (units/tick) in an i8

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const packPos = (v) => clamp(Math.round((v + POS_OFFSET) * POS_SCALE), 0, 65535);
export const unpackPos = (v) => v / POS_SCALE - POS_OFFSET;

const wrapAngle = (a) => ((a % TAU) + TAU) % TAU;
const packAngle8 = (a) => Math.round(wrapAngle(a) / TAU * 256) & 255;
const packAngle16 = (a) => Math.round(wrapAngle(a) / TAU * 65536) & 65535;
function unpackAngle(v, steps) {
    const a = (v / steps) * TAU;
    return a > Math.PI ? a - TAU : a;
}

/** Enemy health fraction (0..1) and frozen state in one byte. */
export const packEnemyHp = (hp, frozen) => (frozen ? 128 : 0) | clamp(Math.round(hp * HP_MAX), 0, HP_MAX);
const unpackEnemyHp = (b) => ({ hp: (b & 127) / HP_MAX, frozen: (b & 128) !== 0 });

class Writer {
    constructor(size) {
        this.buf = new ArrayBuffer(size);
        this.v = new DataView(this.buf);
        this.o = 0;
    }
    u8(x) { this.v.setUint8(this.o, x); this.o += 1; }
    i8(x) { this.v.setInt8(this.o, clamp(Math.round(x), -128, 127)); this.o += 1; }
    i16(x) { this.v.setInt16(this.o, clamp(Math.round(x), -32768, 32767), true); this.o += 2; }
    u16(x) { this.v.setUint16(this.o, clamp(Math.round(x), 0, 65535), true); this.o += 2; }
    u32(x) { this.v.setUint32(this.o, x >>> 0, true); this.o += 4; }
    f32(x) { this.v.setFloat32(this.o, x, true); this.o += 4; }
    bytes() { return new Uint8Array(this.buf); }
}

class Reader {
    constructor(bytes) {
        this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        this.o = 0;
    }
    u8() { const x = this.v.getUint8(this.o); this.o += 1; return x; }
    i8() { const x = this.v.getInt8(this.o); this.o += 1; return x; }
    i16() { const x = this.v.getInt16(this.o, true); this.o += 2; return x; }
    u16() { const x = this.v.getUint16(this.o, true); this.o += 2; return x; }
    u32() { const x = this.v.getUint32(this.o, true); this.o += 4; return x; }
    f32() { const x = this.v.getFloat32(this.o, true); this.o += 4; return x; }
}

/** Bytes a snapshot takes before any enemy update records. */
export function snapshotFixedBytes(snap) {
    return HEADER_BYTES +
        snap.players.length * PLAYER_BYTES +
        snap.enemySpawns.length * ENEMY_SPAWN_BYTES +
        snap.enemyRemovals.length * 2 +
        snap.bulletSpawns.length * BULLET_BYTES +
        snap.bulletRemovals.length * 2 +
        snap.itemSpawns.length * ITEM_BYTES +
        snap.itemRemovals.length * 3;
}

/** Encodes a snapshot. Enemy updates past the 16 KB message cap are left out. */
export function encodeSnapshot(snap) {
    const fixed = snapshotFixedBytes(snap);
    const room = Math.max(0, Math.floor((MAX_SNAPSHOT_BYTES - fixed) / ENEMY_UPDATE_BYTES));
    const updates = snap.enemyUpdates.length > room ? snap.enemyUpdates.slice(0, room) : snap.enemyUpdates;

    const w = new Writer(fixed + updates.length * ENEMY_UPDATE_BYTES);
    w.u8(MSG_SNAPSHOT);
    w.u32(snap.seq);
    w.u32(snap.time || 0);
    w.u8(snap.players.length);
    w.u16(snap.enemySpawns.length);
    w.u16(updates.length);
    w.u16(snap.enemyRemovals.length);
    w.u16(snap.bulletSpawns.length);
    w.u16(snap.bulletRemovals.length);
    w.u16(snap.itemSpawns.length);
    w.u16(snap.itemRemovals.length);

    for (const p of snap.players) {
        w.u8(p.seat);
        w.u16(packPos(p.x)); w.u16(packPos(p.y));
        w.u8(packAngle8(p.angle));
        w.i8(p.vx * VEL_SCALE); w.i8(p.vy * VEL_SCALE);
        w.u16(p.health * 10); w.u16(p.maxHealth * 10);
        w.f32(p.xp); w.f32(p.xpToLevel);
        w.u16(p.level);
        w.u8(p.flags);
        w.u16(p.downedTimer);
        w.u8(clamp(Math.round(p.reviveProgress), 0, 255));
        w.u8(clamp(Math.round(p.slow * 100), 0, 255));
        w.u8(Math.min(255, p.deflectCharges | 0));
        w.i16(p.lx || 0); w.i16(p.ly || 0);
    }
    for (const e of snap.enemySpawns) {
        w.u16(e.id);
        w.u8(e.type);
        w.u16(packPos(e.x)); w.u16(packPos(e.y));
        w.u16(e.speed * 1000);
        w.u8(Math.min(255, e.size | 0));
        w.u8(packEnemyHp(e.hp, e.frozen));
    }
    for (const e of updates) {
        w.u16(e.id);
        w.u16(packPos(e.x)); w.u16(packPos(e.y));
        w.u8(packEnemyHp(e.hp, e.frozen));
    }
    for (const id of snap.enemyRemovals) w.u16(id);
    for (const b of snap.bulletSpawns) {
        w.u16(b.id);
        w.u8(b.kind);
        w.u8(b.owner);
        w.u16(packPos(b.x)); w.u16(packPos(b.y));
        w.u16(packAngle16(b.angle));
        w.u16(b.speed * 100);
        w.u16(b.range);
        w.u8(Math.min(255, Math.round(b.yHeight)));
    }
    for (const id of snap.bulletRemovals) w.u16(id);
    for (const it of snap.itemSpawns) {
        w.u16(it.id);
        w.u8(it.type);
        w.u16(packPos(it.x)); w.u16(packPos(it.y));
        w.u8(packAngle8(it.tossAngle));
        w.u8(clamp(Math.round(it.tossSpeed * 40), 0, 255));
        w.u8(clamp(Math.round(it.tossDuration), 0, 255));
    }
    for (const r of snap.itemRemovals) {
        w.u16(r.id);
        w.u8(r.by);
    }
    return w.bytes();
}

export function decodeSnapshot(bytes) {
    const r = new Reader(bytes);
    if (r.u8() !== MSG_SNAPSHOT) return null;
    const snap = {
        seq: r.u32(),
        time: r.u32(),
        players: [], enemySpawns: [], enemyUpdates: [], enemyRemovals: [],
        bulletSpawns: [], bulletRemovals: [], itemSpawns: [], itemRemovals: []
    };
    const nP = r.u8();
    const nES = r.u16(), nEU = r.u16(), nER = r.u16();
    const nBS = r.u16(), nBR = r.u16(), nIS = r.u16(), nIR = r.u16();

    for (let i = 0; i < nP; i++) {
        snap.players.push({
            seat: r.u8(),
            x: unpackPos(r.u16()), y: unpackPos(r.u16()),
            angle: unpackAngle(r.u8(), 256),
            vx: r.i8() / VEL_SCALE, vy: r.i8() / VEL_SCALE,
            health: r.u16() / 10, maxHealth: r.u16() / 10,
            xp: r.f32(), xpToLevel: r.f32(),
            level: r.u16(),
            flags: r.u8(),
            downedTimer: r.u16(),
            reviveProgress: r.u8(),
            slow: r.u8() / 100,
            deflectCharges: r.u8(),
            lx: r.i16(), ly: r.i16()
        });
    }
    for (let i = 0; i < nES; i++) {
        const id = r.u16(), type = r.u8();
        const x = unpackPos(r.u16()), y = unpackPos(r.u16());
        const speed = r.u16() / 1000, size = r.u8();
        snap.enemySpawns.push({ id, type, x, y, speed, size, ...unpackEnemyHp(r.u8()) });
    }
    for (let i = 0; i < nEU; i++) {
        const id = r.u16();
        const x = unpackPos(r.u16()), y = unpackPos(r.u16());
        snap.enemyUpdates.push({ id, x, y, ...unpackEnemyHp(r.u8()) });
    }
    for (let i = 0; i < nER; i++) snap.enemyRemovals.push(r.u16());
    for (let i = 0; i < nBS; i++) {
        snap.bulletSpawns.push({
            id: r.u16(), kind: r.u8(), owner: r.u8(),
            x: unpackPos(r.u16()), y: unpackPos(r.u16()),
            angle: unpackAngle(r.u16(), 65536),
            speed: r.u16() / 100,
            range: r.u16(),
            yHeight: r.u8()
        });
    }
    for (let i = 0; i < nBR; i++) snap.bulletRemovals.push(r.u16());
    for (let i = 0; i < nIS; i++) {
        snap.itemSpawns.push({
            id: r.u16(), type: r.u8(),
            x: unpackPos(r.u16()), y: unpackPos(r.u16()),
            tossAngle: unpackAngle(r.u8(), 256),
            tossSpeed: r.u8() / 40,
            tossDuration: r.u8()
        });
    }
    for (let i = 0; i < nIR; i++) snap.itemRemovals.push({ id: r.u16(), by: r.u8() });
    return snap;
}

/**
 * A peer's own state: its clock, where it is, where it aims, trigger,
 * revive target, and the events its game judged ([kind, id] pairs; at
 * most MAX_EVENTS, the rest are for the caller to send next time).
 */
export function encodeState(s) {
    const ev = s.ev || [];
    const n = Math.min(ev.length, MAX_EVENTS);
    const w = new Writer(STATE_BYTES + n * EVENT_BYTES);
    w.u8(MSG_STATE);
    w.u32(s.t || 0);
    w.u16(packPos(s.x)); w.u16(packPos(s.y));
    w.u8(packAngle8(s.a));
    w.i8(s.vx * VEL_SCALE); w.i8(s.vy * VEL_SCALE);
    w.u8(s.f ? 1 : 0);
    w.u8(s.rv >= 0 ? s.rv : 255);
    w.i16(s.lx || 0); w.i16(s.ly || 0);
    w.u8(n);
    for (let i = 0; i < n; i++) {
        w.u8(ev[i][0]);
        w.u16(ev[i][1]);
    }
    return w.bytes();
}

export function decodeState(bytes) {
    const r = new Reader(bytes);
    if (r.u8() !== MSG_STATE) return null;
    const t = r.u32();
    const x = unpackPos(r.u16()), y = unpackPos(r.u16());
    const a = unpackAngle(r.u8(), 256);
    const vx = r.i8() / VEL_SCALE, vy = r.i8() / VEL_SCALE;
    const f = r.u8() === 1;
    const rv = r.u8();
    const lx = r.i16(), ly = r.i16();
    const n = r.u8();
    const ev = [];
    for (let i = 0; i < n; i++) ev.push([r.u8(), r.u16()]);
    return { t, x, y, a, vx, vy, f, rv: rv === 255 ? -1 : rv, lx, ly, ev };
}
