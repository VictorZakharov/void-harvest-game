// `lab look`: the biome props as a player sees them, pictured the same way every time, and checked by pixel.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { OUT } from '../sides.mjs';

export const summary = 'pictures of each biome and each prop (fixed seed, camera and light) and pixel checks: the cut-away cuts only between camera and player, shadows reach the base';

export const help = `lab look [--biome neutral,snow,desert] [--seed 4242] [--only overview,props,edge,cut,shadow,slopes] [--canary] [--screen 1280x720@1]

Pictures go in tools/lab/out/look/ (<biome>-overview.png, <biome>-<kind>.png): judge them there, and hand
them to a reviewer who hasn't seen the code before calling a look done.
Checks (each fails the run):
  cut     props alone drawn with the cut-away on and off: with nothing between camera and player no pixel
          may differ; with a prop right in the way some must
  shadow  one prop of each kind lit from one side on a plain ground: the ground just past its base, away
          from the light, must be in its shadow (darker than a point as far from the light off to one side)
  slopes  where the biome's ground has swells: the steepest open spot pictured with foes round the player
          (from above and low down); the ground drawn must lie within 1 unit of the height everything
          stands at (groundH), and the player's body must stand at it
--canary  each check also run broken (a phantom second player beside a prop; back faces drawn into the
          shadow map), and must fail there`;

/** Page-side helpers this command uses, installed once per page. */
async function install(page) {
    await page.evaluate(() => {
        const lab = window.__lab;
        if (lab.look) return;
        const g = () => window.game;
        const look = lab.look = {};
        // the autoshoot toast stays out of the pictures
        const style = document.createElement('style');
        style.textContent = '#status-message { visibility: hidden !important; }';
        document.head.appendChild(style);

        look.settle = async (x, y, dist, frames = 90) => {
            const game = g();
            lab.place(x, y);
            game.rendering.camYaw = 0;
            game.rendering.camPitch = Math.PI / 4;
            game.rendering.camDist = dist;
            for (const k of ['w', 'a', 's', 'd']) game.input.keys[k] = false;
            await lab.step(frames, () => lab.hold());
        };

        /** The camera's position, and the horizontal unit vector from the player toward it. */
        look.camera = () => {
            const game = g();
            const c = game.rendering.camera3D.position;
            const p = game.player;
            const px = p.x + p.width / 2, py = p.y + p.height / 2;
            const dx = c.x - px, dz = c.z - py;
            const l = Math.hypot(dx, dz) || 1;
            return { x: c.x, y: c.y, z: c.z, tx: dx / l, tz: dz / l };
        };

        /** Solids the camera→player line passes within `pad` of (their height counted). */
        look.inTheWay = (pad = 40) => {
            const game = g();
            const c = game.rendering.camera3D.position;
            const p = game.player;
            const px = p.x + p.width / 2, py = p.y + p.height / 2;
            const hit = [];
            for (const s of game.obstacleField.solids) {
                const top = (s.h || s.r * 1.1) + 20;
                for (let i = 0; i <= 60; i++) {
                    const t = i / 60;
                    const x = c.x + (px - c.x) * t, y = c.y + (24 - c.y) * t, z = c.z + (py - c.z) * t;
                    if (y < top && Math.hypot(x - s.x, z - s.y) < s.r + pad) { hit.push(s); break; }
                }
            }
            return hit;
        };

        /** A mask of the pixels the props cover, drawn alone (emissive white, so none reads black). */
        look.propMask = () => {
            const game = g();
            const r = game.rendering.renderer;
            const scene = game.scene;
            const group = game.obstacleView.group;
            const vis = new Map();
            scene.children.forEach(ch => { vis.set(ch, ch.visible); if (ch !== group && !ch.isLight) ch.visible = false; });
            // what has no emissive (the contact shadows) is not a prop: hidden for the mask
            const flat = group.children.filter(m => !m.material.emissive);
            flat.forEach(m => { vis.set(m, m.visible); m.visible = false; });
            const mats = new Set(group.children.filter(m => m.material.emissive).map(m => m.material));
            const em = new Map();
            mats.forEach(m => { em.set(m, m.emissive.getHex()); m.emissive.setHex(0xffffff); });
            const bg = scene.background, fog = scene.fog;
            scene.background = null; scene.fog = null;
            const cc = r.getClearColor(game.groundMaterial.color.clone());
            const ca = r.getClearAlpha();
            r.setRenderTarget(null);
            r.setClearColor(0x000000, 1);
            r.clear();
            r.render(scene, game.rendering.camera3D);
            const gl = r.getContext();
            const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
            const buf = new Uint8Array(w * h * 4);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            const mask = new Uint8Array(w * h);
            for (let i = 0; i < w * h; i++) mask[i] = (buf[i * 4] + buf[i * 4 + 1] + buf[i * 4 + 2]) > 30 ? 1 : 0;
            scene.background = bg; scene.fog = fog;
            r.setClearColor(cc, ca);
            mats.forEach(m => m.emissive.setHex(em.get(m)));
            vis.forEach((v, ch) => { ch.visible = v; });
            return { mask, w, h };
        };

        /** Pixels the cut-away takes from the props now: drawn with it on, then with every slot off. */
        look.cutLoss = () => {
            const cut = g().obstacleView.cut;
            const on = look.propMask();
            const w = cut.uCutFocus.value.map(v => v.w);
            cut.uCutFocus.value.forEach(v => { v.w = 0; });
            const off = look.propMask();
            cut.uCutFocus.value.forEach((v, i) => { v.w = w[i]; });
            let lost = 0;
            for (let i = 0; i < on.mask.length; i++) if (off.mask[i] && !on.mask[i]) lost++;
            let covered = 0;
            for (let i = 0; i < off.mask.length; i++) covered += off.mask[i];
            return { lost, covered };
        };

        /** The scene's brightness (0..255, a 5x5 patch's mean) at a ground point, from the frame just drawn. */
        /** A ground point's pixel in the drawing buffer (origin bottom left, as readPixels has it). */
        look.groundPixel = (wx, wy) => {
            const game = g();
            const r = game.rendering.renderer;
            const gl = r.getContext();
            const canvas = r.domElement;
            const c = game.rendering.worldToClient(wx, wy);
            const rect = canvas.getBoundingClientRect();
            const sx = gl.drawingBufferWidth / rect.width;
            return { x: Math.round((c.x - rect.left) * sx), y: Math.round(gl.drawingBufferHeight - (c.y - rect.top) * sx) };
        };

        look.groundLuma = (wx, wy) => {
            const gl = g().rendering.renderer.getContext();
            const { x, y } = look.groundPixel(wx, wy);
            const buf = new Uint8Array(5 * 5 * 4);
            gl.readPixels(x - 2, y - 2, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            let sum = 0;
            for (let i = 0; i < 25; i++) sum += 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2];
            return sum / 25;
        };
    });
}

/** Moves the cursor (and so the cursor light) over a ground point, then draws a few frames. */
async function lightAt(page, wx, wy, frames = 12) {
    const c = await page.evaluate(({ wx, wy }) => window.game.rendering.worldToClient(wx, wy), { wx, wy });
    await page.mouse.move(c.x, c.y);
    await page.evaluate((n) => window.__lab.step(n, () => window.__lab.hold()), frames);
}

/** The densest open spot: where most props stand within reach of the camera's view. */
async function densest(page) {
    return page.evaluate(() => {
        const f = window.game.obstacleField;
        let best = null;
        for (let x = 900; x < 3600; x += 80) for (let y = 900; y < 3600; y += 80) {
            if (Math.hypot(x - 2250, y - 2250) < 500 || f.solidAt(x, y, 70)) continue;
            let n = 0;
            for (const s of f.solids) { const d = Math.hypot(s.x - x, s.y - y); if (d < 340 && d > s.r + 70) n += s.r > 30 ? 2 : 1; }
            for (const z of f.zones) if (Math.hypot(z.x - x, z.y - y) < z.r + 120) n += 3;
            if (!best || n > best.n) best = { x, y, n };
        }
        return best;
    });
}

async function overview(page, biome, dir, shots) {
    const spot = await densest(page);
    await page.evaluate(({ x, y }) => window.__lab.look.settle(x, y, 620), spot);
    await lightAt(page, spot.x + 130, spot.y - 60);
    const file = join(dir, `${biome}-overview.png`);
    await page.screenshot({ path: file });
    shots.push(file);
}

/** A close look at one of each kind: the prop nearest the centre, lit from the camera's left. */
async function props(page, biome, dir, shots) {
    const kinds = await page.evaluate(() => {
        const f = window.game.obstacleField;
        const pick = (list) => {
            const by = {};
            for (const o of list) {
                const d = Math.hypot(o.x - 2250, o.y - 2250);
                if (!by[o.kind] || d < by[o.kind].d) by[o.kind] = { kind: o.kind, x: o.x, y: o.y, r: o.r, d };
            }
            return Object.values(by);
        };
        return pick(f.solids).map(k => ({ ...k, solid: true })).concat(pick(f.zones), pick(f.decor).map(k => ({ ...k, r: 0, decor: true })));
    });
    for (const k of kinds) {
        // stand in front of it (toward the camera) and a little to the side
        const back = k.decor ? 60 : k.r + 110; // look-only decor is small: come closer
        await page.evaluate(({ x, y, zoom }) => window.__lab.look.settle(x, y, zoom), { x: k.x + (k.decor ? 120 : 40), y: k.y + back, zoom: k.decor ? 260 : 420 });
        await lightAt(page, k.x - k.r - 90, k.y + 30);
        const file = join(dir, `${biome}-${k.kind}.png`);
        if (k.decor) {
            // look-only decor is small: picture the square round it, not the player
            const at = await page.evaluate(({ x, y }) => {
                const cam = window.game.rendering.camera3D;
                const v = cam.position.clone().set(x, 8, y).project(cam);
                return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
            }, k);
            const half = 130, vw = page.viewportSize();
            const cx = Math.min(Math.max(at.x, half), vw.width - half), cy = Math.min(Math.max(at.y, half), vw.height - half);
            await page.screenshot({ path: file, clip: { x: cx - half, y: cy - half, width: half * 2, height: half * 2 } });
        } else await page.screenshot({ path: file });
        shots.push(file);
        if (k.solid && k.r >= 40) {
            // aimed at the prop itself: the aim ring on the ground behind it must still show
            await lightAt(page, k.x, k.y);
            const aim = join(dir, `${biome}-${k.kind}-aimed.png`);
            await page.screenshot({ path: aim });
            shots.push(aim);
        }
    }
}

/** The arena's natural edge (lake, forest, cliffs) seen from inside it: ahead (top of screen), to the right, behind. */
async function edges(page, biome, dir, shots) {
    for (const [name, th] of [['ahead', -Math.PI / 2], ['right', 0.15], ['behind', Math.PI / 2 - 0.3]]) {
        const spot = await page.evaluate((th) => {
            const b = window.game.obstacleField.boundary, n = b.radii.length;
            let f = (th / (Math.PI * 2)) * n; f = ((f % n) + n) % n;
            const R = b.radii[Math.floor(f)];
            const at = (r) => ({ x: b.cx + Math.cos(th) * r, y: b.cy + Math.sin(th) * r });
            return { me: at(R - 150), light: at(R + 20) };
        }, th);
        await page.evaluate(({ x, y }) => window.__lab.look.settle(x, y, 420), spot.me);
        await lightAt(page, spot.light.x, spot.light.y);
        const file = join(dir, `${biome}-edge-${name}.png`);
        await page.screenshot({ path: file });
        shots.push(file);
    }
}

async function cutCheck(page, biome, canary, problems, log) {
    // 1. nothing between camera and player: the cut-away must take no pixel
    const clear = await page.evaluate(async () => {
        const lab = window.__lab, look = lab.look, f = window.game.obstacleField;
        for (let ring = 0; ring < 30; ring++) {
            for (let k = 0; k < 12; k++) {
                const a = (k / 12) * Math.PI * 2, d = 600 + ring * 120;
                const x = 2250 + Math.cos(a) * d, y = 2250 + Math.sin(a) * d;
                if (f.solidAt(x, y, 60)) continue;
                // props must be on screen nearby, or a phantom cut would have nothing to take
                if (!f.solids.some(s => Math.hypot(s.x - x, s.y - y) < 450)) continue;
                await look.settle(x, y, 520, 60);
                if (look.inTheWay().length) continue;
                return { x, y, ...look.cutLoss() };
            }
        }
        return null;
    });
    if (!clear) { problems.push(`${biome} cut: no spot with a clear line to the camera found`); return; }
    log(`  cut, nothing in the way: ${clear.lost} of ${clear.covered} prop pixels cut`);
    if (clear.lost > 0) problems.push(`${biome} cut: ${clear.lost} prop pixels cut away with nothing between the camera and the player`);
    // the canary: a phantom player inside a prop in view (the old unused-slot bug's kind of cut) must cut it.
    // Where the clear spot shows no tall prop it is tried at the next spot, past what the player's own cut takes
    const phantom = (skip) => page.evaluate((skip) => {
        const g = window.game, look = window.__lab.look;
        // the tall prop nearest the middle of the picture (the nearest on the ground can be off screen); one
        // standing up (a tree, pine or cactus) where one is in view: a low boulder round the phantom showed nothing cut
        const cam3 = g.rendering.camera3D;
        const v = cam3.position.clone();
        // (at the next spot, a prop other than the one the player stands behind, where there is one)
        const inView = g.obstacleField.solids.filter(s => (s.h || s.r) >= 40).map(s => {
            v.set(s.x, (s.h || s.r) / 2, s.y).project(cam3);
            const d = Math.abs(v.z) <= 1 && Math.abs(v.x) < 0.8 && Math.abs(v.y) < 0.8 ? Math.hypot(v.x, v.y) : Infinity;
            return { s, d: skip && s.x === skip[0] && s.y === skip[1] ? d + 10 : d };
        }).filter(x => x.d < Infinity).sort((a, b) => a.d - b.d);
        if (!inView.length) return null;
        const near = (inView.find(x => x.s.h >= 40) || inView[0]).s;
        const slot = g.obstacleView.cut.uCutFocus.value[1];
        const keep = slot.clone();
        g.obstacleView.update = () => {};
        const before = look.cutLoss();
        slot.set(near.x, 24, near.y, 1);
        const r = look.cutLoss();
        slot.copy(keep);
        delete g.obstacleView.update;
        return { lost: r.lost - before.lost, kind: near.kind, at: [Math.round(near.x), Math.round(near.y)] };
    }, skip);
    const judge = (c) => {
        log(`  cut canary (a phantom second player, in a ${c.kind} at ${c.at}): ${c.lost} pixels cut`);
        if (!(c.lost > 0)) problems.push(`${biome} cut: canary missed: a phantom player's cut went unseen`);
    };
    let pending = false;
    if (canary) { const c = await phantom(null); if (c) judge(c); else pending = true; }
    // 2. a prop right in the way: the cut-away must take some of it
    const blocked = await page.evaluate(async () => {
        const lab = window.__lab, look = lab.look, f = window.game.obstacleField;
        const tall = f.solids.filter(s => (s.h || s.r) >= 60).sort((a, b) => Math.hypot(a.x - 2250, a.y - 2250) - Math.hypot(b.x - 2250, b.y - 2250));
        for (const s of tall.slice(0, 8)) {
            await look.settle(s.x, s.y - s.r - 60, 520, 60);
            const cam = look.camera();
            // behind it as the camera sees it
            await look.settle(s.x - cam.tx * (s.r + 45), s.y - cam.tz * (s.r + 45), 520, 60);
            if (!look.inTheWay(0).includes(s)) continue;
            return { kind: s.kind, at: [s.x, s.y], ...look.cutLoss() };
        }
        return null;
    });
    if (!blocked) { problems.push(`${biome} cut: couldn't stand the player behind a prop`); return; }
    if (pending) {
        const c = await phantom(blocked.at);
        if (c) judge(c); else problems.push(`${biome} cut: canary: no prop in view to stand a phantom player in`);
    }
    log(`  cut, a ${blocked.kind} in the way: ${blocked.lost} of ${blocked.covered} prop pixels cut`);
    if (!(blocked.lost > 50)) problems.push(`${biome} cut: a ${blocked.kind} between camera and player was not cut away (${blocked.lost} px)`);
}

export async function run(page, opts, log) {
    await install(page);
    const dir = join(OUT, 'look');
    mkdirSync(dir, { recursive: true });
    const problems = [];
    const shots = [];
    shadowCanary.tried = shadowCanary.caught = 0;
    for (const biome of opts.biomes) {
        const r = await page.evaluate(({ biome, seed }) => window.__lab.startRun(biome, seed), { biome, seed: opts.seed });
        log(`\n${biome}: ${r.solids} solids (seed ${opts.seed})`);
        if (!r.solids) { problems.push(`${biome}: no obstacles in this build`); continue; }
        if (opts.only.includes('overview')) await overview(page, biome, dir, shots);
        if (opts.only.includes('props')) await props(page, biome, dir, shots);
        if (opts.only.includes('edge')) await edges(page, biome, dir, shots);
        if (opts.only.includes('cut')) await cutCheck(page, biome, opts.canary, problems, log);
        if (opts.only.includes('shadow')) await shadows(page, biome, opts.canary, problems, log, shots);
        if (opts.only.includes('slopes')) await slopes(page, biome, dir, shots, problems, log);
    }
    if (opts.canary && shadowCanary.tried && !shadowCanary.caught) problems.push('shadow: canary missed: a shadow camera near plane of 0.5 left no gap the check saw on any kind');
    log(`\npictures (${shots.length}) in ${dir}`);
    return problems;
}

/**
 * Every solid kind's shadow, read outward from its base on the side away from the light: each step's ground
 * against open ground as far from the light off to one side. A shadow may be short (a low dome under a high
 * light barely reaches past its own footprint), but it must start at the base: lit ground and then shadow
 * further out is a shadow drawn apart from its prop (three's default back faces in the shadow map did that).
 */
async function shadows(page, biome, canary, problems, log, shots) {
    const kinds = await page.evaluate(() => [...new Set(window.game.obstacleField.solids.map(s => s.kind))]);
    let caught = 0, longOnes = 0;
    // the cursor light right beside the prop and well away from it (a long shadow showed a gap the near one hid)
    for (const kind of kinds) for (const away of [40, 240]) {
        const pic = join(OUT, 'look', `${biome}-shadow-${kind}-${away}.png`);
        const r = await shadowOf(page, kind, pic, away);
        shots.push(pic);
        log(`  shadow ${kind}, light ${away} off: ${r.profile}  (${r.dark} of ${r.n} steps shaded${r.gap ? `, lit for ${r.gap} steps first` : ''})`);
        if (r.gap) problems.push(`${biome} shadow: a ${kind}'s shadow, lit from ${away} away, starts ${r.gap * 8} units from its base`);
        if (canary && r.dark >= 3) {
            longOnes++;
            // the shadow camera's near plane back at three's 0.5: its depth bias then reached tens of units
            await page.evaluate(() => { const sh = window.game.lighting.cursorLight.shadow; sh.userData = { near: sh.camera.near }; sh.camera.near = 0.5; sh.camera.updateProjectionMatrix(); });
            const c = await shadowOf(page, kind, null, away);
            await page.evaluate(() => { const sh = window.game.lighting.cursorLight.shadow; sh.camera.near = sh.userData.near; sh.camera.updateProjectionMatrix(); });
            log(`    canary (shadow camera near 0.5): ${c.profile}${c.gap ? `  lit for ${c.gap} steps first: caught` : ''}`);
            if (c.gap) caught++;
        }
    }
    shadowCanary.tried += longOnes;
    shadowCanary.caught += caught;
}

/**
 * A short shadow (a low prop, a light overhead) can't show a gap, so a canary is only expected to show on
 * some kinds and lights; the run as a whole must catch it at least once, or the check can't see a detached shadow at all.
 */
const shadowCanary = { tried: 0, caught: 0 };

/** One prop of `kind` alone (every other prop hidden), lit from its left on a plain ground; its shadow profile. */
async function shadowOf(page, kind, picture, away = 40) {
    const s = await page.evaluate(async (kind) => {
        const lab = window.__lab, look = lab.look, g = window.game, f = g.obstacleField;
        const s = f.solids.filter(o => o.kind === kind).sort((a, b) => Math.hypot(a.x - 2250, a.y - 2250) - Math.hypot(b.x - 2250, b.y - 2250))[0];
        const gm = g.groundMaterial;
        look.keptGround = { map: gm.map, normalMap: gm.normalMap, roughnessMap: gm.roughnessMap };
        gm.map = null; gm.normalMap = null; gm.roughnessMap = null; gm.needsUpdate = true;
        look.kept = [];
        look.parked = [];
        for (const m of g.obstacleView.group.children) {
            // a mesh culled to the view (userData.arcs) would show itself again when the view moves: its culler
            // is set aside while it is hidden, and for the kind pictured it is the culler's own copy that is blanked
            if (m.userData.kind !== kind) {
                m.visible = false;
                if (m.userData.arcs) { look.parked.push([m, m.userData.arcs]); delete m.userData.arcs; }
                continue;
            }
            const arcs = m.userData.arcs;
            look.kept.push([m, m.instanceMatrix.array.slice(), arcs ? arcs.matrices.slice() : null]);
            m.userData.items.forEach((it, i) => {
                if (it === s) return;
                m.instanceMatrix.array.fill(0, i * 16, i * 16 + 16);
                if (arcs) arcs.matrices.fill(0, i * 16, i * 16 + 16);
            });
            if (arcs) arcs.shown = ''; // packed again on the next frame, from the blanked copy
            m.instanceMatrix.needsUpdate = true;
        }
        await look.settle(s.x + 60, s.y + s.r + 170, 480, 60);
        return { x: s.x, y: s.y, r: s.r };
    }, kind);
    const D = s.r + away;
    const lx = s.x - D, ly = s.y;
    await lightAt(page, lx, ly, 12);
    if (picture) await page.screenshot({ path: picture });
    const read = await page.evaluate(({ s, lx, ly, D }) => {
        const look = window.__lab.look;
        // ground the prop itself hides from the camera can't be read (its boughs' snow read as lit ground)
        const { mask, w } = look.propMask();
        const hidden = (wx, wy) => {
            const p = look.groundPixel(wx, wy);
            for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (mask[(p.y + dy) * w + p.x + dx]) return true;
            return false;
        };
        window.game.gameLoop();
        const steps = [];
        for (let k = 0; k < 18; k++) {
            const far = D + s.r + 4 + k * 8;
            if (hidden(lx + far, ly)) { steps.push(2); continue; }
            const here = look.groundLuma(lx + far, ly);
            const open = look.groundLuma(lx, ly + far);
            // ground the light doesn't reach (past its cone) says nothing about the shadow
            if (open < 25) { steps.push(2); continue; }
            steps.push(here < open * 0.6 ? 1 : 0);
        }
        return steps;
    }, { s, lx, ly, D });
    await page.evaluate(() => {
        const g = window.game, look = window.__lab.look;
        Object.assign(g.groundMaterial, look.keptGround);
        g.groundMaterial.needsUpdate = true;
        for (const [m, arr, culled] of look.kept) {
            m.instanceMatrix.array.set(arr); m.instanceMatrix.needsUpdate = true;
            if (culled) { m.userData.arcs.matrices.set(culled); m.userData.arcs.shown = ''; }
        }
        for (const [m, arcs] of look.parked) { m.userData.arcs = arcs; arcs.shown = ''; }
        g.obstacleView.group.children.forEach(m => { m.visible = true; });
    });
    // lit steps seen before the first shaded one (steps hidden behind the prop, '?', count for neither)
    const first = read.indexOf(1);
    const gap = first > 0 ? read.slice(0, first).filter(v => v === 0).length : 0;
    return {
        profile: read.map(v => (v === 2 ? '?' : v ? '#' : '.')).join(''),
        dark: read.filter(v => v === 1).length,
        n: read.length,
        gap
    };
}

/**
 * The plains' swells: the open spot where the ground rises and falls most within a stride, with foes round
 * the player, pictured from the usual camera and from low down. Checks the ground drawn (a ray down onto the
 * ground mesh) against groundH, the height players, foes, shots and props are placed at, and the player's
 * body against its spot's height. A biome without swells is skipped.
 */
async function slopes(page, biome, dir, shots, problems, log) {
    const spot = await page.evaluate(async () => {
        const g = window.game;
        const groundH = (x, y) => g.groundHeight(x, y);
        let best = null;
        for (let x = 900; x < 3600; x += 60) for (let y = 900; y < 3600; y += 60) {
            if (g.obstacleField.solidAt(x, y, 120)) continue;
            let lo = Infinity, hi = -Infinity;
            for (let a = 0; a < 8; a++) { const h = groundH(x + Math.cos(a * 0.785) * 140, y + Math.sin(a * 0.785) * 140); lo = Math.min(lo, h); hi = Math.max(hi, h); }
            if (!best || hi - lo > best.rise) best = { x, y, rise: hi - lo };
        }
        if (!best || best.rise < 0.5) return null;
        // the ground drawn against groundH, on a grid round the spot: the ground mesh's own triangle under each
        // point (local x, y is field x, -y; height in z), read off by its barycentric weights
        const geo = g.groundMesh.geometry, P = geo.attributes.position.array, I = geo.index.array;
        const drawn = (x, z) => {
            const px = x, py = -z;
            for (let t = 0; t < I.length; t += 3) {
                const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
                const d = (P[b + 1] - P[c + 1]) * (P[a] - P[c]) + (P[c] - P[b]) * (P[a + 1] - P[c + 1]);
                const wa = ((P[b + 1] - P[c + 1]) * (px - P[c]) + (P[c] - P[b]) * (py - P[c + 1])) / d;
                const wb = ((P[c + 1] - P[a + 1]) * (px - P[c]) + (P[a] - P[c]) * (py - P[c + 1])) / d;
                const wc = 1 - wa - wb;
                if (wa >= -1e-6 && wb >= -1e-6 && wc >= -1e-6) return wa * P[a + 2] + wb * P[b + 2] + wc * P[c + 2];
            }
            return NaN;
        };
        let worst = 0;
        for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
            const x = best.x + i * 17.3, y = best.y + j * 17.3;
            const off = Math.abs(drawn(x, y) - groundH(x, y));
            worst = Number.isNaN(off) ? Infinity : Math.max(worst, off);
        }
        best.worst = worst;
        return best;
    });
    if (!spot) { log(`  slopes: none in ${biome}`); return; }
    await page.evaluate(async ({ x, y }) => {
        const lab = window.__lab, g = window.game;
        g.autoshootEnabled = false;
        lab.clearEnemies();
        await lab.look.settle(x, y, 520, 30);
        for (let i = 0; i < 10; i++) {
            const a = i * 0.628, r = 110 + (i % 3) * 45;
            g.enemySpawner.createEnemy(x + Math.cos(a) * r, y + Math.sin(a) * r, 'basic', 1);
        }
        await lab.step(40, () => lab.hold());
    }, spot);
    const feet = await page.evaluate(() => {
        const g = window.game, p = g.player;
        const px = p.x + p.width / 2, py = p.y + p.height / 2;
        return { body: p.visuals ? p.visuals.mesh.position.y : NaN, ground: g.groundHeight(px, py) };
    });
    log(`  slopes: rise ${spot.rise.toFixed(1)} within 140 at (${spot.x}, ${spot.y}); ground drawn off groundH by ${spot.worst.toFixed(2)} at most; player at ${feet.body.toFixed(2)} on ${feet.ground.toFixed(2)}`);
    if (!(spot.worst <= 1)) problems.push(`${biome} slopes: the ground drawn is ${spot.worst.toFixed(2)} off the height things stand at`);
    if (!(Math.abs(feet.body - feet.ground) <= 0.5)) problems.push(`${biome} slopes: the player stands at ${feet.body.toFixed(2)}, the ground there is ${feet.ground.toFixed(2)}`);
    await lightAt(page, spot.x + 60, spot.y - 40);
    let file = join(dir, `${biome}-slopes.png`);
    await page.screenshot({ path: file });
    shots.push(file);
    await page.evaluate(async () => {
        const lab = window.__lab, r = window.game.rendering;
        r.camPitch = 0.3; r.camDist = 360;
        await lab.step(40, () => lab.hold());
    });
    file = join(dir, `${biome}-slopes-low.png`);
    await page.screenshot({ path: file });
    shots.push(file);
    await page.evaluate(() => { window.__lab.clearEnemies(); window.game.autoshootEnabled = true; });
}
