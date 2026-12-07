// `lab ground`: how long each biome's ground texture takes to paint on the page's main thread, this tree
// against origin/main, in one headless browser, interleaved. The game paints it in one go (the normal and
// roughness pass after it is sliced), so its time is one task's stall where it is made.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, OUT, serve } from '../sides.mjs';
import { launch } from '../browser.mjs';
import { quantile } from '../stats.mjs';

export const summary = 'ground texture paint time per biome, this tree vs main';
export const help = `npm run lab -- ground [--biome neutral,snow,desert] [--rounds 15] [--canary] [--dump]
--dump saves this tree's finished colour and normal maps as PNGs instead of timing.
Paints each biome's ground canvas (TextureGenerator.generateGroundCanvas) --rounds times per side,
interleaved, and prints the median and slowest ms, and the longest single step of this tree's paint
(the game paints in steps in the menu's idle time). --canary adds a side whose paint waits 30 ms more,
which the comparison must show.`;

const PAGE = `<!DOCTYPE html><html><head><script type="importmap">
{ "imports": { "three": "/node_modules/three/build/three.module.js" } }
</script></head><body><script type="module">
import { TextureGenerator as Tree } from '/js/texture-generator.js';
import { TextureGenerator as Main } from './main-texture-generator.js';
const busy = (ms) => { const t = performance.now(); while (performance.now() - t < ms); };
const sides = { this: Tree, main: Main, canary: { generateGroundCanvas: (b) => { busy(30); return Tree.generateGroundCanvas(b); } } };
window.paint = (side, biome) => {
    const t = performance.now();
    const c = sides[side].generateGroundCanvas(biome);
    c.getContext('2d').getImageData(0, 0, 1, 1); // the paint finished, not just queued
    return performance.now() - t;
};
// the longest single step of this tree's stepped paint (the idle slices' share; main paints in one go)
window.longestStep = (biome) => {
    const steps = Tree.paintGround(biome);
    const all = []; let r;
    do { const t = performance.now(); r = steps.next(); all.push(performance.now() - t); } while (!r.done);
    window.lastSteps = all.map(v => v.toFixed(1)).join(' ');
    return Math.max(...all);
};
// this tree's finished maps as PNG data URLs (colour, normal), for --dump
window.maps = (biome) => {
    const m = Tree.generateGroundMaps(biome);
    return { map: m.map.image.toDataURL(), normal: m.normalMap.image.toDataURL() };
};
window.ready = true;
</script></body></html>`;

export async function run(opts, log) {
    const dir = join(OUT, 'ground');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), PAGE);
    writeFileSync(join(dir, 'main-texture-generator.js'), execFileSync('git', ['show', 'origin/main:js/texture-generator.js'], { cwd: ROOT }));
    const srv = await serve(ROOT);
    const browser = await launch();
    const problems = [];
    try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(`${srv.url}tools/lab/out/ground/index.html`);
        await page.waitForFunction(() => window.ready, null, { timeout: 30000 }).catch(() => problems.push(`the page never loaded: ${errors.join(' | ')}`));
        if (problems.length) return problems;
        if (opts.dump) {
            for (const biome of opts.biomes) {
                const m = await page.evaluate((b) => window.maps(b), biome);
                for (const [k, url] of Object.entries(m)) writeFileSync(join(dir, `${biome}-${k}.png`), Buffer.from(url.split(',')[1], 'base64'));
            }
            log(`maps in ${dir} (<biome>-map.png, <biome>-normal.png)`);
            return problems;
        }
        const sides = ['this', 'main'].concat(opts.canary ? ['canary'] : []);
        const rounds = Math.max(opts.rounds, 5);
        log(`ground: ${rounds} paints a side and biome, interleaved (ms on the main thread)`);
        for (const biome of opts.biomes) {
            const times = Object.fromEntries(sides.map(s => [s, []]));
            for (let r = 0; r < rounds; r++) {
                const order = r % 2 ? [...sides].reverse() : sides;
                for (const s of order) times[s].push(await page.evaluate(([s, b]) => window.paint(s, b), [s, biome]));
            }
            const row = (s) => `${s} p50 ${quantile(times[s], 0.5).toFixed(1)}, max ${Math.max(...times[s]).toFixed(1)}`;
            log(`  ${biome.padEnd(8)} ${sides.map(row).join('  |  ')}`);
            const steps = [];
            for (let r = 0; r < rounds; r++) steps.push(await page.evaluate((b) => window.longestStep(b), biome));
            log(`  ${''.padEnd(8)} steps of the last: ${await page.evaluate(() => window.lastSteps)}`);
            log(`  ${''.padEnd(8)} this, its longest step (what one idle slice holds the page): p50 ${quantile(steps, 0.5).toFixed(1)}, max ${Math.max(...steps).toFixed(1)}`);
            if (opts.canary && quantile(times.canary, 0.5) - quantile(times.this, 0.5) < 20) {
                problems.push(`ground canary (30 ms added) read only +${(quantile(times.canary, 0.5) - quantile(times.this, 0.5)).toFixed(1)} ms in ${biome}`);
            }
        }
        errors.forEach(e => problems.push(`page error: ${e}`));
    } finally {
        await Promise.race([browser.close(), new Promise(r => setTimeout(r, 5000))]);
        srv.close();
    }
    return problems;
}
