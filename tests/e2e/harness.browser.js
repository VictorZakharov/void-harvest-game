// Runs in the test page (a blank page on the dev server's origin). Puts
// each player's game in an iframe, links them through LocalRooms (one
// BroadcastChannel, optionally a slow link: ?ping=&jitter=), and then
// steps every game together on one fake clock, so a test is the same
// every time and never waits on real frames.
/* eslint-env browser */
(() => {
    const H = {};
    window.H = H;

    H.wait = (cond, what, ms = 30000) => new Promise((resolve, reject) => {
        const t0 = Date.now();
        const timer = setInterval(() => {
            let v;
            try { v = cond(); } catch (e) { v = undefined; }
            if (v) { clearInterval(timer); resolve(v); }
            else if (Date.now() - t0 > ms) { clearInterval(timer); reject(new Error(`timed out waiting for ${what}`)); }
        }, 50);
    });

    const mc = new MessageChannel();
    /** Yields one task, so BroadcastChannel messages get delivered between frames. */
    H.yieldTask = () => new Promise(r => { mc.port1.onmessage = () => r(); mc.port2.postMessage(0); });

    /** Opens `names.length` games side by side; `query` is added to every URL. */
    H.open = async (names, query = '') => {
        H.stopClock();
        // The games' frames share this tab's sessionStorage: no nickname from an earlier test
        sessionStorage.removeItem('vh_nickname');
        document.body.innerHTML = '';
        document.body.style.cssText = 'margin:0;display:grid;grid-template-columns:1fr 1fr;';
        H.frames = names.map((name) => {
            const f = document.createElement('iframe');
            // Sandboxed like Cassette's frame (allow-scripts allow-pointer-lock allow-modals): no
            // allow-forms, so a form's submit is blocked here as it is there. allow-same-origin is
            // ours alone, for the tests to reach each game.
            f.sandbox = 'allow-scripts allow-same-origin allow-pointer-lock allow-modals';
            f.src = `/?name=${encodeURIComponent(name)}${query ? '&' + query : ''}`;
            f.style.cssText = 'width:640px;height:400px;border:0;';
            document.body.appendChild(f);
            return f;
        });
        await H.wait(() => H.frames.every(f => f.contentWindow.game && f.contentWindow.game.ui && f.contentWindow.game.ui.online),
            'games to boot', 90000);
        H.W = H.frames.map(f => f.contentWindow);
        H.errors = [];
        H.W.forEach((w, i) => {
            w.addEventListener('error', (e) => H.errors.push(`[${names[i]}] ${e.message}`));
            w.addEventListener('unhandledrejection', (e) => H.errors.push(`[${names[i]}] ${e.reason}`));
            const origError = w.console.error.bind(w.console);
            w.console.error = (...args) => { H.errors.push(`[${names[i]}] console.error ${args.join(' ')}`); origError(...args); };
            w.game.rendering.render = () => {}; // logic runs every frame; the GPU draw is skipped
        });
        // Count every local-rooms message posted and delivered, so a frame
        // can wait until all of them are in (H.settle): on a busy machine a
        // BroadcastChannel message can take more than a task or two
        H.posted = 0;
        H.arrived = 0;
        H.links = 0;
        H.W.forEach(w => {
            const rooms = w.game.ui.online.rooms;
            if (!rooms || !rooms.channel) return; // not LocalRooms (the relay's sockets are real)
            H.links++;
            const post = rooms._post.bind(rooms);
            rooms._post = (msg) => { H.posted++; post(msg); };
            const onmessage = rooms.channel.onmessage;
            rooms.channel.onmessage = (e) => { H.arrived++; onmessage(e); };
        });
        return H.W.length;
    };

    /**
     * Yields until every local-rooms message posted so far has reached every other game (at most 2 s).
     * The counts are exact (a left game keeps its channel open), so the wait ends as soon as the last
     * message is in; the limit only binds on a machine so busy (test files side by side, tests/e2e/run.mjs)
     * that delivery lags: 250 ms was too short there, and a frame went on without a message in flight.
     */
    H.settle = async () => {
        await H.yieldTask();
        await H.yieldTask();
        const t0 = Date.now();
        while (H.links > 1 && H.arrived < H.posted * (H.links - 1) && Date.now() - t0 < 2000) await H.yieldTask();
    };

    /** Host (frame 0) creates a room; the others join it by code. */
    H.lobby = async () => {
        const [host, ...guests] = H.W;
        host.game.ui.online.open();
        await host.game.ui.online.act('create');
        const code = await H.wait(() => host.game.ui.online.session && host.game.ui.online.session.room &&
            host.game.ui.online.session.room.code, 'room code');
        // A join waits for the host's answer 1.5 s of real time (the clock is the browser's until the run
        // starts): on a machine busy with test files side by side, a host just booted can miss that. Setting
        // up the room is all this is for, so the guests wait longer here, then as the game has it again.
        const waits = guests.map(w => w.game.ui.online.rooms && w.game.ui.online.rooms.joinWaitMs);
        guests.forEach(w => { if (w.game.ui.online.rooms) w.game.ui.online.rooms.joinWaitMs = 10000; });
        try {
            for (const w of guests) {
                w.game.ui.online.open();
                await w.game.ui.online.act('join', code);
            }
            await H.wait(() => H.W.every(w => w.game.ui.online.session && w.game.ui.online.session.lobbyPlayers.length === H.W.length),
                'everyone in the lobby');
        } finally {
            guests.forEach((w, i) => {
                const rooms = w.game.ui.online.rooms;
                if (!rooms) return;
                if (waits[i] === undefined) delete rooms.joinWaitMs;
                else rooms.joinWaitMs = waits[i];
            });
        }
        // Every guest presses Ready: the host can start only then
        guests.forEach(w => w.document.getElementById('online-ready-btn').click());
        await H.wait(() => host.game.ui.online.session.canStart(), 'host able to start');
        return code;
    };

    /** Host presses Start; then the fake clock takes over every game. */
    H.start = async () => {
        H.W[0].document.getElementById('online-start-btn').click();
        await H.wait(() => H.W.every(w => w.game.state === 'playing'), 'run to start everywhere');
        H.takeClock();
        await H.step(30);
    };

    H.takeClock = () => {
        if (H.clockTaken) return;
        H.clockTaken = true;
        H.now = Math.max(...H.W.map(w => w.performance.now()));
        H.W.forEach(w => {
            w.requestAnimationFrame = () => 0;
            w.performance.now = () => H.now;
            w.game.lastTime = H.now;
            w.game.lastFrameAt = H.now;
        });
    };

    H.stopClock = () => { H.clockTaken = false; };

    /** Advances every game `n` frames of 1/60 s; `each(i)` runs after each frame. */
    H.step = async (n, each) => {
        for (let i = 0; i < n; i++) {
            H.now += 1000 / 60;
            for (const w of H.W) w.game.gameLoop();
            await H.settle();
            if (each) each(i);
        }
    };

    /**
     * Advances the clock `n` frames of 1/60 s; on each, `how(i, idx)` says
     * what game `idx` does: 'frame' (draws a frame), 'steady' (its steady
     * step timer fires, as js/net/steadySteps.js would) or nothing.
     */
    H.stepEach = async (n, how) => {
        for (let i = 0; i < n; i++) {
            H.now += 1000 / 60;
            H.W.forEach((w, idx) => {
                const what = how(i, idx);
                if (what === 'frame') w.game.gameLoop();
                else if (what === 'steady') w.game.steadyStep();
            });
            await H.settle();
        }
    };

    /** Steps until `cond()` holds, at most `max` frames. */
    H.stepUntil = async (cond, what, max = 600) => {
        for (let i = 0; i < max; i++) {
            if (cond()) return i;
            await H.step(1);
        }
        throw new Error(`after ${max} frames still waiting for ${what}`);
    };

    H.visible = (w, id) => {
        const el = w.document.getElementById(id);
        return !!el && !el.classList.contains('hidden');
    };

    H.text = (w, selector) => {
        const el = w.document.querySelector(selector);
        return el ? el.innerText.replace(/\s+/g, ' ').trim() : null;
    };

    // A button's label as written, not as CSS shows it (buttons are uppercased by text-transform)
    H.label = (w, selector) => {
        const el = w.document.querySelector(selector);
        return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    };

    /** Every game's copy of every player, by seat: [frame][seat] */
    H.players = () => H.W.map(w => [...w.game.players].sort((a, b) => a.netSeat - b.netSeat));

    /** No player takes damage (tests that are not about damage stay alive). */
    H.godMode = () => H.W[0].game.players.forEach(p => { p.takeDamage = () => false; });

    /**
     * No level-ups: a level-up pauses every game's world, which freezes a
     * measure taken over the following seconds wherever it happened to be.
     * (Enemies running into god-moded players die and drop XP.)
     */
    H.noLevelUps = () => H.W.forEach(w => w.game.players.forEach(p => { p.xpToLevel = Infinity; }));

    /**
     * Makes game `w`'s copy of enemy `id` stand still where it is put:
     * the host's corrections for it are dropped. Returns the undo.
     */
    H.holdCopy = (w, id) => {
        const client = w.game.net.client;
        const apply = client._applyEnemies.bind(client);
        client._applyEnemies = (snap) => apply({ ...snap, enemyUpdates: snap.enemyUpdates.filter(u => u.id !== id) });
        return () => { client._applyEnemies = apply; };
    };

    /** An enemy of `type` on the host at (x, y) that does not move; resolves once every peer has it. */
    H.still = async (type, x, y) => {
        const host = H.W[0].game;
        host.enemySpawner.createEnemy(x, y, type, 1);
        const e = host.enemies[host.enemies.length - 1];
        e.speed = 0;
        await H.stepUntil(() => e.netId && H.W.slice(1).every(w => w.game.net.client.enemyMap.has(e.netId)), 'the enemy on every screen', 120);
        H.W.slice(1).forEach(w => { w.game.net.client.enemyMap.get(e.netId).speed = 0; });
        return e;
    };

    /** No more wave spawns, and the ones out now gone (tests that count damage). */
    H.noWaves = async () => {
        const host = H.W[0].game;
        host.enemySpawner.spawn = () => {};
        host.enemies.forEach(e => { if (!e.isDying) e.startDeath(); });
        await H.step(30);
    };

    /** Spawns `n` enemies of mixed types on the host in a ring around the players. */
    H.spawnEnemies = (n, minR = 300, maxR = 1800, typeList = ['basic', 'fast', 'tank', 'shooter', 'ice']) => {
        const g = H.W[0].game;
        const cx = g.player.x, cy = g.player.y;
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 * 7.3;
            const d = minR + ((i * 9301 + 49297) % 233280) / 233280 * (maxR - minR);
            g.enemySpawner.createEnemy(cx + Math.cos(a) * d, cy + Math.sin(a) * d, typeList[i % typeList.length], 5);
        }
    };

    /** How far each peer's enemies are from the host's: {median, p95, missing} over all peers. */
    H.enemyDrift = (filter = () => true) => {
        const host = H.W[0].game;
        const errs = [];
        let missing = 0;
        const why = [];
        for (const w of H.W.slice(1)) {
            const map = w.game.net.client.enemyMap;
            // Just sent (spawned) and still on the wire at this ping
            const onTheWire = (e) => host.net.host.seq - e.netSentSeq <= 4;
            // Ran into that peer on its screen: gone there, the event in flight
            const expended = new Set(w.game.enemies.filter(e => e.isDying).map(e => e.netId));
            for (const e of host.enemies) {
                if (e.isDying || !filter(e)) continue;
                const m = map.get(e.netId);
                if (!m) { if (!expended.has(e.netId) && !onTheWire(e)) { missing++; why.push(`${e.netId}:${e.type}@${Math.round(Math.min(...host.players.map(p => Math.hypot(p.x - e.x, p.y - e.y))))} sent=${e.netSentSeq}`); } continue; }
                errs.push(Math.hypot(m.x - e.x, m.y - e.y));
            }
        }
        errs.sort((a, b) => a - b);
        return {
            n: errs.length,
            median: errs[Math.floor(errs.length / 2)] || 0,
            p95: errs[Math.floor(errs.length * 0.95)] || 0,
            max: errs[errs.length - 1] || 0,
            missing,
            why: why.slice(0, 6).join(' ')
        };
    };

    /** Counts what the host and each peer put on the wire, per second, over `frames`. */
    H.measureBandwidth = async (frames, each) => {
        const host = H.W[0].game.net;
        let json = 0;
        const origSend = host.send.bind(host);
        host.send = (data) => {
            if (!(data && typeof data.byteLength === 'number')) json += JSON.stringify(data).length + 96;
            return origSend(data);
        };
        const peerJson = H.W.slice(1).map(() => 0);
        const restore = H.W.slice(1).map((w, i) => {
            const s = w.game.net;
            const orig = s.sendToHost.bind(s);
            s.sendToHost = (data) => {
                if (!(data && typeof data.byteLength === 'number')) peerJson[i] += JSON.stringify(data).length + 96;
                return orig(data);
            };
            return () => { s.sendToHost = orig; };
        });
        const h0 = host.host.bytesSent;
        const c0 = H.W.slice(1).map(w => w.game.net.client.bytesSent);
        await H.step(frames, each);
        host.send = origSend;
        restore.forEach(r => r());
        const secs = frames / 60;
        return {
            host: Math.round((host.host.bytesSent - h0 + json) / secs),
            peers: H.W.slice(1).map((w, i) => Math.round((w.game.net.client.bytesSent - c0[i] + peerJson[i]) / secs))
        };
    };
})();
