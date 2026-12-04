// Online level-up rounds (js/net/NetLevelUp.js): who picks, who forfeits,
// the live picks panel, the 2 s summary and the gradual unpause. Each
// "peer" is a NetLevelUp over a fake session; their messages are passed
// by hand, as the room would. The pick screen itself (DOM) never opens:
// the fake level-up effect holds it, and picks are made directly.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// NetLevelUp looks up its panel once; give each one an element to fill
const panels = [];
globalThis.document = {
    getElementById: () => {
        const panel = {
            innerHTML: '', hidden: true,
            classList: {
                add(c) { if (c === 'hidden') panel.hidden = true; },
                remove(c) { if (c === 'hidden') panel.hidden = false; }
            }
        };
        panels.push(panel);
        return panel;
    }
};

let clock = 0;
globalThis.performance = { now: () => clock };

const { NetLevelUp } = await import('../../js/net/NetLevelUp.js');
const { SKILLS } = await import('../../js/skills.js');
const { isSkillOffered } = await import('../../js/ui-levelup.js');

const skill = (id) => SKILLS.find(s => s.id === id);
const COLORS = ['#00ffff', '#ffaa44', '#ff55dd', '#88ff55'];

function fakePlayer(seat, fields = {}) {
    return {
        id: seat, netSeat: seat, level: 1, netPickedLevel: 1,
        health: 50, maxHealth: 100, isDowned: false, isBledOut: false, netLeft: false,
        skills: {}, armor: 0, healthRegen: 0, ...fields
    };
}

/**
 * A room of `n` peers. Peer 0 hosts. Every peer has its own copy of
 * every player (as each browser does); sends are queued in `wire` and
 * delivered by flush().
 */
function room(n, playerFields = {}) {
    const wire = [];
    const peers = [];
    for (let seat = 0; seat < n; seat++) {
        const players = Array.from({ length: n }, (_, s) => fakePlayer(s, playerFields[s]));
        const shown = [];
        const game = {
            players, player: players[seat], state: 'playing', timeDilation: 1,
            weather: null, resurrectionSystem: null, downedLevelUpDust: { play: () => { game.dust = true; } },
            ui: { dom: { hide: () => { game.modalHidden = true; }, levelupModal: {} } },
            // Holds the pick screen: the test picks through peer.pick()
            levelUpEffect: { play: () => shown.push(clock) }
        };
        const session = {
            game, isHost: seat === 0, mySeat: seat,
            runRoster: Array.from({ length: n }, (_, s) => ({ seat: s, name: `P${s}`, color: COLORS[s] })),
            playerBySeat: (s) => players[s],
            send: (msg) => wire.push({ from: seat, to: 'all', msg }),
            sendToHost: (msg) => wire.push({ from: seat, to: 0, msg })
        };
        const lvl = new NetLevelUp(session);
        peers.push({ seat, game, session, lvl, shown, panel: panels[panels.length - 1] });
    }
    const deliver = (peer, from, msg) => {
        const l = peer.lvl;
        switch (msg.t) {
            case 'lvl': if (!peer.session.isHost) l.onRound(msg); break;
            case 'pick': if (peer.session.isHost) l.hostOnPick(from, msg); break;
            case 'picked': if (!peer.session.isHost) l.onPicked(msg); break;
            case 'lvlEnd': if (!peer.session.isHost) l.onEnd(msg); break;
        }
    };
    const flush = () => {
        while (wire.length) {
            const { from, to, msg } = wire.shift();
            for (const peer of peers) {
                if (peer.seat === from) continue;
                if (to !== 'all' && peer.seat !== to) continue;
                deliver(peer, from, msg);
            }
        }
    };
    /** Everyone's frame: the host starts a pending round; the ramp advances. */
    const frame = (ms = 16) => {
        clock += ms;
        peers.forEach(p => p.lvl.tick());
        flush();
    };
    /** Seat `seat` picks skill `id` on its own screen. */
    const pick = (seat, id) => {
        const p = peers[seat];
        const s = skill(id);
        s.apply(p.game.player); // the pick screen applies it to the local player
        p.lvl._sendPick(s);
        p.lvl._afterPick();
        flush();
    };
    /** All players level up once (XP is shared), as the host's item pickup would. */
    const levelAll = () => {
        for (const peer of peers) peer.game.players.forEach(pl => { pl.level++; });
        peers[0].game.players.forEach(pl => peers[0].lvl.hostOnLevelUp(pl));
    };
    return { peers, flush, frame, pick, levelAll, wire };
}

const text = (peer) => peer.panel.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

beforeEach(() => { clock = 1000; });

test('the host waits a frame so one round covers everyone the same pickup levelled', () => {
    const r = room(3);
    r.levelAll();
    assert.equal(r.peers[0].lvl.active, false, 'no round mid-pickup');
    r.frame();
    for (const p of r.peers) {
        assert.equal(p.lvl.active, true);
        assert.equal(p.game.state, 'paused', 'the world pauses for everyone');
        assert.deepEqual(p.lvl.round.pending, { 0: 1, 1: 1, 2: 1 });
        assert.equal(p.shown.length, 1, 'every player gets their pick screen at once');
    }
    assert.equal(r.peers[0].game.players[1].health, 100, 'a level-up heals to full (on the host, which owns health)');
});

test('canary: starting the round on the first level-up leaves the others out', () => {
    const r = room(2);
    for (const peer of r.peers) peer.game.players.forEach(pl => { pl.level++; });
    // the bug this guards against: a round opened before player 2 levelled
    r.peers[0].game.players[1].level--;
    r.peers[0].lvl.hostStartRound();
    r.flush();
    assert.deepEqual(r.peers[1].lvl.round.pending, { 0: 1 }, 'the check above would see a player left out');
});

test('picks show live to those who are done, then all picks for 2 s, then a gradual unpause', () => {
    const r = room(3);
    r.levelAll();
    r.frame();

    r.pick(1, 'armor');
    const p1 = r.peers[1];
    assert.equal(p1.panel.hidden, false, 'a player who has picked sees the panel');
    assert.match(text(p1), /Waiting for picks/i);
    assert.match(text(p1), /P0 Choosing… P1 \(you\) .*Armor P2 Choosing…/);
    // The others see the pick on their copies of player 1
    assert.equal(r.peers[0].game.players[1].skills.armor, 1, 'host applies it to its copy');
    assert.equal(r.peers[2].game.players[1].skills.armor, 1, 'other peers mirror it');
    assert.equal(r.peers[2].panel.hidden, true, 'still choosing: no panel over the cards');

    r.pick(0, 'regen');
    r.pick(2, 'armor');
    for (const p of r.peers) {
        assert.match(text(p), /All picks in/i);
        assert.match(text(p), /P0( \(you\))? Passive Heal P1( \(you\))? Armor P2( \(you\))? Armor/);
        assert.equal(p.game.state, 'paused', 'held for the summary');
    }

    r.frame(1900);
    assert.equal(r.peers[1].game.state, 'paused', 'still inside the 2 s summary');
    r.frame(150);
    for (const p of r.peers) {
        assert.equal(p.game.state, 'playing');
        assert.equal(p.panel.hidden, true);
        assert.ok(p.game.timeDilation < 0.1, 'resumes from a near stop');
    }
    r.frame(750);
    const mid = r.peers[1].game.timeDilation;
    assert.ok(mid > 0.3 && mid < 0.7, `halfway through the ramp: ${mid}`);
    r.frame(800);
    for (const p of r.peers) assert.equal(p.game.timeDilation, 1, 'full speed after the ramp');

    // Each player's own copy and everyone else's agree on every build
    for (const p of r.peers) {
        assert.deepEqual(p.game.players.map(pl => pl.skills), [{ regen: 1 }, { armor: 1 }, { armor: 1 }]);
    }
    // The host counts picks per player (the next round's owed levels)
    assert.deepEqual(r.peers[0].game.players.map(pl => pl.netPickedLevel), [2, 2, 2]);
});

test('a downed player forfeits the pick; a bled-out or departed one levels silently', () => {
    const r = room(4, { 1: { isDowned: true }, 2: { isDowned: true, isBledOut: true }, 3: { netLeft: true } });
    r.levelAll();
    r.frame();
    const host = r.peers[0];
    assert.deepEqual(host.lvl.round.pending, { 0: 1 });
    assert.equal(host.lvl.round.status[1], 'downed');
    assert.equal(host.lvl.round.status[2], 'none');
    assert.equal(host.lvl.round.status[3], 'none');
    assert.equal(r.peers[1].game.dust, true, 'the downed player sees the level-up dust instead');
    assert.match(text(r.peers[1]), /Downed: no pick/);
    assert.equal(r.peers[1].shown.length, 0, 'and no pick screen');
    host.game.players.forEach(pl => assert.equal(pl.netPickedLevel, pl.netSeat === 0 ? 1 : 2));

    r.pick(0, 'armor');
    assert.match(text(r.peers[1]), /All picks in/i);
});

test('two levels at once: each player picks twice before the round ends', () => {
    const r = room(2);
    for (const peer of r.peers) peer.game.players.forEach(pl => { pl.level += 2; });
    r.peers[0].lvl.hostOnLevelUp();
    r.frame();
    assert.deepEqual(r.peers[1].lvl.round.pending, { 0: 2, 1: 2 });
    r.pick(0, 'armor');
    r.pick(1, 'armor');
    assert.deepEqual(r.peers[0].lvl.round.pending, { 0: 1, 1: 1 }, 'one pick each still owed');
    assert.equal(r.peers[1].lvl.myRemaining, 1);
    assert.equal(r.peers[1].panel.hidden, true, 'still choosing the second card');
    r.pick(0, 'regen');
    r.pick(1, 'regen');
    assert.match(text(r.peers[0]), /All picks in/i);
    assert.equal(r.peers[0].game.players[1].netPickedLevel, 3);
});

test('a player who leaves mid-round is not waited for', () => {
    const r = room(3);
    r.levelAll();
    r.frame();
    r.pick(0, 'armor');
    r.pick(1, 'armor');
    assert.match(text(r.peers[1]), /Waiting/i);
    r.peers[0].lvl.hostPlayerGone(2);
    r.flush();
    assert.match(text(r.peers[1]), /All picks in/i);
    assert.match(text(r.peers[1]), /Left the game/);
});

test('the host ignores a pick it did not ask for (stale round, unknown skill, nothing owed)', () => {
    const r = room(2);
    r.levelAll();
    r.frame();
    const host = r.peers[0].lvl;
    const before = r.peers[0].game.players[1].skills.armor;
    host.hostOnPick(1, { t: 'pick', id: 999, skill: 'armor' });
    host.hostOnPick(1, { t: 'pick', id: host.round.id, skill: 'no-such-skill' });
    assert.equal(r.peers[0].game.players[1].skills.armor, before);
    host.hostOnPick(1, { t: 'pick', id: host.round.id, skill: 'armor' });
    host.hostOnPick(1, { t: 'pick', id: host.round.id, skill: 'armor' }); // owed only one
    assert.equal(r.peers[0].game.players[1].skills.armor, 1);
});

test('reset() drops a round in progress (leaving the run)', () => {
    const r = room(2);
    r.levelAll();
    r.frame();
    r.peers[1].lvl.reset();
    assert.equal(r.peers[1].lvl.active, false);
    assert.equal(r.peers[1].panel.hidden, true);
});

test('online, every player is offered the same skills; local 2P keeps its P1/P2 split', () => {
    const p1 = { id: 0 }, p2 = { id: 1 }, p4 = { id: 3 };
    const ids = (player, online) => SKILLS.filter(s => isSkillOffered(s, player, online)).map(s => s.id);
    const online = ids(p1, true);
    assert.deepEqual(ids(p2, true), online);
    assert.deepEqual(ids(p4, true), online);
    assert.ok(online.includes('light'), 'everyone online has a cursor light to grow');
    assert.ok(!online.includes('p2_light'), 'the local-P2-only light is not offered online');
    // Local 2P is unchanged
    assert.ok(ids(p1, false).includes('light') && !ids(p1, false).includes('p2_light'));
    assert.ok(!ids(p2, false).includes('light') && ids(p2, false).includes('p2_light'));
});
