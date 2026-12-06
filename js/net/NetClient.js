// ==================== ONLINE CO-OP: CLIENT ====================
// A non-host peer. It runs its own character (movement, aim, the
// trigger) so controls feel instant, and rebuilds the rest of the world
// from the host's snapshots as cheaply as it can (js/net/protocol.js):
//  - enemies run their own movement AI here (it only depends on player
//    positions); the host's occasional corrections are blended in;
//  - every player's gun is fired here from their reported aim and
//    trigger;
//  - enemy shots and pickups are replayed from spawn events.
// What touches our own character is judged here, as this screen shows
// it (as in Last Stand): which of our shots hit which enemy (and froze
// it), which enemy ran into us, which enemy shot struck us or was
// deflected. Those go to the host as events on our state report; the
// host applies them, so health, deaths and XP stay the host's. Our own
// hits spark and sound at once; deaths show when the host confirms.
import { decodeSnapshot, encodeState, ENEMY_TYPES, ITEM_TYPES,
    PF_DOWNED, PF_BLED_OUT, PF_REVIVABLE, PF_SHIELD, PF_FIRING, PF_LEFT,
    BK_ENEMY, BK_ICE, BK_DEFLECT, STATE_BYTES, EVENT_BYTES, MAX_EVENTS,
    EV_HIT, EV_HIT_FREEZE, EV_CONTACT, EV_SHOT, EV_DEFLECT } from './protocol.js';
import { BulletManager } from '../entities/bullet-manager.js';
import { Timeline, Playout } from './timeline.js';
import { Enemy } from '../entities/Enemy.js';
import { Bullet } from '../entities/Bullet.js';
import { Item } from '../entities/Item.js';
import { PARTICLE_COUNT_DEATH, PARTICLE_COUNT_HIT, WEATHER_SLOW_AMOUNT, SHOOTER_STOP_RANGE } from '../constants.js';
import { DEFAULT_FOG_DENSITY } from '../biomes.js';
import { audio } from '../audio/index.js';

const STATE_MS = 66;      // own position report rate (15 Hz)
const EVENT_MS = 33;      // with events waiting, report sooner (30 Hz)
const PING_MS = 2000;     // round-trip timing for enemy corrections
const PING_FIRST_MS = 250; // ...but the first few quickly, so a run starts with a measured trip
const PINGS_FIRST = 8;
const SNAP_RESYNC = 160;  // a correction this far off snaps instead of blending
const BLEND_PER_TICK = 0.04; // share of a correction applied per 144 Hz tick
const TARGET_DT = 6.944;  // game ticks are 144/sec
const REVIVE_RANGE = 100;
// How long after letting go of E a revive the host reports still counts as this guest's
const REVIVE_CREDIT_MS = 1500;
const REVIVE_TIME = 2 * 60;
const NULL_INPUT = { keys: {}, codes: {} };
const ENEMY_HP_SCALE = 100; // mirrored enemies carry health as a 0..100 fraction
/** a snapshot is never taken to be older than this, ms (a stall, a hidden tab) */
const SNAP_AGE_MOST = 1000;

export class NetClient {
    constructor(session) {
        this.session = session;
        this.game = session.game;
        this.enemyMap = new Map();
        this.bulletMap = new Map();
        this.itemMap = new Map();
        this.stateTimer = 0;
        this.lastSnapAt = 0;
        this.lastSeq = 0;
        this.pingTimer = 0;
        this.pings = 0;
        this.rtt = 120;
        /** the quickest round trip lately, ms (creeps up if the link gets slower) */
        this.minRtt = Infinity;
        this.bytesSent = 0; // diagnostics/tests
        this.events = [];   // [kind, id] judged here, for the next report
        this.lastDtFactor = 1;
        // Teammates are played out on the host's clock (js/net/timeline.js)
        this.timeline = new Timeline(100);
        this.playouts = new Map(); // seat -> Playout
    }

    attach() {
        this.enemyMap.clear();
        this.bulletMap.clear();
        this.itemMap.clear();
        this.lastSnapAt = 0;
        this.lastSeq = 0;
        this.pingTimer = 0;
        this.pings = 0;
        this.events = [];
        this.timeline = new Timeline(100);
        this.playouts = new Map();
        this.snapAge = undefined;
    }

    detach() {
        this.attach();
    }

    _me() {
        return this.game.player;
    }

    // ---- outbound ----

    tick(dt) {
        this.pingTimer += dt;
        if (this.pingTimer >= (this.pings < PINGS_FIRST ? PING_FIRST_MS : PING_MS)) {
            this.pingTimer = 0;
            this.pings++;
            this.session.sendToHost({ t: 'ping', c: performance.now() });
        }
        this.stateTimer += dt;
        if (this.stateTimer < (this.events.length ? EVENT_MS : STATE_MS)) return;
        this.stateTimer = 0;
        const me = this._me();
        if (!me) return;
        const ev = this.events.splice(0, MAX_EVENTS);
        const light = this.game.lighting.getCursorTarget();
        this.session.sendToHost(encodeState({
            t: Math.round(performance.now()),
            x: me.x, y: me.y,
            a: me.angle,
            // vx/vy are the last step's movement: report it per tick of wall time
            vx: (me.vx || 0) / this.lastDtFactor, vy: (me.vy || 0) / this.lastDtFactor,
            f: this.firing,
            rv: this.reviveTarget !== undefined ? this.reviveTarget : -1,
            // where our cursor light shines, from us: every screen draws it
            lx: light ? light.x - me.x : 0, ly: light ? light.z - me.y : 0,
            ev
        }));
        this.bytesSent += STATE_BYTES + ev.length * EVENT_BYTES + 96;
    }

    onPong(msg) {
        const rtt = performance.now() - msg.c;
        if (!(rtt >= 0 && rtt < 5000)) return;
        this.rtt += (rtt - this.rtt) * 0.3;
        this.minRtt = Math.min(rtt, Number.isFinite(this.minRtt) ? this.minRtt + (rtt - this.minRtt) * 0.05 : rtt);
    }

    /**
     * How long ago, on the host, snapshot `snap` (stamped with the host's
     * clock) was taken, ms: the quickest trip there is (half the quickest
     * round trip) plus how much later than the quickest snapshot this one
     * came. A jittery link's snapshots each come late by their own amount,
     * and a smoothed half round trip under-leads all of them: every moving
     * enemy then settled a steady 10-25 units behind the host's.
     */
    snapshotAge(snap, now) {
        const late = Math.max(0, this.timeline.freshest - (snap.time - now));
        const trip = (Number.isFinite(this.minRtt) ? this.minRtt : this.rtt) / 2;
        return Math.min(SNAP_AGE_MOST, trip + late);
    }

    // ---- inbound ----

    onSync(msg) {
        const g = this.game;
        g.gameTime = msg.gt;
        if (msg.wave !== g.wave && g.state === 'playing') audio.sfx.wave();
        g.wave = msg.wave;
        g.kills = msg.kills;
        g.runSouls = msg.souls;
        // Weather: adopt the host's storm clock; our WeatherManager then
        // runs the visuals and the local slow on our own character
        const w = g.weather;
        if (w && msg.w) {
            if (msg.w.st === 'active' && w.weatherState !== 'active') {
                w.triggerWeather(g.currentBiome);
                g.baseFogDensity = g.currentBiome.weatherFogDensity || DEFAULT_FOG_DENSITY * 3;
            } else if (msg.w.st === 'none' && w.weatherState === 'active') {
                w.endWeather(g.currentBiome);
                g.baseFogDensity = g.currentBiome.fogDensity || DEFAULT_FOG_DENSITY;
            }
            w.weatherTimer = msg.w.tm;
            w.nextWeatherTimer = msg.w.nx;
        }
    }

    onSnapshot(bytes) {
        const snap = decodeSnapshot(bytes);
        if (!snap || snap.seq <= this.lastSeq) return;
        this.lastSeq = snap.seq;

        const now = performance.now();
        this.lastSnapAt = now;
        this.timeline.heard(snap.time, now);
        this.snapAge = this.snapshotAge(snap, now);

        this._applyPlayers(snap);
        this._applyEnemies(snap);
        this._applyBullets(snap);
        this._applyItems(snap);
    }

    _applyPlayers(snap) {
        const g = this.game;
        const me = this._me();
        for (const sp of snap.players) {
            const p = this.session.playerBySeat(sp.seat);
            if (!p) continue;
            const wasDowned = p.isDowned;
            const prevHealth = p.health;

            p.health = sp.health;
            p.maxHealth = sp.maxHealth;
            p.xp = sp.xp;
            p.xpToLevel = sp.xpToLevel;
            p.level = sp.level;
            p.isDowned = (sp.flags & PF_DOWNED) !== 0;
            p.isBledOut = (sp.flags & PF_BLED_OUT) !== 0;
            p.canBeRevived = (sp.flags & PF_REVIVABLE) !== 0;
            p.shieldActive = (sp.flags & PF_SHIELD) !== 0;
            p.netLeft = (sp.flags & PF_LEFT) !== 0;
            p.downedTimer = sp.downedTimer;
            p.reviveProgress = sp.reviveProgress;
            p.deflectCharges = sp.deflectCharges;

            if (p === me) {
                p.netSlow = sp.slow;
                // Feedback for hits the host applied to us
                if (sp.health < prevHealth - 0.01 && !wasDowned) {
                    audio.sfx.playerHurt(null);
                    g.particleManager.create(p.x, p.y, '#ff0000', PARTICLE_COUNT_HIT);
                    g.cameraSystem.addShake(8);
                }
            } else {
                let pl = this.playouts.get(sp.seat);
                if (!pl) this.playouts.set(sp.seat, pl = new Playout());
                pl.feed(snap.time, sp.x, sp.y, sp.vx, sp.vy, sp.angle);
                p.netAngle = sp.angle;
                p.netLightOffset = { x: sp.lx, y: sp.ly };
                p.vx = p.isDowned ? 0 : sp.vx;
                p.vy = p.isDowned ? 0 : sp.vy;
                p.netFiring = (sp.flags & PF_FIRING) !== 0;
                // Icy tint on the body follows the host's slow stacks
                p.slowEffects = sp.slow > 0 ? [{ amount: sp.slow, timer: 1e9 }] : [];
            }

            if (!wasDowned && p.isDowned && !p.isBledOut) audio.sfx.downed();
            if (wasDowned && !p.isDowned) {
                audio.sfx.revive();
                g.particleManager.create(p.x, p.y, '#00ff00', 30);
                // Up while this guest held E on them, or let go only as the ring filled (the host's word
                // comes a ping later): Cassette's No One Left Behind trophy
                const held = this.lastRevive;
                if (held && held.seat === p.netSeat && performance.now() - held.at < REVIVE_CREDIT_MS && g.cassette) {
                    g.cassette.onRevive();
                }
            }
            if (p.visuals) {
                const progress = p.isDowned && p.canBeRevived ? p.reviveProgress / REVIVE_TIME : 0;
                p.visuals.setReviveProgress(progress, p.color);
            }
        }
    }

    _applyEnemies(snap) {
        const g = this.game;
        let hitSfx = 0;
        // Everything in the snapshot is where the host had it snapAge ago
        const lagTicks = ((this.snapAge ?? this.rtt / 2) / TARGET_DT) * g.timeScale * g.timeDilation;

        for (const se of snap.enemySpawns) {
            const e = new Enemy(se.x, se.y, ENEMY_TYPES[se.type] || 'basic');
            e.netId = se.id;
            e.speed = se.speed;
            e.width = e.height = se.size || e.width;
            e.maxHealth = ENEMY_HP_SCALE;
            e.health = se.hp * ENEMY_HP_SCALE;
            e.vx = e.vy = 0;
            e.netErrX = e.netErrY = 0;
            this._setFrozen(e, se.frozen);
            if (!se.frozen) this._lead(e, lagTicks);
            this.enemyMap.set(se.id, e);
            g.enemies.push(e);
            g.healthBarSystem.register(e);
        }

        // Corrections: where the host had the enemy, moved on by the time
        // the message took to arrive; the gap is blended out in update()
        for (const se of snap.enemyUpdates) {
            const e = this.enemyMap.get(se.id);
            if (!e) continue;
            const moving = !e.frozen && !e.knockbackTimer;
            const tx = se.x + (moving ? (e.vx || 0) * lagTicks : 0);
            const ty = se.y + (moving ? (e.vy || 0) * lagTicks : 0);
            const dx = tx - e.x, dy = ty - e.y;
            if (dx * dx + dy * dy > SNAP_RESYNC * SNAP_RESYNC) {
                e.x = tx;
                e.y = ty;
                e.netErrX = e.netErrY = 0;
            } else {
                e.netErrX = dx;
                e.netErrY = dy;
            }
            const hp = se.hp * ENEMY_HP_SCALE;
            if (hp < e.health - 0.5 && !(e.netHitAt > performance.now() - 400)) {
                g.particleManager.create(e.x, e.y, '#ffff00', PARTICLE_COUNT_HIT);
                if (hitSfx++ < 3) audio.sfx.hit(e.x, e.y);
            }
            e.health = hp;
            if (se.frozen && !e.frozen) {
                audio.sfx.freeze(e.x, e.y);
                g.particleManager.create(e.x, e.y, '#00ffff', 15);
            }
            this._setFrozen(e, se.frozen);
        }

        // Died on the host (bullet, splash or contact)
        for (const id of snap.enemyRemovals) {
            const e = this.enemyMap.get(id);
            if (!e) continue;
            this.enemyMap.delete(id);
            g.healthBarSystem.unregister(e);
            if (e.type === 'tank') g.cameraSystem.addShake(5);
            g.particleManager.create(e.x, e.y, '#ff0000', PARTICLE_COUNT_DEATH);
            audio.sfx.death(e.type, e.x, e.y);
            e.startDeath();
        }
    }

    /**
     * A new enemy, `ticks` after the host placed it: moved on toward the
     * nearest player as its own AI would have (and given that velocity),
     * so it starts where the host has it now rather than a trip behind.
     */
    _lead(e, ticks) {
        let target = null;
        let best = Infinity;
        for (const p of this.game.players) {
            if (p.health <= 0 || p.isDowned) continue;
            const d = Math.hypot(p.x - e.x, p.y - e.y);
            if (d < best) { best = d; target = p; }
        }
        if (!target || best <= 0) return;
        // A shooter in range stands to aim
        if ((e.type === 'shooter' || e.type === 'ice') && best <= SHOOTER_STOP_RANGE) return;
        const ux = (target.x - e.x) / best, uy = (target.y - e.y) / best;
        e.vx = ux * e.speed;
        e.vy = uy * e.speed;
        const step = Math.min(best, e.speed * ticks);
        e.x += ux * step;
        e.y += uy * step;
    }

    /** The host owns freeze timing: hold frozen until it says otherwise. */
    _setFrozen(e, frozen) {
        e.frozen = frozen;
        e.freezeTimer = 0;
        if (frozen) e.vx = e.vy = 0;
    }

    _applyBullets(snap) {
        const g = this.game;
        const bm = g.bulletManager;
        for (const sb of snap.bulletSpawns) {
            const isPlayer = sb.kind === BK_DEFLECT;
            const owner = isPlayer ? this.session.playerBySeat(sb.owner) : null;
            const enemyType = sb.kind === BK_ICE ? 'ice' : sb.kind === BK_ENEMY ? 'basic' : null;
            const b = new Bullet(sb.x, sb.y, sb.angle, sb.speed, 0, isPlayer, 0, sb.range,
                enemyType, false, {}, owner ? owner.color : null);
            b.yHeight = sb.yHeight;
            b.netId = sb.id;
            bm.bullets.push(b);
            g.scene.add(b.mesh);
            this.bulletMap.set(sb.id, b);
            if (!isPlayer) audio.sfx.enemyShot(sb.kind === BK_ICE ? 'ice' : 'shooter', sb.x, sb.y);
        }
        for (const id of snap.bulletRemovals) {
            const b = this.bulletMap.get(id);
            if (!b) continue;
            this.bulletMap.delete(id);
            this._dropBullet(b);
        }
    }

    _dropBullet(b) {
        const list = this.game.bulletManager.bullets;
        const i = list.indexOf(b);
        if (i >= 0) list.splice(i, 1);
        this.game.scene.remove(b.mesh);
    }

    _applyItems(snap) {
        const g = this.game;
        const im = g.itemManager;
        const mySeat = this.session.mySeat;
        for (const si of snap.itemSpawns) {
            const item = new Item(si.x, si.y, ITEM_TYPES[si.type] || 'xp');
            item.toss(si.tossAngle, si.tossSpeed, si.tossDuration);
            item.netId = si.id;
            im.items.push(item);
            g.scene.add(item.mesh);
            this.itemMap.set(si.id, item);
        }
        for (const r of snap.itemRemovals) {
            const item = this.itemMap.get(r.id);
            if (!item) continue;
            this.itemMap.delete(r.id);
            const i = im.items.indexOf(item);
            if (i >= 0) im.items.splice(i, 1);
            g.scene.remove(item.mesh);
            item.dispose();
            if (r.by === mySeat) {
                if (item.type === 'health') audio.sfx.pickupHealth();
                else audio.sfx.pickupXP();
            }
        }
    }

    // ---- per-frame (replaces Game.update on a client) ----

    update(dt) {
        const g = this.game;
        const me = this._me();
        const now = performance.now();
        const safeDt = Math.min(dt, 100);
        const dtFactor = safeDt / TARGET_DT;
        this.lastDtFactor = Math.max(dtFactor, 0.05);
        const effectiveScale = g.timeScale * g.timeDilation * dtFactor;
        g.gameTime += effectiveScale;

        if (g.weather) {
            const fog = g.weather.update(me, g.currentBiome, DEFAULT_FOG_DENSITY, effectiveScale);
            if (fog !== null) g.baseFogDensity = fog;
        }

        // Teammates: timers tick (fire rate, spread), bodies play out the
        // host's reports at their freshest time, carried along their own
        // velocity and eased (js/net/timeline.js), and their guns fire
        // here from the trigger
        const shownTime = this.timeline.advance(now) + (this.timeline.behind || 0);
        for (const p of g.players) {
            if (p === me || p.netLeft) continue;
            p.update(NULL_INPUT, p.x + Math.cos(p.angle) * 100, p.y + Math.sin(p.angle) * 100, 0, effectiveScale);
            if (p.isDowned || p.health <= 0) {
                p.vx = p.vy = 0;
                continue;
            }
            const pl = this.playouts.get(p.netSeat);
            if (!pl || !pl.place(p, shownTime, now)) {
                if (p.netAngle !== undefined) p.angle = p.netAngle;
            }
            if (p.netFiring && p.shoot(true)) this._fireCosmetic(p);
        }

        // Enemies: blend in the host's last correction, then the same
        // movement AI the host runs (EnemyManager skips their shooting)
        const blend = Math.min(1, BLEND_PER_TICK * effectiveScale);
        for (const e of g.enemies) {
            if (e.isDying || !e.netErrX && !e.netErrY) continue;
            const bx = e.netErrX * blend, by = e.netErrY * blend;
            e.x += bx;
            e.y += by;
            e.netErrX -= bx;
            e.netErrY -= by;
        }
        const speedMod = g.weather && g.weather.weatherState === 'active' ? 1 - WEATHER_SLOW_AMOUNT : 1;
        g.enemyManager.update(effectiveScale, me.getBounds(), speedMod);
        g.spatialHash.clear();
        for (const e of g.enemies) {
            if (!e.isDying) g.spatialHash.insert(e);
        }

        // Aim: mouse, or autoshoot at the nearest visible enemy
        const target = g.rendering.getMouseWorldPosition(g.input.mouseX, g.input.mouseY);
        // (on touch the mouse is the light, and the aim with no enemy is ahead of the player: TouchControls)
        const touchAim = g.input.touchAim && g.rendering.getMouseWorldPosition(g.input.touchAim.x, g.input.touchAim.y);
        let aimX = touchAim ? touchAim.x : target.x;
        let aimZ = touchAim ? touchAim.z : target.z;
        let autoFiring = false;
        if (g.autoshootEnabled && g.autoshootOverrideTimer <= 0) {
            const nearest = g.targetingSystem.findTarget(me);
            if (nearest) {
                aimX = nearest.x + nearest.width / 2;
                aimZ = nearest.y + nearest.height / 2;
                autoFiring = true;
            }
        }
        g.lighting.update(target, me, null);
        g.lighting.updateTeammates(g.players, me);

        const menuOpen = this.session.menuOpen();
        me.update(menuOpen ? NULL_INPUT : g.input, aimX, aimZ, g.rendering.camYaw || 0, effectiveScale);
        this.firing = !menuOpen && !me.isDowned && me.health > 0 && (g.input.mouseDown || autoFiring);
        if (this.firing && me.shoot(true)) this._fireCosmetic(me);
        this._judgeContact(me);

        this._updateRevive(menuOpen);
        this._updateBullets(effectiveScale);
        this._updateItems(effectiveScale);
        g.particleManager.update();
        g.ui.updateHUD();
    }

    /** Shots fired here: ours are judged here (hits go to the host), teammates' are pictures. */
    _fireCosmetic(p) {
        const list = this.game.bulletManager.bullets;
        const before = list.length;
        this.game.bulletManager.createPlayerBullets(p);
        for (let i = before; i < list.length; i++) list[i].predicted = true;
    }

    /**
     * Enemies that run into us on this screen expend themselves at once;
     * the host deals the damage when the event arrives.
     */
    _judgeContact(me) {
        if (me.isDowned || me.health <= 0) return;
        const g = this.game;
        for (const e of g.spatialHash.query(me.x, me.y, me.width, me.height)) {
            if (e.isDying || e.health <= 0 || !e.netId || !e.collidesWith(me)) continue;
            this.events.push([EV_CONTACT, e.netId]);
            const color = me.shieldActive ? '#00ffff' : '#ff0000';
            g.particleManager.create(e.x, e.y, color, me.shieldActive ? 10 : PARTICLE_COUNT_HIT);
            if (g.cameraSystem) g.cameraSystem.addShake(me.shieldActive ? 5 : 10);
            this._expend(e);
        }
    }

    /** An enemy leaves this screen ahead of the host's word (it ran into us). */
    _expend(e) {
        this.enemyMap.delete(e.netId);
        this.game.healthBarSystem.unregister(e);
        e.startDeath();
    }

    /** One of our shots struck `e` here: report it and show it now. */
    _judgeHit(b, e) {
        const g = this.game;
        const freeze = !!(b.forceFreeze || (b.freezeChance > 0 && Math.random() < b.freezeChance));
        this.events.push([freeze ? EV_HIT_FREEZE : EV_HIT, e.netId]);
        e.netHitAt = performance.now();
        if (freeze) {
            this._setFrozen(e, true);
            audio.sfx.freeze(e.x, e.y);
            g.particleManager.create(e.x, e.y, '#00ffff', 15);
        } else {
            g.particleManager.create(e.x, e.y, '#ffff00', PARTICLE_COUNT_HIT);
            audio.sfx.hit(e.x, e.y);
        }
        if (b.splashRadius > 0) {
            const ex = b.x + (Math.random() - 0.5) * 15;
            const ey = b.y + (Math.random() - 0.5) * 15;
            g.particleManager.create(ex, ey, '#ff5500', 8);
            audio.sfx.explosion(ex, ey);
            const cb = g.bulletManager.callbacks;
            if (cb && cb.createExplosion) cb.createExplosion(ex, ey, '#ff5500', b.splashRadius);
        }
    }

    /** An enemy shot struck us here: deflected (frontal, charge left) or taken. */
    _judgeEnemyShot(b, me) {
        const g = this.game;
        if (BulletManager.canDeflect(me, b)) {
            // The host turns it into our shot and sends it back as one
            this.events.push([EV_DEFLECT, b.netId]);
            me.deflectCharges--;
            g.particleManager.create(b.x, b.y, '#00ffff', 5);
            audio.sfx.deflect(b.x, b.y);
        } else {
            this.events.push([EV_SHOT, b.netId]);
            if (b.enemyType === 'ice') {
                g.particleManager.create(me.x, me.y, '#66ccff', 8);
                audio.sfx.playerHurt('ice');
            } else {
                g.particleManager.create(me.x, me.y, '#ff0000', PARTICLE_COUNT_HIT);
            }
            if (g.cameraSystem) g.cameraSystem.addShake(8);
        }
        this.bulletMap.delete(b.netId);
    }

    _updateRevive(menuOpen) {
        const g = this.game;
        const me = this._me();
        this.reviveTarget = -1;
        if (!me.isDowned && me.health > 0 && !menuOpen && g.input.keys['e']) {
            for (const p of g.players) {
                if (p === me || !p.isDowned || !p.canBeRevived) continue;
                if (Math.hypot(me.x - p.x, me.y - p.y) < REVIVE_RANGE) {
                    this.reviveTarget = p.netSeat;
                    this.lastRevive = { seat: p.netSeat, at: performance.now() };
                    break;
                }
            }
        }
        this.session.updateRevivePrompt();
    }

    _updateBullets(scale) {
        const g = this.game;
        const me = this._me();
        const standing = !me.isDowned && me.health > 0;
        const list = g.bulletManager.bullets;
        for (let i = list.length - 1; i >= 0; i--) {
            const b = list[i];
            b.update(scale);
            if (b.isOutOfBounds()) {
                list.splice(i, 1);
                g.scene.remove(b.mesh);
                if (b.netId) this.bulletMap.delete(b.netId);
                continue;
            }
            // Shots fired here stop on the enemies they touch; ours are
            // judged as hits. Enemy shots are judged against us only.
            if (b.predicted) {
                const near = g.spatialHash.query(b.x, b.y, b.width || 8, b.height || 8);
                const mine = b.ownerId === me.id;
                for (const e of near) {
                    if (e.isDying || b.hitEnemies.has(e) || !b.collidesWith(e)) continue;
                    b.hitEnemies.add(e);
                    if (mine) {
                        g.stats.shotsHit++;
                        if (e.netId) this._judgeHit(b, e);
                    }
                    if (b.onHit()) {
                        list.splice(i, 1);
                        g.scene.remove(b.mesh);
                        break;
                    }
                }
            } else if (!b.isPlayer && b.netId && standing && b.collidesWith(me)) {
                this._judgeEnemyShot(b, me);
                list.splice(i, 1);
                g.scene.remove(b.mesh);
            }
        }
    }

    _updateItems(scale) {
        const g = this.game;
        const standing = g.players.filter(p => !p.isDowned && p.health > 0);
        if (standing.length === 0) return;
        for (const item of g.itemManager.items) {
            let pool = standing;
            let attract = true;
            if (item.type === 'health') {
                const hurt = standing.filter(p => p.health < p.maxHealth);
                if (hurt.length > 0) pool = hurt;
                else attract = false;
            }
            let closest = null;
            let best = Infinity;
            for (const p of pool) {
                const b = p.getBounds();
                const d = (item.x - b.centerX) ** 2 + (item.y - b.centerY) ** 2;
                if (d < best) { best = d; closest = { p, b }; }
            }
            item.update(closest.b.centerX, closest.b.centerY, closest.p.magnetBonus, closest.p.speed,
                closest.p, null, null, scale, attract);
        }
    }
}
