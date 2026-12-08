// The lab's page side (tools/lab): installed before the game's own code by the lab's browser
// (addInitScript), so it can take the page's clock and frames once a run is set up. Plain script,
// no imports: importing the game's modules here would make a second copy of them.
/* eslint-env browser */
(() => {
    const realNow = performance.now.bind(performance);
    const realRaf = window.requestAnimationFrame.bind(window);

    // Math.random seeded, so a run spawns the same way each time (both sides of an A/B alike)
    let seed = 0x5EED;
    Math.random = () => {
        seed = (seed + 0x6D2B79F5) >>> 0;
        let t = seed;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const mc = new MessageChannel();
    const yieldTask = () => new Promise(r => { mc.port1.onmessage = () => r(); mc.port2.postMessage(0); });
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    const lab = {
        clockTaken: false,
        now: 0,
        realNow,
        yieldTask,
        sleep,

        /** Waits for the condition, on real time (the game runs on its own frames meanwhile). */
        async until(cond, what, ms = 60000) {
            const t0 = realNow();
            for (;;) {
                let v;
                try { v = cond(); } catch (e) { v = undefined; }
                if (v) return v;
                if (realNow() - t0 > ms) throw new Error(`lab: timed out waiting for ${what}`);
                await sleep(50);
            }
        },

        /**
         * Takes the page's clock and frames: from here a frame happens only when the lab steps
         * one, 1/144 s of game time each, so every run plays the same however slow the machine.
         */
        takeClock() {
            if (lab.clockTaken) return;
            lab.clockTaken = true;
            lab.now = realNow();
            window.requestAnimationFrame = () => 0;
            performance.now = () => lab.now;
            const g = window.game;
            g.lastTime = lab.now;
            g.lastFrameAt = lab.now;
        },

        giveClock() {
            if (!lab.clockTaken) return;
            lab.clockTaken = false;
            performance.now = realNow;
            window.requestAnimationFrame = realRaf;
            window.game.lastTime = realNow();
            realRaf(() => window.game.gameLoop());
        },

        /**
         * Starts a solo run in `biome` (its obstacles from `seed` where the game has them), waits out
         * its warm-up, then holds it still for measuring: no spawning but the lab's, no level-ups, the
         * player unhurt (armour, not faked health), autoshoot on, enemies cleared.
         */
        async startRun(biome, seed, skills = null) {
            // the run's randomness from a fixed start: three draws Math.random for every material's and texture's id,
            // so a change that made one more or one less (a post pass) painted another ground before this
            lab.reseed();
            lab.giveClock();
            const g = window.game;
            g.ui.dom.hide(g.ui.dom.startScreen);
            g.customBiome = biome;
            g.isMultiplayer = false;
            g.obstacleSeed = Number.isInteger(seed) ? seed : null;
            g.customSkills = skills || {}; // applied at the run's start, as Custom Game's starting skills are
            g.start();
            await lab.until(() => g.state === 'playing' && !g.warmingShaders, 'the run to start and warm up');
            await sleep(400);
            g.enemySpawner.spawn = () => {};
            lab.hold();
            lab.clearEnemies();
            g.autoshootEnabled = true;
            // each prop kind's triangles (its mesh's count times its geometry's), heaviest first
            const props = [];
            for (const m of (g.obstacleView ? g.obstacleView.group.children : [])) {
                const geo = m.geometry, n = m.count ?? 1;
                const tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
                props.push({ kind: (m.userData && m.userData.kind) || m.name || '?', tris: Math.round(tris * n), each: Math.round(tris), n });
            }
            props.sort((a, b) => b.tris - a.tris);
            return { biome: g.currentBiome.id, solids: g.obstacleField ? g.obstacleField.solids.length : 0, props };
        },

        /** Keeps the run measurable: called before every lab frame. */
        hold() {
            const p = window.game.player;
            // takes no damage, whatever armor means on the side measured (a flat amount on older builds)
            if (!p.labUnhurt) { p.takeDamage = () => false; p.labUnhurt = true; }
            p.health = p.maxHealth;
            p.xp = 0;
            p.xpToLevel = 1e12; // a level-up round would pause the run mid-measure
        },

        /** Restarts Math.random's sequence: timings that must see the same spawns and paths start alike. */
        reseed(to = 0x5EED) {
            seed = to >>> 0;
        },

        clearEnemies() {
            const g = window.game;
            for (const e of g.enemies) if (e.mesh) g.scene.remove(e.mesh);
            g.enemies.length = 0;
        },

        /** `n` enemies on a ring round the player (radius r0..r1), a mix of kinds, as wave `wave` makes them. */
        spawnRing(n, r0 = 500, r1 = 1400, wave = 10) {
            const g = window.game;
            const p = g.player;
            // the wave's own mix of kinds and its stat scaling, as the game's spawner picks them
            for (let i = 0; i < n; i++) {
                const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
                const r = r0 + Math.random() * (r1 - r0);
                g.enemySpawner.createEnemy(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, g.enemySpawner.getEnemyType(wave, null), wave);
            }
        },

        /** Puts the player's centre at (x, y). */
        place(x, y) {
            const p = window.game.player;
            p.x = x - p.width / 2;
            p.y = y - p.height / 2;
        },

        gl() {
            return window.game.rendering.renderer.getContext();
        },

        /** The GPU the page draws with (SwiftShader means no real GPU: timings are worthless). */
        gpu() {
            const gl = lab.gl();
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        },

        /**
         * Steps `n` frames, each timed whole by the browser's clock: the game's frame, then one pixel
         * read back, which waits until the GPU has drawn it (ANGLE's finish returns at once). The GPU's
         * own time comes from a timer query around the frame, read once it is ready.
         * `each(i)` runs before each frame (keep the player whole, hold the trigger...).
         * @returns {Array<{frame:number, update:number, render:number, gpu:number, draws:number, tris:number, programs:number}>}
         */
        async step(n, each) {
            lab.takeClock();
            const g = window.game;
            const gl = lab.gl();
            const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
            const px = new Uint8Array(4);
            const out = [];
            const pending = [];
            const pollGpu = () => {
                const disjoint = ext && gl.getParameter(ext.GPU_DISJOINT_EXT);
                while (pending.length && gl.getQueryParameter(pending[0].q, gl.QUERY_RESULT_AVAILABLE)) {
                    const { q, rec } = pending.shift();
                    rec.gpu = disjoint ? NaN : gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
                    gl.deleteQuery(q);
                }
            };
            // update and render timed here with the real clock: the game's own perfStats read the lab's
            // fixed performance.now, so they were always 0
            const spent = { logic: 0, render: 0 };
            const own = { update: Object.prototype.hasOwnProperty.call(g, 'update') ? g.update : undefined, render3D: Object.prototype.hasOwnProperty.call(g, 'render3D') ? g.render3D : undefined };
            const wrap = (name, key) => {
                const inner = g[name];
                g[name] = function (...args) { const t = realNow(); try { return inner.apply(this, args); } finally { spent[key] += realNow() - t; } };
            };
            wrap('update', 'logic');
            wrap('render3D', 'render');
            // the game's own overlay timer would start its query first, and WebGL runs one timer query at a time:
            // the lab's was refused (every GPU reading NaN), or, before it timed the drawing alone, cut short
            const overlayTimer = g.ui ? g.ui.gpuTimer : undefined;
            if (g.ui) g.ui.gpuTimer = { begin() {}, end() {}, ms: NaN, supported: false };
            const unwrap = () => {
                if (g.ui) g.ui.gpuTimer = overlayTimer;
                for (const [name, fn] of Object.entries(own)) { if (fn === undefined) delete g[name]; else g[name] = fn; }
            };
            try {
            for (let i = 0; i < n; i++) {
                if (each) each(i);
                lab.now += 1000 / 144;
                const before = { ...spent };
                // the GPU timed around the drawing alone (the scene, its shadow maps, the post passes), as the game's
                // own overlay times it: WebGL's timer counts the GPU waiting on the CPU, so around the whole frame
                // it read the update and the CPU's placing of foes as GPU time
                let q = null;
                if (ext && pending.length < 8) q = gl.createQuery();
                // from the frame's first drawing to its last (the perf canary draws twice)
                const drawing = g.rendering.render;
                let began = false;
                g.rendering.render = function (...args) {
                    if (q && !began) { gl.beginQuery(ext.TIME_ELAPSED_EXT, q); began = true; }
                    return drawing.apply(this, args);
                };
                const t0 = realNow();
                try { g.gameLoop(); } finally {
                    g.rendering.render = drawing;
                    if (began) gl.endQuery(ext.TIME_ELAPSED_EXT);
                }
                if (!began && q) { gl.deleteQuery(q); q = null; }
                gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
                const t1 = realNow();
                const after = spent;
                const rec = {
                    frame: t1 - t0,
                    update: after.logic - before.logic,
                    render: after.render - before.render,
                    gpu: NaN,
                    draws: g.frameDraws ? g.frameDraws.calls : 0,
                    tris: g.frameDraws ? g.frameDraws.tris : 0,
                    programs: g.rendering.renderer.info.programs.length
                };
                out.push(rec);
                if (q) pending.push({ q, rec });
                await yieldTask();
                if (ext) pollGpu();
            }
            } finally { unwrap(); }
            // the last queries' results
            for (let k = 0; k < 20 && pending.length; k++) { await sleep(5); pollGpu(); }
            return out;
        }
    };
    window.__lab = lab;
})();
