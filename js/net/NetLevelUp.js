// ==================== ONLINE CO-OP: LEVEL-UP ROUNDS ====================
// Every player takes each orb's XP, so they level up together. When anyone
// levels, the host opens a round: the world pauses for everyone and every
// player with a pending level picks their card at the same time. Players
// who are done (or had nothing to pick) watch a panel of everyone's
// picks fill in; when the last pick lands the panel shows all choices
// for SUMMARY_MS, then the game eases back to full speed over RAMP_MS.
//
// Messages: host -> all {t:'lvl', id, pending:{seat:n}, status:{seat}}
//           peer -> host {t:'pick', id, skill}
//           host -> all {t:'picked', id, seat, skill|null}
//           host -> all {t:'lvlEnd', id}
import { SKILLS } from '../skills.js';
import { showLevelUpScreen } from '../ui-levelup.js';
import { escapeHtml } from './util.js';

const SUMMARY_MS = 2000;
const RAMP_MS = 1500;

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class NetLevelUp {
    constructor(session) {
        this.session = session;
        this.game = session.game;
        this.panel = document.getElementById('net-picks');
        this.round = null;
        this.choosing = false;
        this.myRemaining = 0;
        this.nextRoundId = 1;
        this.ramp = null;
        this.endAt = 0;
        this.hostWanted = false;
    }

    reset() {
        this.endAt = 0;
        this.round = null;
        this.choosing = false;
        this.myRemaining = 0;
        this.ramp = null;
        this.hostWanted = false;
        if (this.panel) this.panel.classList.add('hidden');
    }

    get active() {
        return !!this.round;
    }

    // ---- host ----

    /**
     * XP is handed out in a loop, so one pickup levels every player one call at
     * a time: wait for the next frame so the round sees all of them.
     */
    hostOnLevelUp() {
        this.hostWanted = true;
    }

    hostStartRound() {
        const g = this.game;
        const pending = {};
        const status = {};
        for (const p of g.players) {
            const seat = p.netSeat;
            const owed = p.level - (p.netPickedLevel || 1);
            if (owed <= 0) {
                status[seat] = 'none';
            } else if (p.netLeft || p.isBledOut) {
                p.netPickedLevel = p.level; // inert husks level silently
                status[seat] = 'none';
            } else if (p.isDowned) {
                p.netPickedLevel = p.level; // same rule as 2P: downed players forfeit the pick
                status[seat] = 'downed';
            } else {
                pending[seat] = owed;
                status[seat] = 'picking';
                p.health = p.maxHealth; // level-up invigoration heals to full
            }
        }
        if (Object.keys(pending).length === 0) return;
        const msg = { t: 'lvl', id: this.nextRoundId++, pending, status };
        this.session.send(msg);
        this.onRound(msg);
    }

    hostOnPick(seat, msg) {
        const r = this.round;
        if (!r || r.done || msg.id !== r.id || !(r.pending[seat] > 0)) return;
        const skill = SKILLS.find(s => s.id === msg.skill);
        const p = this.session.playerBySeat(seat);
        if (!skill || !p) return;
        if (seat !== this.session.mySeat) skill.apply(p); // our own pick was applied by the modal
        p.netPickedLevel = (p.netPickedLevel || 1) + 1;
        const out = { t: 'picked', id: r.id, seat, skill: skill.id };
        this.session.send(out);
        this.onPicked(out);
        this._hostMaybeEnd();
    }

    /** A player left mid-round: stop waiting for them. */
    hostPlayerGone(seat) {
        const r = this.round;
        if (!r || r.done || !(r.pending[seat] > 0)) return;
        const out = { t: 'picked', id: r.id, seat, skill: null, gone: true };
        this.session.send(out);
        this.onPicked(out);
        this._hostMaybeEnd();
    }

    _hostMaybeEnd() {
        const r = this.round;
        if (!r || r.done) return;
        if (Object.values(r.pending).some(n => n > 0)) return;
        const end = { t: 'lvlEnd', id: r.id };
        this.session.send(end);
        this.onEnd(end);
    }

    // ---- every peer ----

    onRound(msg) {
        const g = this.game;
        this.endAt = 0;
        this.ramp = null;
        g.timeDilation = 1;
        g.state = 'paused';
        if (g.weather) g.weather.hideWarning();
        if (g.resurrectionSystem) g.resurrectionSystem.hidePrompt();

        this.round = {
            id: msg.id,
            pending: { ...msg.pending },
            status: { ...msg.status },
            picks: {},
            done: false
        };
        const mySeat = this.session.mySeat;
        this.myRemaining = this.round.pending[mySeat] || 0;
        if (this.myRemaining > 0) {
            this._beginPick();
        } else {
            if (this.round.status[mySeat] === 'downed' && g.downedLevelUpDust) {
                g.downedLevelUpDust.play(g.player, () => {});
            }
            this._render();
        }
    }

    _beginPick() {
        const g = this.game;
        const me = g.player;
        this.choosing = true;
        this._render();
        const show = () => showLevelUpScreen(g, g.ui.dom, me, () => this._afterPick(), {
            onPick: (skill) => this._sendPick(skill)
        });
        if (g.levelUpEffect) g.levelUpEffect.play(me, show);
        else show();
    }

    _sendPick(skill) {
        if (!this.round) return;
        this.myRemaining--;
        const msg = { t: 'pick', id: this.round.id, skill: skill.id };
        if (this.session.isHost) this.hostOnPick(this.session.mySeat, msg);
        else this.session.sendToHost(msg);
    }

    /** The picked card is flying into the HUD (skill card cinematic onDone). */
    _afterPick() {
        const dom = this.game.ui.dom;
        if (this.round && this.myRemaining > 0) {
            dom.hide(dom.levelupModal);
            setTimeout(() => { if (this.round) this._beginPick(); }, 100);
            return;
        }
        dom.hide(dom.levelupModal);
        this.choosing = false;
        this._render();
    }

    onPicked(msg) {
        const r = this.round;
        if (!r || msg.id !== r.id) return;
        const seat = msg.seat;
        r.pending[seat] = Math.max(0, (r.pending[seat] || 0) - 1);
        if (msg.gone) {
            r.pending[seat] = 0;
            r.status[seat] = 'left';
        } else if (msg.skill) {
            (r.picks[seat] = r.picks[seat] || []).push(msg.skill);
            if (r.pending[seat] === 0) r.status[seat] = 'done';
            // Mirror other players' builds (the host already applied it)
            if (!this.session.isHost && seat !== this.session.mySeat) {
                const skill = SKILLS.find(s => s.id === msg.skill);
                const p = this.session.playerBySeat(seat);
                if (skill && p) skill.apply(p);
            }
        }
        this._render();
    }

    onEnd(msg) {
        const r = this.round;
        if (!r || msg.id !== r.id) return;
        r.done = true;
        this._render();
        // Counted in tick(), not a timer: background tabs throttle timers
        this.endAt = performance.now() + SUMMARY_MS;
    }

    _resume() {
        const g = this.game;
        this.endAt = 0;
        // Our own card may still be mid-flight; it never blocks the resume
        this.round = null;
        this.choosing = false;
        this._render();
        if (g.state !== 'paused') return;
        g.ui.dom.hide(g.ui.dom.levelupModal);
        g.state = 'playing';
        g.lastTime = performance.now();
        g.timeDilation = 0;
        this.ramp = { t0: performance.now() };
    }

    /** Per frame: the gradual unpause after a round. */
    tick() {
        if (this.hostWanted && !this.round && this.session.isHost) {
            this.hostWanted = false;
            this.hostStartRound();
        }
        if (this.endAt && performance.now() >= this.endAt) this._resume();
        if (!this.ramp) return;
        const t = (performance.now() - this.ramp.t0) / RAMP_MS;
        if (t >= 1) {
            this.game.timeDilation = 1;
            this.ramp = null;
        } else {
            this.game.timeDilation = Math.max(0.02, easeInOutCubic(t));
        }
    }

    // ---- picks panel ----

    _render() {
        const panel = this.panel;
        if (!panel) return;
        const r = this.round;
        if (!r || this.choosing) {
            panel.classList.add('hidden');
            return;
        }
        const mySeat = this.session.mySeat;
        const rows = this.session.runRoster.map(entry => {
            const seat = entry.seat;
            const picks = (r.picks[seat] || []).map(id => SKILLS.find(s => s.id === id)).filter(Boolean);
            const status = r.status[seat] || 'none';
            let cell = picks.map(s => `
                <span class="net-pick ${s.category || 'defensive'}">
                    <span class="net-pick-icon">${s.icon}</span>${escapeHtml(s.name)}
                </span>`).join('');
            if ((r.pending[seat] || 0) > 0) cell += '<span class="net-pick-status picking">Choosing…</span>';
            else if (status === 'downed') cell += '<span class="net-pick-status">Downed: no pick</span>';
            else if (status === 'left') cell += '<span class="net-pick-status">Left the game</span>';
            else if (picks.length === 0) cell += '<span class="net-pick-status">No level-up</span>';
            const you = seat === mySeat ? ' <span class="net-pick-you">(you)</span>' : '';
            return `
                <div class="net-picks-row" style="--seat-color:${entry.color}">
                    <span class="net-picks-name">${escapeHtml(entry.name)}${you}</span>
                    <span class="net-picks-cell">${cell}</span>
                </div>`;
        }).join('');
        panel.innerHTML = `
            <div class="net-picks-title">${r.done ? 'All picks in' : 'Waiting for picks'}</div>
            ${rows}
            ${r.done ? `<div class="net-picks-bar" style="--summary-ms:${SUMMARY_MS}ms"></div>` : ''}`;
        panel.classList.remove('hidden');
    }
}
