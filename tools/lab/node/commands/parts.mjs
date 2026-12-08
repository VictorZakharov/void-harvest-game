// `lab parts`: what each part of the drawn scene costs, as its share of the frame (see tools/lab/AGENTS.md).
import { quantile } from '../stats.mjs';

export const summary = 'each part of the scene\'s share of the frame (GPU and render CPU): every part left out in turn, interleaved, plus the rest';

export const help = `lab parts [--biome neutral] [--scene stand,walk,horde600] [--wave 35] [--frames 240] [--rounds 3] [--canary] [--list] [--screen 1920x1080@1]

For each scene and part, one timing leaves the part out on every other frame; its share is the whole frames'
median less the others' (the median over the rounds; parts in an order shuffled each round). Drift in the
machine's load or the GPU's clock falls on both halves alike: timings minutes apart differed by 20%. Every timing starts alike (the player placed, Math.random reseeded,
so a horde spawns and moves the same). Parts:
  ground, grass, prop:<kind> (each obstacle or decor kind; the lake's edge pieces as prop:edge), enemies,
  players, shots, sparks (particles), drops, weather, cursor (aim ring and glow), labels (health bars, names),
  other (anything drawn that no part names: listed with --list, give it a part when it matters)
  shadow:<light> (that light's shadow map not redrawn: cursor, p2, moon, the player's), shadows (all of them),
  bloom, grade (the vignette)
"bare" is the frame with every part left out: what no part accounts for (clearing, the composer's copies).
The rows end with "rest" = all - bare - the parts' shares: near 0 when the parts add up, and its size says
how much parts overlap (a part hidden behind another costs less alone than it frees). Leaving a part out
hides it from the camera and from the shadow maps alike (layers), so its share includes its shadows.
--list    every drawn object and the part it counts under, with its triangles, then stop
--canary  a further part "canary" (8 lit copies of the ground laid over it): its share must read 0.2 ms or more,
          or the measure is blind`;

const LEFT_OUT = 31; // the layer a left-out part is moved to: no camera, shadow camera included, sees it

/** Page-side: the parts, the leaving out, and the scenes. Installed once. */
async function install(page) {
    await page.evaluate((LEFT_OUT) => {
        const lab = window.__lab;
        if (lab.parts) return;
        const parts = lab.parts = {};
        const g = () => window.game;

        /** Every drawable object now in the scene, each with the part it counts under. */
        parts.objects = () => {
            const game = g();
            const named = new Map();
            const mark = (o, part) => { if (o) o.traverse(c => { if (!named.has(c)) named.set(c, part); }); };
            mark(game.groundMesh, 'ground');
            (game.grassField ? game.grassField.meshes : []).forEach(m => mark(m, 'grass'));
            if (game.obstacleView) game.obstacleView.group.children.forEach(m => mark(m, `prop:${(m.userData && m.userData.kind) || 'other'}${m.userData && m.userData.part ? ':' + m.userData.part : ''}`));
            if (game.instancedRenderer) Object.values(game.instancedRenderer.meshes).forEach(m => mark(m, 'enemies'));
            if (game.weatherSystem) { mark(game.weatherSystem.mesh, 'weather'); mark(game.weatherSystem.particles, 'weather'); }
            const L = game.lighting || {};
            [L.reticle, L.reticleShadow, L.cursorGlow].forEach(o => mark(o, 'cursor'));
            if (game.canaryLayers) game.canaryLayers.forEach(m => mark(m, 'canary'));
            const byName = (n) => {
                if (n === 'PlayerGroup') return 'players';
                if (/^healthBars|overhead|label/i.test(n)) return 'labels';
                if (/^items/i.test(n)) return 'drops';
                if (/spark|ring|particle|burst|trail/i.test(n)) return 'sparks';
                if (/bullet|shot/i.test(n)) return 'shots';
                return null;
            };
            const out = [];
            const walk = (o, inherited, top, shown = true) => {
                shown = shown && o.visible; // (hidden: nothing drawn, its triangles not counted)
                const part = named.get(o) || inherited || (o.name && byName(o.name)) || null;
                if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.name !== 'shader-warmup-samples') {
                    const geo = o.geometry;
                    const all = geo ? (geo.index ? geo.index.count : (geo.attributes.position ? geo.attributes.position.count : 0)) : 0;
                    const tris = Math.min(all, geo ? geo.drawRange.count : 0) / 3; // (a draw range is what is drawn: a band round the edge draws the arcs in view)
                    out.push({ o, part: part || 'other', label: o.name || o.type, top, tris: shown ? Math.round(tris * (o.isInstancedMesh ? o.count : 1)) : 0 });
                }
                o.children.forEach(c => walk(c, part, top, shown));
            };
            game.scene.children.forEach((c, i) => { if (c.name !== 'shader-warmup-samples' && c.name !== 'weather-warmup-samples') walk(c, null, `${c.name || c.type}#${i}(${c.children.length})`); });
            return out;
        };

        /** Each light that casts a shadow, by a name saying whose it is. */
        parts.shadowLights = () => {
            const game = g();
            const L = game.lighting || {};
            const named = new Map([[L.cursorLight, 'cursor'], [L.p2Light, 'p2'], [L.dirLight, 'moon']]);
            const out = [];
            game.scene.traverse(o => {
                if (!o.isLight || !o.castShadow) return;
                let who = named.get(o);
                if (!who) { let p = o.parent; while (p && p.parent !== game.scene) p = p.parent; who = (p && p.name) || o.type; }
                out.push({ light: o, name: `shadow:${who}` });
            });
            // two of one kind (two players' lights) get a number
            const seen = {};
            out.forEach(x => { seen[x.name] = (seen[x.name] || 0) + 1; if (seen[x.name] > 1) x.name += `#${seen[x.name]}`; });
            return out;
        };

        /** The part names now present, the passes' last. */
        parts.names = () => {
            const set = new Set(parts.objects().map(x => x.part));
            return [...set].sort().concat(parts.shadowLights().map(x => x.name), ['shadows', 'bloom', 'grade']);
        };

        let undo = [];
        /** Leaves these parts out until restore(): objects onto the left-out layer, passes off. */
        parts.leaveOut = (names) => {
            parts.restore();
            const game = g();
            const want = new Set(names);
            for (const { o, part } of parts.objects()) {
                if (!want.has(part)) continue;
                const mask = o.layers.mask;
                o.layers.set(LEFT_OUT);
                undo.push(() => { o.layers.mask = mask; });
            }
            // one light's shadow map not redrawn (it keeps its last picture: no program changes)
            for (const { light, name } of parts.shadowLights()) {
                if (!want.has(name)) continue;
                const sh = light.shadow;
                sh.autoUpdate = false; sh.needsUpdate = false;
                undo.push(() => { sh.autoUpdate = true; });
            }
            const r = game.rendering;
            if (want.has('shadows')) {
                const sm = r.renderer.shadowMap;
                // the maps keep their last picture: no new program, only the passes into them are skipped
                sm.autoUpdate = false; sm.needsUpdate = false;
                undo.push(() => { sm.autoUpdate = true; });
            }
            if (want.has('bloom') && r.bloomPass) { r.bloomPass.enabled = false; undo.push(() => { r.bloomPass.enabled = true; }); }
            if (want.has('grade') && r.cinematicPass) { r.cinematicPass.enabled = false; undo.push(() => { r.cinematicPass.enabled = true; }); }
            if (want.has('grade') && r.finalPass) { r.finalPass.grade = false; undo.push(() => { r.finalPass.grade = true; }); }
        };
        parts.restore = () => { undo.forEach(f => f()); undo = []; };

        /** The canary: 8 copies of the ground, lit, laid just over it (a known GPU cost the shares must see). */
        parts.canary = (on) => {
            const game = g();
            if (game.canaryLayers) { game.canaryLayers.forEach(m => game.scene.remove(m)); game.canaryLayers = null; }
            if (!on) return;
            game.canaryLayers = [];
            for (let i = 1; i <= 8; i++) {
                const m = game.groundMesh.clone();
                m.position.y = 0.05 * i;
                m.receiveShadow = true;
                game.scene.add(m);
                game.canaryLayers.push(m);
            }
        };

        /** Which half frame i falls in: a hash bit, half the frames each, no period. */
        parts.half = (i) => {
            let h = Math.imul(i + 0x9E37, 0x85EBCA6B);
            h ^= h >>> 13; h = Math.imul(h, 0xC2B2AE35); h ^= h >>> 16;
            return (h & 1) === 1;
        };

        const WALK = ['d', 's', 'a', 'w'];
        /** One timing of a scene as it stands: frames from the same start, so every variant sees the same. */
        parts.time = async (scene, frames, wave, left = null) => {
            const game = g();
            lab.hold();
            lab.place(2250, 2250);
            game.rendering.camYaw = 0;
            for (const k of WALK) game.input.keys[k] = false;
            const horde = scene.startsWith('horde') ? +scene.slice(5) : 0;
            lab.clearEnemies();
            lab.reseed();
            if (horde) { game.wave = wave; lab.spawnRing(horde, 500, 1400, wave); }
            await lab.step(30, () => lab.hold());
            const side = Math.max(1, Math.floor(frames / 4));
            const out = await lab.step(frames, (i) => {
                lab.hold();
                // frames drawn without the part or whole by a hash of the frame's number: drift (load, the GPU's clock)
                // hits both alike, and no work the game does every n-th frame lines up with either (alternating odd
                // and even read 0.15-0.5 ms with nothing left out)
                if (left) { if (parts.half(i)) parts.leaveOut(left); else parts.restore(); }
                if (scene === 'walk') { const key = WALK[Math.floor(i / side) % 4]; for (const k of WALK) game.input.keys[k] = k === key; }
            });
            for (const k of WALK) game.input.keys[k] = false;
            parts.restore();
            return out;
        };
    }, LEFT_OUT);
}

/** A seeded shuffle (the rounds' orders differ, the same each run). */
function shuffled(list, seed) {
    const a = list.slice();
    let s = seed >>> 0;
    for (let i = a.length - 1; i > 0; i--) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const j = s % (i + 1);
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

const ms = (x) => (Number.isFinite(x) ? x.toFixed(2).padStart(6) : '   n/a');

export async function run(page, opts, log) {
    await install(page);
    const problems = [];
    for (const biome of opts.biomes) {
        await page.evaluate(({ biome, seed }) => window.__lab.startRun(biome, seed), { biome, seed: opts.seed });
        await page.evaluate((on) => window.__lab.parts.canary(on), opts.canary);
        if (opts.list) {
            const rows = await page.evaluate(() => window.__lab.parts.objects().map(({ part, label, tris, top, o }) => ({ part, label, tris, top, shown: o.visible })));
            log(`\n${biome}: what is drawn, by part`);
            const by = {};
            for (const r of rows) (by[r.part] = by[r.part] || []).push(r);
            for (const [part, list] of Object.entries(by).sort()) {
                const tris = list.reduce((a, r) => a + r.tris, 0);
                log(`  ${part.padEnd(16)} ${String(list.length).padStart(4)} objects ${String(tris).padStart(8)} tris   ${[...new Set(list.map(r => r.label))].slice(0, 6).join(', ')}`);
                if (part === 'other') {
                    const tops = {};
                    for (const r of list) { const t = (tops[r.top] = tops[r.top] || { n: 0, tris: 0, shown: 0 }); t.n++; t.tris += r.tris; t.shown += r.shown ? 1 : 0; }
                    for (const [t, v] of Object.entries(tops).sort((a, b) => b[1].n - a[1].n).slice(0, 12)) log(`      under ${t}: ${v.n} objects (${v.shown} shown), ${v.tris} tris`);
                }
            }
            continue;
        }
        for (const scene of opts.scenes) {
            let names = await page.evaluate(() => window.__lab.parts.names());
            if (opts.parts) names = names.filter(n => opts.parts.includes(n));
            // each part left out on every other frame of one timing: its share is the whole frames' median less the
            // others'; the timing's drift falls on both halves alike
            // "none" leaves nothing out: the null check (its share must read 0)
            const variants = ["none", "bare", ...names];
            const got = { all: [] };
            const diffs = Object.fromEntries(variants.map(v => [v, []]));
            const pairs = [];
            for (let r = 0; r < opts.rounds; r++) {
                for (const v of shuffled(variants, opts.seed + r * 7919)) {
                    const { frames, halves } = await page.evaluate(async ({ v, names, scene, frames, wave }) => {
                        const p = window.__lab.parts;
                        const out = await p.time(scene, frames, wave, v === 'bare' ? names : v === 'none' ? [] : [v]);
                        return { frames: out, halves: out.map((_, i) => p.half(i)) };
                    }, { v, names, scene, frames: opts.frames, wave: opts.wave });
                    const whole = frames.filter((_, i) => !halves[i]), without = frames.filter((_, i) => halves[i]);
                    const m = (list, k) => quantile(list.map(f => f[k]), 0.5);
                    const one = { gpu: m(whole, 'gpu'), render: m(whole, 'render'), draws: m(whole, 'draws'), tris: m(whole, 'tris') };
                    got.all.push(one);
                    if (opts.debug) log(`    ${v}: gpu samples ${whole.filter(f => Number.isFinite(f.gpu)).length} whole / ${without.filter(f => Number.isFinite(f.gpu)).length} without, ${m(whole, 'gpu').toFixed(3)} vs ${m(without, 'gpu').toFixed(3)}`);
                    diffs[v].push({ gpu: one.gpu - m(without, 'gpu'), render: one.render - m(without, 'render'), draws: one.draws - m(without, 'draws'), tris: one.tris - m(without, 'tris') });
                    if (frames[frames.length - 1].programs !== frames[0].programs) pairs.push(v);
                    if (v === 'none') (got.none = got.none || []).push(one.gpu - m(without, 'gpu'));
                    // the noise floor: the whole frames' own halves (every 4th against the others) differ by this much
                    const a2 = whole.filter((_, i) => i % 2 === 0), b2 = whole.filter((_, i) => i % 2 === 1);
                    (got.noise = got.noise || []).push(Math.abs(m(a2, 'gpu') - m(b2, 'gpu')));
                }
            }
            const med = (v, k) => quantile(got[v].map(x => x[k]), 0.5);
            const share = (n, k) => quantile(diffs[n].map(d => d[k]), 0.5);
            // the game's own frame: the canary's layers are the lab's, not the game's, so its share comes off the
            // total and its row is printed apart (shares of a total with the canary in read a third too small)
            const canary = names.includes('canary');
            const off = (k) => (canary ? share('canary', k) : 0);
            const all = { gpu: med('all', 'gpu') - off('gpu'), render: med('all', 'render') - off('render'), draws: med('all', 'draws') - off('draws'), tris: med('all', 'tris') - off('tris') };
            const bare = { gpu: med('all', 'gpu') - share('bare', 'gpu'), render: med('all', 'render') - share('bare', 'render') };
            const noise = quantile(got.noise, 0.5);
            log(`\n${biome} ${scene}: frame GPU ${all.gpu.toFixed(2)} ms, render CPU ${all.render.toFixed(2)} ms, ${Math.round(all.draws)} draws, ${(all.tris / 1000).toFixed(1)}k tris  (noise: alternate whole frames' medians differ by ${noise.toFixed(2)} ms GPU)`);
            log(`  ${'part'.padEnd(16)}    GPU ms  share    CPU ms  share   draws    tris`);
            const rows = names.filter(n => n !== 'canary').map(n => ({ n, gpu: share(n, 'gpu'), render: share(n, 'render'), draws: share(n, 'draws'), tris: share(n, 'tris') }))
                .sort((a, b) => b.gpu - a.gpu);
            const pct = (x, of) => `${Math.round((x / of) * 100)}%`.padStart(5);
            const row = (n, gpu, render, extra = '') => log(`  ${n.padEnd(16)}    ${ms(gpu)}  ${pct(gpu, all.gpu)}    ${ms(render)}  ${pct(render, all.render)}${extra}`);
            for (const r of rows) row(r.n, r.gpu, r.render, `  ${String(Math.round(r.draws)).padStart(6)}  ${String(Math.round(r.tris / 100) / 10 + 'k').padStart(7)}`);
            const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
            row('bare', bare.gpu, bare.render);
            const rest = { gpu: all.gpu - bare.gpu - sum('gpu'), render: all.render - bare.render - sum('render') };
            row('rest', rest.gpu, rest.render);
            row('= frame', sum('gpu') + bare.gpu + rest.gpu, sum('render') + bare.render + rest.render);
            if (canary) log(`  ${'canary'.padEnd(16)}    ${ms(share('canary', 'gpu'))}          the lab's 8 ground layers, not in the frame above`);
            const nul = quantile(diffs.none.map(d => d.gpu), 0.5);
            log(`  ${'(none)'.padEnd(16)}    ${ms(nul)}          nothing left out: the measure's own bias, must read about 0`);
            if (!(Math.abs(nul) <= Math.max(0.08, 3 * noise))) problems.push(`${biome} ${scene}: null check: leaving nothing out read ${nul.toFixed(2)} ms of GPU (the halves differ by more than the part)`);
            if (pairs.length) problems.push(`${biome} ${scene}: shader programs compiled while timed, leaving out ${[...new Set(pairs)].join(', ')} (leaving a part out must never change a program)`);
            if (opts.canary) {
                const c = canary ? { gpu: share('canary', 'gpu') } : null;
                if (!c || !(c.gpu >= 0.2)) problems.push(`${biome} ${scene}: canary missed: 8 lit ground layers read ${c ? c.gpu.toFixed(2) : 'nothing'} ms of GPU`);
            }
        }
    }
    return problems;
}
