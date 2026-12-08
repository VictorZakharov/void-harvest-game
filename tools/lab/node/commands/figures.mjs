// `lab figures`: the player and one enemy of each kind, close up, in the same poses and light every time.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT } from '../sides.mjs';

export const summary = 'close-ups of the player and each enemy kind (standing, walking, walking away, kneeling, downed, falling) under a studio light, the game camera\'s view, and the guide\'s portraits';

export const help = `lab figures [--seed 4242] [--only front,walk,back,kneel,downed,death,game,icons] [--screen 1600x900@1]

Pictures go in tools/lab/out/figures/, one per figure and pose: <pose>-<figure>.png, figure = player, basic,
fast, tank, shooter, ice; pose = front (standing, facing the camera; frontclose: near, three-quarter, the joints; frontshoulder: the arms' join), walk1..walk4 (walking to the right, side
on, four phases of a stride; walkclose: mid-stride, near; walkshoulder: its arms' join), back (walking away, three-quarter from above), kneel (each kneeling to shoot, side
on, the camera at the ground's height), downed (the player lying downed), deathback1..3, deathside1..3, deathface1..3 (falling
on its back, side and face; deathbacktop and deathbacklow and the like: the lying corpse from above and from the ground's height), plus game.png (all walking toward the player,
the game's camera and light) and icon-<kind>.png (the guide's enemy portraits, UI3DRenderer).
The close-ups are lit by the game's own directional and hemisphere lights turned up (a studio key and fill:
the game's dark lets only the player's pool show), with the fog of war off, on the snow biome's plain ground
(no grass over the feet). The run is held: nothing moves but what the lab steps, nothing shoots, enemies keep
their place, overhead bars hidden.
Judge them with a reviewer who hasn't seen the code before calling a figure change done.`;

const KINDS = ['basic', 'fast', 'tank', 'shooter', 'ice'];
const FIGURES = ['player', ...KINDS];
const SPACING = 150;

async function install(page) {
    await page.evaluate(({ KINDS, SPACING }) => {
        const lab = window.__lab;
        if (lab.fig) return;
        const g = () => window.game;
        const fig = lab.fig = {};
        const style = document.createElement('style');
        style.textContent = '#ui-overlay, #status-message, #fps-counter, #minimap-container, #frozen-message { visibility: hidden !important; }';
        document.head.appendChild(style);

        fig.cam = null;
        fig.studio = true;
        fig.stage = () => {
            const game = g();
            game.autoshootEnabled = false;
            const p = game.player;
            fig.cx = p.x + p.width / 2;
            fig.cy = p.y + p.height / 2;
            const r = game.rendering;
            r.updateCamera = () => {
                if (!fig.cam) return;
                r.camera3D.position.set(fig.cam.x, fig.cam.y, fig.cam.z);
                r.camera3D.lookAt(fig.cam.tx, fig.cam.ty, fig.cam.tz);
            };
            // the fog of war off for close-ups: every enemy drawn
            const ir = game.instancedRenderer;
            const update = ir.update.bind(ir);
            ir.update = (enemies, dt, lights) => update(enemies, dt, fig.studio ? null : lights);
            const L = game.lighting;
            // the player faces the staged way, not its aim
            Object.defineProperty(p, 'angle', { configurable: true, get: () => fig.playerAngle ?? 0, set: () => {} });
            fig.lights = { hemi: [L.hemiLight.intensity, L.hemiLight.color.getHex(), L.hemiLight.groundColor.getHex()], dir: [L.dirLight.intensity, L.dirLight.position.clone()] };
        };

        /** Studio light (on) or the game's own (off): the same lights, so no shader program changes. */
        fig.light = (on) => {
            const L = g().lighting;
            fig.studio = on;
            if (on) {
                L.hemiLight.intensity = 1.1; L.hemiLight.color.setHex(0xdde6ff); L.hemiLight.groundColor.setHex(0x40382c);
                L.dirLight.intensity = 2.2;
            } else {
                L.hemiLight.intensity = fig.lights.hemi[0]; L.hemiLight.color.setHex(fig.lights.hemi[1]); L.hemiLight.groundColor.setHex(fig.lights.hemi[2]);
                L.dirLight.intensity = fig.lights.dir[0]; L.dirLight.position.copy(fig.lights.dir[1]);
            }
        };

        /** The player at `x` of the row, the kinds after it, `SPACING` apart along x. */
        fig.row = () => {
            const game = g();
            lab.clearEnemies();
            fig.enemies = KINDS.map((type, i) => {
                game.enemySpawner.createEnemy(fig.cx + SPACING * (i + 1) - 25, fig.cy - 25, type, 1);
                const e = game.enemies[game.enemies.length - 1];
                e.update = () => {};
                e.flashTime = 0;
                return e;
            });
            return [fig.cx, ...KINDS.map((_, i) => fig.cx + SPACING * (i + 1))];
        };

        /** Everyone faces `angle` (0: +x), moving at `speed` (0: standing). */
        fig.pose = (angle, speed) => {
            const game = g();
            for (const e of fig.enemies) {
                if (e.isDying) continue;
                e.angle = angle;
                e.vx = Math.cos(angle) * speed;
                e.vy = Math.sin(angle) * speed;
            }
            fig.playerAngle = angle;
            const k = game.input.keys;
            for (const key of ['w', 'a', 's', 'd']) k[key] = false;
            if (speed > 0) {
                const dx = Math.cos(angle), dy = Math.sin(angle);
                if (dx > 0.3) k.d = true; else if (dx < -0.3) k.a = true;
                if (dy > 0.3) k.s = true; else if (dy < -0.3) k.w = true;
            }
        };

        /** Before every frame: the player whole and in place, facing the pose's way; overlays hidden. */
        fig.each = () => {
            const game = g();
            lab.hold();
            // the player's figure laid down as when downed (its visuals only: the run goes on)
            if (fig.down) game.player.visuals.downAnimationProgress = 1;
            lab.place(fig.cx, fig.cy);
            game.player.angle = fig.playerAngle;
            game.scene.traverse((o) => {
                if (o.isSprite || (o.material && o.material.depthTest === false)) o.visible = false;
            });
        };

        fig.step = (n) => lab.step(n, fig.each);

        /** The key light from the camera's left and above, toward the figure at (x, z). */
        fig.key = (camX, camZ, x, z) => {
            const L = g().lighting;
            const dx = camX - x, dz = camZ - z, l = Math.hypot(dx, dz) || 1;
            // left of the camera's view: rotate the figure→camera direction by +60 degrees
            const a = Math.atan2(dz, dx) + Math.PI / 3;
            L.dirLight.position.set(x + Math.cos(a) * 600, 700, z + Math.sin(a) * 600);
            L.dirLight.target.position.set(x, 30, z);
            L.dirLight.target.updateMatrixWorld();
            void l;
        };
    }, { KINDS, SPACING });
}

const VIEWS = {
    front: { dx: 0, dy: 38, dz: 150, ty: 32 },
    walk: { dx: 0, dy: 34, dz: 150, ty: 30 },
    back: { dx: 70, dy: 110, dz: 130, ty: 28 },
    death: { dx: 0, dy: 60, dz: 150, ty: 12 },
    kneel: { dx: 0, dy: 9, dz: 150, ty: 16 }, // at the ground's height: contacts read true
    close: { dx: 45, dy: 45, dz: 75, ty: 30 }, // three-quarter and near: how the joints meet
    shoulder: { dx: 28, dy: 62, dz: 34, ty: 46 }, // the upper body near, from the front-right and a little above: the arms' join
    top: { dx: 0, dy: 170, dz: 25, ty: 0 } // from above: what lies flat shows its whole length
};

/** One picture per figure: the camera in front of each, the frame's middle cut out. */
async function closeups(page, dir, pose, view, xs, cy, shots, clip) {
    for (let i = 0; i < FIGURES.length; i++) {
        const x = xs[i];
        await page.evaluate(({ c, x, cy }) => {
            const fig = window.__lab.fig;
            fig.cam = { x: x + c.dx, y: c.dy, z: cy + c.dz, tx: x, ty: c.ty, tz: cy };
            fig.key(fig.cam.x, fig.cam.z, x, cy);
            return fig.step(1);
        }, { c: view, x, cy });
        const file = join(dir, `${pose}-${FIGURES[i]}.png`);
        await page.screenshot({ path: file, clip });
        shots.push(file);
    }
}

export async function run(page, opts, log) {
    await install(page);
    const dir = join(OUT, 'figures');
    mkdirSync(dir, { recursive: true });
    const problems = [];
    const shots = [];
    const only = new Set(opts.only.includes('overview') ? ['front', 'walk', 'back', 'kneel', 'downed', 'death', 'game', 'icons'] : opts.only);
    const { width, height } = opts.screen;
    const clip = { x: Math.round(width / 2 - height * 0.32), y: Math.round(height * 0.12), width: Math.round(height * 0.64), height: Math.round(height * 0.8) };
    await page.evaluate(({ seed }) => window.__lab.startRun('snow', seed), { seed: opts.seed });
    const xs = await page.evaluate(() => { window.__lab.fig.stage(); window.__lab.fig.light(true); return window.__lab.fig.row(); });
    const cy = await page.evaluate(() => window.__lab.fig.cy);
    const staged = await page.evaluate(() => window.game.enemies.length);
    if (staged !== KINDS.length) problems.push(`staged ${staged} enemies, not one of each of the ${KINDS.length} kinds`);
    const step = (n) => page.evaluate((n) => window.__lab.fig.step(n), n);

    if (only.has('front')) {
        await page.evaluate(() => window.__lab.fig.pose(Math.PI / 2, 0)); // facing +z, the camera
        await step(60);
        await closeups(page, dir, 'front', VIEWS.front, xs, cy, shots, clip);
        await closeups(page, dir, 'frontclose', VIEWS.close, xs, cy, shots, clip);
        await closeups(page, dir, 'frontshoulder', VIEWS.shoulder, xs, cy, shots, clip);
    }
    if (only.has('walk')) {
        await page.evaluate(() => window.__lab.fig.pose(0, 1.5)); // walking right, seen side on
        await step(60);
        for (let i = 1; i <= 4; i++) {
            await step(10);
            await closeups(page, dir, `walk${i}`, VIEWS.walk, xs, cy, shots, clip);
            if (i === 2) await closeups(page, dir, 'walkclose', VIEWS.close, xs, cy, shots, clip);
            if (i === 2) await closeups(page, dir, 'walkshoulder', VIEWS.shoulder, xs, cy, shots, clip);
        }
    }
    if (only.has('back')) {
        await page.evaluate(() => window.__lab.fig.pose(-Math.PI / 2 - 0.5, 1.5)); // walking away, three-quarter
        await step(40);
        await closeups(page, dir, 'back', VIEWS.back, xs, cy, shots, clip);
    }
    if (only.has('kneel')) {
        await page.evaluate(() => { window.__lab.fig.pose(0, 0); for (const e of window.__lab.fig.enemies) e.isKneeling = true; });
        await step(60);
        await closeups(page, dir, 'kneel', VIEWS.kneel, xs, cy, shots, clip);
        await page.evaluate(() => { for (const e of window.__lab.fig.enemies) e.isKneeling = false; });
    }
    if (only.has('downed')) {
        await page.evaluate(() => { window.__lab.fig.pose(Math.PI / 2, 0); window.__lab.fig.down = true; });
        await step(30);
        const c = VIEWS.death;
        await page.evaluate(({ c, x, cy }) => {
            const fig = window.__lab.fig;
            fig.cam = { x: x + 60, y: c.dy + 20, z: cy + c.dz, tx: x, ty: c.ty, tz: cy };
            fig.key(fig.cam.x, fig.cam.z, x, cy);
            return fig.step(1);
        }, { c, x: xs[0], cy });
        const file = join(dir, 'downed-player.png');
        await page.screenshot({ path: file, clip });
        shots.push(file);
        // standing again at once: the next pictures must not catch it getting up
        await page.evaluate(() => { window.__lab.fig.down = false; window.game.player.visuals.downAnimationProgress = 0; });
        await step(30);
    }
    if (only.has('game')) {
        await page.evaluate(() => { window.__lab.fig.light(false); window.__lab.fig.pose(Math.PI, 1.5); });
        const mid = (xs[0] + xs[xs.length - 1]) / 2;
        await page.evaluate(({ mid, cy, x0 }) => {
            const pitch = Math.PI / 4, dist = 500;
            window.__lab.fig.cam = { x: x0, y: dist * Math.sin(pitch), z: cy + dist * Math.cos(pitch), tx: x0, ty: 10, tz: cy };
            void mid;
        }, { mid, cy, x0: xs[0] + 150 });
        await step(40);
        const file = join(dir, 'game.png');
        await page.screenshot({ path: file });
        shots.push(file);
        await page.evaluate(() => window.__lab.fig.light(true));
    }
    if (only.has('death')) {
        // three ways to fall: on its back (the game's usual: away from what it faced), on its side, on its face
        const FALLS = { back: [0, -1, 0], side: [Math.PI / 2, 1, 0], face: [0, 1, 0] };
        for (const [kind, [angle, fx, fz]] of Object.entries(FALLS)) {
            await page.evaluate(() => window.__lab.fig.row());
            await page.evaluate(({ angle, fx, fz }) => {
                window.__lab.fig.pose(angle, 0);
                for (const e of window.__lab.fig.enemies) { e.startDeath(); e.fallDirX = fx; e.fallDirZ = fz; }
            }, { angle, fx, fz });
            // a step is a whole frame: the fall (ENEMY_DEATH_FALL_FRAMES ticks) is over in a few
            for (const [i, n] of [[1, 2], [2, 3], [3, 40]]) {
                await step(n);
                await closeups(page, dir, `death${kind}${i}`, VIEWS.death, xs, cy, shots, clip);
            }
            await closeups(page, dir, `death${kind}top`, VIEWS.top, xs, cy, shots, clip);
            await closeups(page, dir, `death${kind}low`, VIEWS.kneel, xs, cy, shots, clip);
        }
    }
    if (only.has('icons')) {
        // the guide's portraits: open it and keep each <img>'s picture
        const icons = await page.evaluate(() => {
            window.game.ui.showGuide();
            const out = {};
            document.querySelectorAll('img[data-enemy-model]').forEach(img => { out[img.dataset.enemyModel] = img.src; });
            return out;
        });
        for (const kind of KINDS) {
            if (!icons[kind]) { problems.push(`no guide portrait for ${kind}`); continue; }
            const file = join(dir, `icon-${kind}.png`);
            writeFileSync(file, Buffer.from(icons[kind].split(',')[1], 'base64'));
            shots.push(file);
        }
    }
    log(`pictures (${shots.length}) in ${dir}`);
    return problems;
}
