// ==================== ONLINE CO-OP: HOST ====================
// The host's browser runs the real simulation (enemies, bullets, items,
// damage, XP) exactly as in single player. Each peer moves and aims its
// own character and reports it ~15 times a second; the host places
// remote players where they say they are, fires their guns (as pictures
// only) and streams the world back (js/net/protocol.js).
//
// What touches a player is judged on that player's own screen, as Last
// Stand does: a peer's game decides which of its shots hit, which enemy
// ran into it and which enemy shot struck or was deflected, and reports
// those events; the host applies them. So a hit that landed on the
// shooter's screen always counts, and a dodge that worked on the
// victim's screen never hurts, whatever the ping.
import { encodeSnapshot, snapshotFixedBytes, packEnemyHp, ENEMY_UPDATE_BYTES, MAX_SNAPSHOT_BYTES,
    ENEMY_TYPES, ITEM_TYPES, EV_HIT, EV_HIT_FREEZE, EV_CONTACT, EV_SHOT, EV_DEFLECT,
    PF_DOWNED, PF_BLED_OUT, PF_REVIVABLE, PF_SHIELD, PF_FIRING, PF_LEFT,
    BK_ENEMY, BK_ICE, BK_DEFLECT } from './protocol.js';
import { Timeline, Playout } from './timeline.js';
import { audio } from '../audio/index.js';

const SNAPSHOT_MS = 100;  // 10 Hz world stream
const SYNC_MS = 500;      // clock / wave / weather heartbeat
const REVIVE_RANGE = 100;
const REVIVE_TIME = 2 * 60;
const NULL_INPUT = { keys: {}, codes: {} };
const STATE_SPACING_MS = 66; // peers report about this often (NetClient STATE_MS)

// Byte budget. Cassette's relay allows ~57 KB/s per player (96 bytes
// counted per message) and drops a connection after 5 s over it; aim for
// a small fraction of that so weak connections keep up.
const SEND_BYTES_PER_SEC = 7 * 1024;
const SEND_BURST_BYTES = 3 * 1024;
const MESSAGE_OVERHEAD = 96;
// Enemies this close to a player refresh ~4x as often as the rest
const NEAR_RANGE = 1100;
const NEAR_WEIGHT = 4;

export class NetHost {
    constructor(session) {
        this.session = session;
        this.game = session.game;
        this.remote = new Map(); // seat -> latest reported state
        this.playouts = new Map(); // seat -> { timeline, playout }: their body, played out (js/net/timeline.js)
        this.seq = 0;
        this.nextBulletId = 1;
        this.nextItemId = 1;
        this.nextEnemyId = 1;
        this.snapTimer = 0;
        this.syncTimer = 0;
        this.sendBudget = SEND_BURST_BYTES;
        this.lastSendAt = 0;
        this.aliveEnemyIds = new Set();
        this.enemyById = new Map();  // netId -> enemy (for peers' events)
        this.bulletById = new Map(); // netId -> enemy shot
        this.events = [];            // [seat, kind, id] from peers, applied next frame
        this.hostFiring = false;
        this.bytesSent = 0; // diagnostics/tests
        this._resetBuffers();
    }

    _resetBuffers() {
        this.bulletSpawns = new Map(); // id -> record (Map so a same-window removal cancels it)
        this.bulletRemovals = [];
        this.itemSpawns = new Map();
        this.itemRemovals = [];
    }

    attach() {
        const g = this.game;
        this._resetBuffers();
        this.remote.clear();
        this.playouts.clear();
        this.aliveEnemyIds = new Set();
        this.enemyById.clear();
        this.bulletById.clear();
        this.events = [];
        this.sendBudget = SEND_BURST_BYTES;
        this.lastSendAt = 0;

        g.bulletManager.onSpawn = (b) => {
            // Player shots are never sent: every peer fires them itself
            if (b.isPlayer && !b.enemyType) return;
            b.netId = this._nextId('nextBulletId');
            this.bulletById.set(b.netId, b);
            let kind = BK_DEFLECT; // a deflected enemy shot
            if (!b.isPlayer) kind = b.enemyType === 'ice' ? BK_ICE : BK_ENEMY;
            this.bulletSpawns.set(b.netId, {
                id: b.netId,
                kind,
                owner: b.ownerId !== undefined ? this._seatOfId(b.ownerId) : 255,
                x: b.x, y: b.y,
                angle: b.angle,
                speed: b.speed,
                range: b.maxDistance - b.distanceTraveled,
                yHeight: b.yHeight
            });
        };
        g.bulletManager.onRemove = (b) => {
            if (!b.netId) return;
            this.bulletById.delete(b.netId);
            if (this.bulletSpawns.has(b.netId)) this.bulletSpawns.delete(b.netId);
            else this.bulletRemovals.push(b.netId);
        };
        g.itemManager.onSpawn = (item) => {
            item.netId = this._nextId('nextItemId');
            const [angle, speed, duration] = item.tossArgs || [0, 0, 0];
            this.itemSpawns.set(item.netId, {
                id: item.netId,
                type: Math.max(0, ITEM_TYPES.indexOf(item.type)),
                x: item.x, y: item.y,
                tossAngle: angle, tossSpeed: speed, tossDuration: duration
            });
        };
        g.itemManager.onRemove = (item, collector) => {
            if (!item.netId) return;
            if (this.itemSpawns.has(item.netId)) this.itemSpawns.delete(item.netId);
            const by = collector && collector.netSeat !== undefined ? collector.netSeat : 255;
            this.itemRemovals.push({ id: item.netId, by });
        };
    }

    detach() {
        const g = this.game;
        if (g.bulletManager) g.bulletManager.onSpawn = g.bulletManager.onRemove = null;
        if (g.itemManager) g.itemManager.onSpawn = g.itemManager.onRemove = null;
        this.remote.clear();
        this.playouts.clear();
        this.enemyById.clear();
        this.bulletById.clear();
        this.events = [];
        this._resetBuffers();
    }

    _nextId(counter) {
        const id = this[counter];
        this[counter] = id >= 65535 ? 1 : id + 1;
        return id;
    }

    _seatOfId(playerId) {
        const p = this.game.players[playerId];
        return p && p.netSeat !== undefined ? p.netSeat : 255;
    }

    // ---- inbound ----

    /** A peer's own report (MSG_STATE): movement, aim, and what its game judged. */
    onState(seat, msg) {
        const p = this.session.playerBySeat(seat);
        if (!p || p === this.game.player) return;
        for (const [kind, id] of msg.ev) this.events.push([seat, kind, id]);
        this.remote.set(seat, msg);
        p.netLightOffset = { x: msg.lx, y: msg.ly };
        const pl = this._playout(seat);
        pl.timeline.heard(msg.t, performance.now());
        pl.playout.feed(msg.t, msg.x, msg.y, msg.vx, msg.vy, msg.a);
    }

    _playout(seat) {
        let pl = this.playouts.get(seat);
        if (!pl) {
            pl = { timeline: new Timeline(STATE_SPACING_MS), playout: new Playout() };
            this.playouts.set(seat, pl);
        }
        return pl;
    }

    // ---- simulation hooks (called from Game.update) ----

    /**
     * Replaces the local 2P player loop. The host's own character runs on
     * the keyboard/mouse; remote characters tick their timers here and take
     * the reported position, facing and trigger.
     */
    updatePlayers(effectiveScale, aimX, aimZ, autoFiring) {
        const g = this.game;
        const now = performance.now();
        const menuOpen = this.session.menuOpen();
        this._applyEvents();
        for (const p of g.players) {
            if (p === g.player) {
                p.update(menuOpen ? NULL_INPUT : g.input, aimX, aimZ, g.rendering.camYaw || 0, effectiveScale);
                this.hostFiring = !menuOpen && !p.isDowned && p.health > 0 && !!(g.input.mouseDown || autoFiring);
                if (!menuOpen && p.shoot(g.input.mouseDown || autoFiring)) {
                    g.bulletManager.createPlayerBullets(p);
                }
                continue;
            }
            if (p.netLeft) continue;
            const r = this.remote.get(p.netSeat);
            // Timers (regen, shield, deflect, freeze DoT, bleed-out) run here;
            // NULL_INPUT means update() itself never moves the body
            p.update(NULL_INPUT, p.x + Math.cos(p.angle) * 100, p.y + Math.sin(p.angle) * 100, 0, effectiveScale);
            if (!r || p.isDowned || p.health <= 0) {
                p.vx = 0;
                p.vy = 0;
                continue;
            }
            // Their body where their own screen had it, at their freshest
            // report's time (js/net/timeline.js: enemies chase this copy)
            const pl = this._playout(p.netSeat);
            if (!pl.playout.place(p, pl.timeline.advance(now) + (pl.timeline.behind || 0), now)) p.angle = r.a;
            p.vx = r.vx;
            p.vy = r.vy;
            if (r.f && p.shoot(true)) this._fireCosmetic(p);
        }
    }

    /** A teammate's shots here are pictures: their game judges the hits. */
    _fireCosmetic(p) {
        const list = this.game.bulletManager.bullets;
        const before = list.length;
        this.game.bulletManager.createPlayerBullets(p);
        for (let i = before; i < list.length; i++) list[i].cosmetic = true;
    }

    /**
     * Applies what peers' games judged since the last frame. An event for
     * an enemy or shot that is already gone (killed by someone else first,
     * or expended) is dropped; a player who is down or gone deals nothing.
     */
    _applyEvents() {
        if (this.events.length === 0) return;
        const g = this.game;
        const bm = g.bulletManager;
        const events = this.events;
        this.events = [];
        for (const [seat, kind, id] of events) {
            const p = this.session.playerBySeat(seat);
            if (!p || p.netLeft || p.isDowned || p.health <= 0) continue;
            if (kind === EV_HIT || kind === EV_HIT_FREEZE || kind === EV_CONTACT) {
                const e = this.enemyById.get(id);
                if (!e || e.isDying || e.health <= 0) continue;
                if (kind === EV_CONTACT) {
                    g.physicsSystem.handlePlayerCollision(e, p, false);
                    // Their screen already expended it, even if the blow downed them
                    if (!e.isDying) {
                        g.healthBarSystem.unregister(e);
                        e.startDeath();
                    }
                } else {
                    // The host's copy of the shooter has the same build (picks are shared)
                    bm.applyPlayerHit(e, {
                        damage: p.damage, x: e.x, y: e.y,
                        splashRadius: p.splashRadius, splashDamageRatio: p.splashDamageRatio,
                        freeze: kind === EV_HIT_FREEZE
                    });
                }
            } else if (kind === EV_SHOT || kind === EV_DEFLECT) {
                const b = this.bulletById.get(id);
                if (!b || b.isPlayer) continue;
                // Deflected if it came from the front on their screen (the
                // host's copy of their facing lags) and a charge is left
                if (kind === EV_DEFLECT && p.deflectUnlocked && p.deflectCharges > 0) {
                    bm.deflectBullet(b, p);
                } else {
                    bm.applyEnemyShot(b, p);
                    bm.remove(b);
                }
            }
        }
    }

    /** Hold-[E] revives between any players (2P's ResurrectionSystem is pairwise). */
    updateRevives(effectiveScale) {
        const g = this.game;
        for (const downed of g.players) {
            if (!downed.isDowned || !downed.canBeRevived) continue;
            let reviver = null;
            for (const r of g.players) {
                if (r === downed || r.isDowned || r.health <= 0 || r.netLeft) continue;
                if (Math.hypot(r.x - downed.x, r.y - downed.y) >= REVIVE_RANGE) continue;
                const wants = r === g.player
                    ? (!!g.input.keys['e'] && !this.session.menuOpen())
                    : (this.remote.get(r.netSeat) || {}).rv === downed.netSeat;
                if (wants) { reviver = r; break; }
            }
            if (reviver) {
                downed.reviveProgress += effectiveScale;
                downed.netReviverColor = reviver.color;
                if (downed.reviveProgress >= REVIVE_TIME) {
                    downed.revive();
                    audio.sfx.revive();
                    if (reviver === g.player && g.cassette) g.cassette.onRevive();
                    g.particleManager.create(downed.x, downed.y, '#00ff00', 30);
                }
            } else {
                downed.reviveProgress = Math.max(0, downed.reviveProgress - effectiveScale);
            }
            downed.visuals.setReviveProgress(downed.isDowned ? downed.reviveProgress / REVIVE_TIME : 0,
                downed.netReviverColor || downed.color);
        }
        this.session.updateRevivePrompt();
    }

    /** Enemies spawn around a random standing player (not always the host). */
    spawnAnchor() {
        const g = this.game;
        const alive = g.players.filter(p => !p.isDowned && p.health > 0 && !p.netLeft);
        if (alive.length === 0) return g.player;
        return alive[Math.floor(Math.random() * alive.length)];
    }

    /** A peer left mid-run: their body stays as a husk that can't be revived. */
    onPlayerLeft(seat) {
        const g = this.game;
        const p = this.session.playerBySeat(seat);
        if (!p || p.netLeft) return;
        p.netLeft = true;
        p.isDowned = true;
        p.isBledOut = true;
        p.canBeRevived = false;
        p.health = 0;
        this.remote.delete(seat);
        this.session.levelUp.hostPlayerGone(seat);
        if (g.state === 'playing' && g.players.every(q => q.isDowned || q.health <= 0)) {
            g.gameOver();
        }
    }

    // ---- outbound ----

    tick(dt) {
        this.snapTimer += dt;
        this.syncTimer += dt;
        if (this.snapTimer >= SNAPSHOT_MS) {
            this.snapTimer = Math.min(this.snapTimer - SNAPSHOT_MS, SNAPSHOT_MS);
            this._sendSnapshot();
        }
        if (this.syncTimer >= SYNC_MS) {
            this.syncTimer = 0;
            this._sendSync();
        }
    }

    _sendSnapshot() {
        const g = this.game;
        const players = g.players.map(p => {
            const r = this.remote.get(p.netSeat);
            // Peers fire everyone's gun from this flag, so it must be exact
            const firing = p === g.player ? this.hostFiring : !!(r && r.f);
            let flags = 0;
            if (p.isDowned) flags |= PF_DOWNED;
            if (p.isBledOut) flags |= PF_BLED_OUT;
            if (p.canBeRevived) flags |= PF_REVIVABLE;
            if (p.shieldActive) flags |= PF_SHIELD;
            if (firing) flags |= PF_FIRING;
            if (p.netLeft) flags |= PF_LEFT;
            return {
                seat: p.netSeat,
                x: p.x, y: p.y, angle: p.angle,
                // per tick of wall time (the host's own vx is its last step's movement)
                vx: (p.vx || 0) / (p === g.player ? (g.lastDtFactor || 1) : 1),
                vy: (p.vy || 0) / (p === g.player ? (g.lastDtFactor || 1) : 1),
                health: p.health, maxHealth: p.maxHealth,
                xp: p.xp, xpToLevel: p.xpToLevel, level: p.level,
                flags,
                downedTimer: p.downedTimer, reviveProgress: p.reviveProgress,
                slow: p.slowEffects.reduce((s, e) => s + e.amount, 0),
                deflectCharges: p.deflectCharges || 0,
                // where their cursor light shines, from them (ours from our cursor)
                ...lightOffset(p, g)
            };
        });

        // Byte budget for this snapshot (token bucket)
        const now = performance.now();
        if (this.lastSendAt) {
            this.sendBudget = Math.min(SEND_BURST_BYTES,
                this.sendBudget + (now - this.lastSendAt) / 1000 * SEND_BYTES_PER_SEC);
        }
        this.lastSendAt = now;

        // New enemies always go out whole; known ones compete for the
        // budget as corrections (peers move them on their own meanwhile).
        // Just hit or (un)frozen first, then the stalest, near ones 4x.
        const seq = this.seq + 1;
        const alive = new Set();
        const enemySpawns = [];
        const candidates = [];
        const standing = g.players.filter(p => !p.netLeft);
        for (const e of g.enemies) {
            if (e.isDying) continue;
            const hp = e.maxHealth > 0 ? e.health / e.maxHealth : 0;
            const frozen = !!e.frozen;
            if (!e.netId) {
                e.netId = this._nextId('nextEnemyId');
                this.enemyById.set(e.netId, e);
                e.netSentSeq = seq;
                e.netHp = packEnemyHp(hp, frozen);
                enemySpawns.push({
                    id: e.netId,
                    type: Math.max(0, ENEMY_TYPES.indexOf(e.type)),
                    x: e.x, y: e.y,
                    speed: e.speed,
                    size: e.width,
                    hp, frozen
                });
                alive.add(e.netId);
                continue;
            }
            alive.add(e.netId);
            const packedHp = packEnemyHp(hp, frozen);
            let prio;
            if (packedHp !== e.netHp) {
                prio = 1e6 + (seq - e.netSentSeq);
            } else {
                let near = false;
                for (const p of standing) {
                    const dx = p.x - e.x, dy = p.y - e.y;
                    if (dx * dx + dy * dy < NEAR_RANGE * NEAR_RANGE) { near = true; break; }
                }
                prio = (seq - e.netSentSeq) * (near ? NEAR_WEIGHT : 1);
            }
            candidates.push({ e, prio, hp, frozen, packedHp });
        }
        const enemyRemovals = [];
        for (const id of this.aliveEnemyIds) {
            if (alive.has(id)) continue;
            enemyRemovals.push(id);
            this.enemyById.delete(id);
        }
        this.aliveEnemyIds = alive;

        const snap = {
            seq,
            time: Math.round(now),
            players,
            enemySpawns,
            enemyUpdates: [],
            enemyRemovals,
            bulletSpawns: [...this.bulletSpawns.values()],
            bulletRemovals: this.bulletRemovals,
            itemSpawns: [...this.itemSpawns.values()],
            itemRemovals: this.itemRemovals
        };
        const allowed = Math.min(MAX_SNAPSHOT_BYTES, this.sendBudget - MESSAGE_OVERHEAD);
        const room = Math.max(0, Math.floor((allowed - snapshotFixedBytes(snap)) / ENEMY_UPDATE_BYTES));
        if (candidates.length > room) candidates.sort((a, b) => b.prio - a.prio);
        for (let i = 0; i < candidates.length && i < room; i++) {
            const c = candidates[i];
            c.e.netSentSeq = seq;
            c.e.netHp = c.packedHp;
            snap.enemyUpdates.push({ id: c.e.netId, x: c.e.x, y: c.e.y, hp: c.hp, frozen: c.frozen });
        }

        this.seq = seq;
        const bytes = encodeSnapshot(snap);
        this._resetBuffers();
        this.sendBudget -= bytes.length + MESSAGE_OVERHEAD;
        this.bytesSent += bytes.length + MESSAGE_OVERHEAD;
        this.session.send(bytes);
    }

    _sendSync() {
        const g = this.game;
        const w = g.weather;
        this.session.send({
            t: 'sync',
            gt: g.gameTime,
            wave: g.wave,
            kills: g.kills,
            souls: g.runSouls || 0,
            w: w ? { st: w.weatherState, tm: w.weatherTimer, nx: w.nextWeatherTimer } : null
        });
    }

    /** Run over for everyone: peers bank their own souls from these numbers. */
    broadcastEnd(victory) {
        const g = this.game;
        this._sendSnapshot(); // final positions/health first
        this.session.send({
            t: 'end',
            victory: !!victory,
            gt: g.gameTime,
            wave: g.wave,
            kills: g.kills,
            souls: g.runSouls || 0,
            stats: g.stats
        });
    }
}

/** A player's cursor light, from their position: { lx, ly } for the snapshot. */
function lightOffset(p, g) {
    if (p === g.player) {
        const t = g.lighting.getCursorTarget();
        return t ? { lx: t.x - p.x, ly: t.z - p.y } : { lx: 0, ly: 0 };
    }
    const o = p.netLightOffset;
    return o ? { lx: o.x, ly: o.y } : { lx: 0, ly: 0 };
}
