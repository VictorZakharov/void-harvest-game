// Cassette's leaderboards, achievements, analytics events, frame-rate sections and bug-report state
// (https://cassette.gg/agents/runtime-sdk.md §4). The boards and trophies are declared in
// progress.json, which webpack.config.js also copies into cassette.json.
//
// Only the Cassette build has a client: boards, events, sections and sign-in are Cassette's alone.
// Trophies are earned in every build: through Cassette there, elsewhere kept in this browser
// (localTrophies.js). Custom games and training are left out of boards and trophies (their skills
// and spawns are chosen by hand). A score or trophy Cassette didn't take (signed out, offline, over
// a limit) is kept in storage and sent again when the player signs in and after the next run.

/* global __CASSETTE__ */
import PROGRESS from './progress.json';
import { runResults, sectionName, reportedSection, waveEvents, BIOME_WINS, TANKY_SKILLS, MEDIC_REVIVES, GRANDMASTER_SKILLS, DEEP_FREEZE_TIME } from './results.js';
import { META_UPGRADES } from '../skills.js';
import { isAutomated } from '../automation.js';
import { siteAccount } from './siteAccount.js';

const PENDING_KEY = 'vh_cassette_pending';
const BOARD_TITLES = Object.fromEntries(PROGRESS.leaderboards.map(b => [b.id, b.title]));
const TROPHY_TITLES = Object.fromEntries(PROGRESS.achievements.map(a => [a.id, a.title]));

export class CassetteProgress {
    constructor(game) {
        this.game = game;
        this.client = (__CASSETTE__ && window.__cassetteClient) || null;
        this.sdk = (__CASSETTE__ && window.Cassette) || null;
        this.section = null;
        // A script's browser (the owner's own checks) is named once, `auto`, for its whole session
        this.automated = isAutomated();
        this.run = null;
        this.lastResult = null;
        this.onResult = null; // the game-over panel's refresh
        // Where trophies go: Cassette's, or this browser's own (and its account's, when signed in on the site)
        if (!this.client) {
            this.account = siteAccount();
            this.trophyStore = this.account.store;
            this.onUpgrades();
            return;
        }
        this.trophyStore = this.client.achievements;

        if (typeof this.sdk.onBugReport === 'function') this.sdk.onBugReport(() => this.bugState());
        if (typeof this.client.on === 'function') {
            this.client.on('player', (p) => { if (p) this.flush(); });
        }
        // A tab closed mid-run says how far the run got (pagehide also fires on a phone's app switch away)
        window.addEventListener('pagehide', () => this.onRunQuit('closed'));
        // The game loop starts with the first run: until then, the menu
        this.setSection('menu');
        this.onUpgrades(); // upgrades bought before these trophies existed
        this.flush();
    }

    setSection(name) {
        name = reportedSection(name, this.automated);
        if (name === this.section) return;
        this.section = name;
        if (this.sdk && typeof this.sdk.section === 'function') this.sdk.section(name);
    }

    /** Cassette is here: boards, events and sign-in. Trophies work either way. */
    get enabled() { return !!this.client; }

    /** An analytics event; a script's browser (the owner's checks) marks each with `auto`, to be set apart. */
    track(name, props) {
        if (!this.sdk || typeof this.sdk.track !== 'function') return;
        this.sdk.track(name, this.automated ? { ...props, auto: true } : props);
    }

    /** What every run event says of the run so far. */
    runProps() {
        const g = this.game;
        return {
            wave: g.wave, kills: g.kills, level: g.player ? g.player.level : 0,
            seconds: Math.floor(g.gameTime / 60), biome: g.currentBiome ? g.currentBiome.id : 'unknown',
            mode: g.net ? 'online' : (g.isMultiplayer ? 'local-coop' : 'solo'),
            custom: !!g.isCustomGame,
        };
    }

    /** Every update: names the frame-rate section and earns the in-run trophies. */
    tick() {
        const g = this.game;
        const coop = !!(g.net || g.isMultiplayer);
        this.setSection(sectionName(g.state, g.wave, coop, {
            quality: g.rendering ? g.rendering.quality : 'high',
            loading: !!(g.warmingShaders || g.qualityHold),
            levelUp: !!(g.ui && g.ui.isLevelUpActive),
            held: !!g.turnHold && !g.net // a phone upright: the run waits
        }));
        const run = this.run;
        // Each wave reached, once: Cassette's funnels then show how far runs get
        if (run && g.wave > run.wave) {
            const props = { biome: g.currentBiome ? g.currentBiome.id : 'unknown', mode: run.mode, custom: !run.ranked };
            for (const name of waveEvents(run.wave, g.wave)) this.track(name, props);
            run.wave = g.wave;
        }
        if (!run || !run.ranked || g.state !== 'playing') return;
        if (g.wave >= 5 && !run.untouchableDone) {
            run.untouchableDone = true;
            if (!this.localPlayers().some(p => p.wasHurt)) this.unlock('untouchable');
        }
        if (g.wave >= 10 && !run.ghostDone) {
            run.ghostDone = true;
            if (!this.localPlayers().some(p => p.wasHurt)) this.unlock('ghost');
        }
        this.once(g.wave >= 3, 'wave-3');
        this.once(g.wave >= 10, 'wave-10');
        this.once(g.wave >= 25, 'wave-25');
        const me = this.localPlayers().filter(p => !p.isDowned && p.health > 0);
        this.once(me.some(p => p.level >= 10), 'level-10');
        // Deep Freeze: held still by ice (its slows adding up to 100%) for 2 seconds, then alive at the next
        // wave (or a win, in onRunEnd)
        const frozen = me.some(p => (p.slowEffects || []).reduce((s, e) => s + e.amount, 0) + (p.netSlow || 0) >= 1);
        if (!frozen) run.frozenSince = undefined;
        else if (run.frozenSince === undefined) run.frozenSince = g.gameTime;
        else if (g.gameTime - run.frozenSince >= DEEP_FREEZE_TIME && run.deepFreezeWave === undefined) run.deepFreezeWave = g.wave;
        this.once(run.deepFreezeWave !== undefined && g.wave > run.deepFreezeWave && me.length > 0, 'deep-freeze');
        // Close Call: under 10% health, then alive at the next wave
        if (run.closeCallWave === undefined && me.some(p => p.health < p.maxHealth * 0.1)) run.closeCallWave = g.wave;
        this.once(run.closeCallWave !== undefined && g.wave > run.closeCallWave && me.length > 0, 'close-call');
        // Weathered: a storm came and went with a player of this browser still up
        const storm = !!(g.weather && g.weather.weatherState === 'active');
        if (storm) run.inStorm = true;
        else if (run.inStorm) { run.inStorm = false; this.once(me.length > 0, 'weathered'); }
    }

    /** Unlocks a trophy once a run, when its condition holds. */
    once(cond, id) {
        if (!cond || this.run.got.has(id)) return;
        this.run.got.add(id);
        this.unlock(id);
    }

    /** At load and after each purchase: the souls upgrades' trophies. */
    onUpgrades() {
        const ups = (this.game.metaProgress && this.game.metaProgress.upgrades) || {};
        if (META_UPGRADES.some(u => (ups[u.id] || 0) > 0)) this.unlockOnce('first-upgrade');
        if (META_UPGRADES.every(u => (ups[u.id] || 0) >= u.maxLevel)) this.unlockOnce('max-upgrades');
    }

    /** Unlocks once a visit (no repeat calls on each purchase). */
    unlockOnce(id) {
        this.sent = this.sent || new Set();
        if (this.sent.has(id)) return;
        this.sent.add(id);
        this.unlock(id);
    }

    /** The players this browser plays: both in local 2P, one online. */
    localPlayers() {
        const g = this.game;
        if (g.net) return g.player ? [g.player] : [];
        return g.players && g.players.length ? g.players : (g.player ? [g.player] : []);
    }

    onRunStart() {
        const g = this.game;
        const coop = !!(g.net || g.isMultiplayer);
        const custom = !!g.isCustomGame, training = !!g.trainingMode;
        // A run still on was left some way not named above: it still says how far it got
        if (this.run) this.onRunQuit('other');
        const mode = g.net ? 'online' : (g.isMultiplayer ? 'local-coop' : 'solo');
        const ups = (g.metaProgress && g.metaProgress.upgrades) || {};
        this.run = {
            ranked: !custom && !training, coop, mode, wave: g.wave || 1, earned: new Set(), got: new Set(),
            revives: 0, mastered: new Set(), tanky: false,
            upgraded: META_UPGRADES.some(u => (ups[u.id] || 0) > 0),
        };
        this.lastResult = null;
        // Into the Void: everyone who plays holds it, so its count is the base of every trophy's share
        if (this.run.ranked) this.once(true, 'first-run');
        this.track('run_start', {
            biome: g.currentBiome ? g.currentBiome.id : 'unknown',
            mode, custom, training,
        });
    }

    onSkillPicked(skill, level) {
        this.track('skill_pick', { skill: skill.id, level });
        // A one-level skill (Extra Choice) is no feat: mastery is a full ladder climbed
        const run = this.run;
        if (!run || !run.ranked) return;
        if (TANKY_SKILLS.includes(skill.id)) run.tanky = true;
        if (skill.maxLevel > 1 && level >= skill.maxLevel) {
            this.unlock('mastery');
            run.mastered.add(skill.id);
            this.once(run.mastered.size >= GRANDMASTER_SKILLS, 'grandmaster');
        }
    }

    /**
     * A run left before its end: the pause menu's Main Menu ('menu') or Restart ('restart'), or the tab
     * closed ('closed'). Says how far it got; nothing when no run is on (a death or win already ended it).
     */
    onRunQuit(reason) {
        if (!this.run) return;
        this.track('run_quit', { ...this.runProps(), reason });
        this.run = null;
    }

    /** A downed partner was brought back by a player of this browser. */
    onRevive() {
        const run = this.run;
        if (!run || !run.ranked) return;
        this.unlock('lifeline');
        run.revives++;
        this.once(run.revives >= MEDIC_REVIVES, 'field-medic');
    }

    /** GameSessionManager.gameOver()/win(): posts the scores and trophies, then refreshes the panel. */
    async onRunEnd(victory) {
        const g = this.game;
        if (g.ui && typeof g.ui.hideTrophyToast === 'function') g.ui.hideTrophyToast();
        const run = this.run || { coop: !!(g.net || g.isMultiplayer), earned: new Set() };
        // Deep Freeze held to the end: a win counts as living past it
        if (victory && run.ranked && run.deepFreezeWave !== undefined && run.got && !run.got.has('deep-freeze')) {
            run.got.add('deep-freeze');
            await this.unlock('deep-freeze');
        }
        const res = runResults({
            victory, wave: g.wave, kills: g.kills, gameTime: g.gameTime,
            biomeId: g.currentBiome && g.currentBiome.id, biomeName: g.currentBiome && g.currentBiome.name,
            coop: run.coop, custom: !!g.isCustomGame, training: !!g.trainingMode,
            players: g.players ? g.players.length : 1, online: !!g.net,
            tanky: !!run.tanky, upgraded: run.upgraded !== false,
        });
        this.track('run_end', {
            ...this.runProps(), victory,
            cause: (!victory && g.player && g.player.killedBy) || 'none',
        });
        this.run = null;
        if (!res.ranked) { this.lastResult = null; return; }

        // Without Cassette there is no board: the panel lists only the run's new trophies
        const board = this.client ? (res.coop ? 'kills-coop' : 'kills-solo') : null;
        const result = {
            board, boardTitle: board ? BOARD_TITLES[board] : '', score: board ? res.scores[board] : 0,
            best: null, rank: null, top: [], signedIn: !!(this.client && this.client.player), loading: !!board,
            newTrophies: [...run.earned].map(id => TROPHY_TITLES[id]).filter(Boolean),
        };
        this.lastResult = result;
        this.refresh();

        for (const id of res.trophies) await this.unlock(id);
        // Void Conqueror: this win's biome joins the other two already held
        if (victory && BIOME_WINS[res.biomeId]) await this.checkAllBiomes();
        if (!board) { this.refresh(); return; }
        for (const [id, score] of Object.entries(res.scores)) {
            const got = await this.submit(id, score, res.meta);
            if (id === board && got) { result.best = got.best; result.rank = got.rank; }
        }
        try { result.top = await this.client.leaderboards.top(board, 3) || []; } catch { result.top = []; }
        result.signedIn = !!this.client.player;
        result.loading = false;
        this.refresh();
        this.flush();
    }

    /** The Trophies screen: what Cassette says the player holds, the ones kept to send, and whether signed in. */
    async trophies() {
        let list = [];
        try { list = await this.trophyStore.list() || []; } catch { list = []; }
        // Without Cassette: nothing waits to be sent; the site's own account, when its server has one
        if (!this.client) {
            const a = this.account.state;
            return { list, kept: [], signedIn: !a.available || a.signedIn, account: { ...a } };
        }
        return { list, kept: this.pending().trophies, signedIn: !!this.client.player };
    }

    async checkAllBiomes() {
        let list = [];
        try { list = await this.trophyStore.list() || []; } catch { list = []; }
        const held = new Set(list.filter(a => a.unlockedAt).map(a => a.id));
        const kept = this.pending().trophies;
        if (Object.values(BIOME_WINS).every(id => held.has(id) || kept.includes(id))) await this.unlock('all-biomes');
    }

    refresh() {
        if (this.onResult) this.onResult(this.lastResult);
    }

    /** The Sign in button on the game-over panel: the sheet, then what was kept is sent. */
    async signIn() {
        if (!this.client && this.account) return this.account.signIn();
        if (!this.client || typeof this.client.signIn !== 'function') return;
        const p = await this.client.signIn();
        if (!p) return;
        await this.flush();
        const r = this.lastResult;
        if (r) {
            try {
                const near = await this.client.leaderboards.around(r.board, 1) || [];
                const mine = near.find(e => e.player && e.player.id === p.id);
                if (mine) { r.best = mine.score; r.rank = mine.rank; }
                r.top = await this.client.leaderboards.top(r.board, 3) || r.top;
            } catch { /* the panel keeps what it had */ }
            r.signedIn = true;
            this.refresh();
        }
    }

    /** The site's account only (Cassette's sign-out is Cassette's own). */
    async signOut() {
        if (this.account) await this.account.signOut();
    }

    async unlock(id) {
        let got = null;
        try { got = await this.trophyStore.unlock(id); } catch { got = null; }
        if (!got) { this.keep({ trophy: id }); return null; }
        if (got.new) {
            // In a run a toast says so; at its end the game-over panel lists it
            if (this.run) { this.run.earned.add(id); this.toast(TROPHY_TITLES[id]); }
            else if (this.lastResult) this.lastResult.newTrophies.push(TROPHY_TITLES[id]);
        }
        return got;
    }

    async submit(id, score, meta) {
        if (!this.client) return null;
        let got = null;
        try { got = await this.client.leaderboards.submit(id, score, meta); } catch { got = null; }
        if (!got) this.keep({ board: id, score, meta });
        return got;
    }

    /** Keeps what Cassette didn't take: a board's best score and each trophy, once. */
    keep(item) {
        const p = this.pending();
        if (item.trophy) {
            if (!p.trophies.includes(item.trophy)) p.trophies.push(item.trophy);
        } else {
            const was = p.scores[item.board];
            if (!was || item.score > was.score) p.scores[item.board] = { score: item.score, meta: item.meta };
        }
        try { localStorage.setItem(PENDING_KEY, JSON.stringify(p)); } catch { /* storage full or blocked */ }
    }

    pending() {
        try {
            const p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
            if (p && Array.isArray(p.trophies) && p.scores && typeof p.scores === 'object') return p;
        } catch { /* a damaged entry is dropped */ }
        return { trophies: [], scores: {} };
    }

    /** Sends what was kept, when someone is signed in; a second call joins the one under way. */
    flush() {
        if (!this.client || !this.client.player) return Promise.resolve();
        if (!this.flushing) this.flushing = this.sendKept().finally(() => { this.flushing = null; });
        return this.flushing;
    }

    async sendKept() {
        const p = this.pending();
        if (!p.trophies.length && !Object.keys(p.scores).length) return;
        localStorage.removeItem(PENDING_KEY);
        // Unlocks are capped at 60 a minute: ours are few, so they go at once
        for (const id of p.trophies) {
            if (!TROPHY_TITLES[id]) continue;
            const got = await this.client.achievements.unlock(id).catch(() => null);
            if (!got) this.keep({ trophy: id });
            else if (got.new) this.toast(TROPHY_TITLES[id]);
        }
        for (const [board, { score, meta }] of Object.entries(p.scores)) {
            if (!BOARD_TITLES[board]) continue;
            const got = await this.client.leaderboards.submit(board, score, meta).catch(() => null);
            if (!got) this.keep({ board, score, meta });
        }
    }

    toast(title) {
        if (!title || !this.game.ui || typeof this.game.ui.showTrophyToast !== 'function') return;
        this.game.ui.showTrophyToast(title);
    }

    /** What a bug report from Cassette's play bar carries of the game. */
    bugState() {
        const g = this.game;
        const p = g.player;
        return {
            state: g.state,
            mode: g.net ? 'online' : (g.isMultiplayer ? 'local-coop' : 'solo'),
            biome: g.currentBiome ? g.currentBiome.id : null,
            weather: g.weatherSystem ? g.weatherSystem.activeType : null,
            wave: g.wave,
            seconds: Math.floor((g.gameTime || 0) / 60),
            kills: g.kills,
            enemies: g.enemies ? g.enemies.filter(e => !e.isDying).length : 0,
            level: p ? p.level : null,
            health: p ? Math.round(p.health) + '/' + Math.round(p.maxHealth) : null,
            skills: p && p.skills ? { ...p.skills } : {},
            custom: !!g.isCustomGame,
            training: !!g.trainingMode,
            speed: g.timeScale,
            touch: !!(g.touchControls && g.touchControls.active),
            fps: g.fps || null,
        };
    }
}
