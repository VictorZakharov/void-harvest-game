#!/usr/bin/env node
// The lab: measures the game in its own headless, muted browser on the machine's real GPU, never the
// desktop app's browser or the owner's. `npm run lab -- <command> [options]`; tools/lab/AGENTS.md says more.
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { launch, openGame, parseScreen, lowerPriority } from './node/browser.mjs';
import { buildTree, buildMain, serve, OUT } from './node/sides.mjs';
import * as perf from './node/commands/perf.mjs';
import * as parts from './node/commands/parts.mjs';
import * as look from './node/commands/look.mjs';
import * as ground from './node/commands/ground.mjs';
import * as figures from './node/commands/figures.mjs';

const COMMANDS = { perf, look, ground, parts, figures };
const log = (s) => console.log(s);

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        biome: { type: 'string', default: 'neutral,snow,desert' },
        enemies: { type: 'string', default: '150,300,600' },
        wave: { type: 'string', default: '35' },
        skills: { type: 'string' },
        frames: { type: 'string' },
        rounds: { type: 'string' },
        seed: { type: 'string', default: '4242' },
        only: { type: 'string', default: 'overview,props,edge,cut,shadow,slopes' },
        scene: { type: 'string', default: 'stand,walk,horde600' },
        list: { type: 'boolean', default: false },
        parts: { type: 'string' },
        debug: { type: 'boolean', default: false },
        screen: { type: 'string' },
        quality: { type: 'string' },
        canary: { type: 'boolean', default: false },
        ab: { type: 'boolean', default: false },
        dump: { type: 'boolean', default: false },
        'no-build': { type: 'boolean', default: false },
        help: { type: 'boolean', default: false }
    }
});

const name = positionals[0];
if (!COMMANDS[name] || values.help) {
    log('npm run lab -- <command> [options]\n');
    for (const [n, c] of Object.entries(COMMANDS)) log(`  ${n.padEnd(6)} ${c.summary}`);
    if (COMMANDS[name]) log(`\n${COMMANDS[name].help}`);
    process.exit(COMMANDS[name] ? 0 : 1);
}

lowerPriority();
const opts = {
    biomes: values.biome.split(',').map(s => s.trim()).filter(Boolean),
    hordes: values.enemies.split(',').map(Number).filter(n => n > 0),
    wave: +values.wave,
    // the player's skills for the run, as Custom Game sets them: firerate:3,piercing:3
    skills: values.skills ? Object.fromEntries(values.skills.split(',').map(s => s.split(':')).map(([id, l]) => [id.trim(), +(l || 1)])) : null,
    frames: +(values.frames || (name === 'parts' ? 240 : 600)),
    rounds: +(values.rounds || (name === 'perf' ? 2 : name === 'parts' ? 3 : 1)),
    scenes: values.scene.split(',').map(s => s.trim()).filter(Boolean),
    list: values.list,
    parts: values.parts ? values.parts.split(',') : null,
    debug: values.debug,
    seed: +values.seed,
    only: values.only.split(','),
    canary: values.canary,
    dump: values.dump,
    screen: parseScreen(values.screen || (name === 'perf' ? '1920x1080@1' : name === 'figures' ? '1600x900@1' : '1280x720@1'))
};
opts.phases = ['stand', 'walk', ...opts.hordes.map(n => `horde${n}`)].concat(opts.canary ? ['canary'] : []);

const t0 = Date.now();
if (name === 'ground') {
    // no game to boot: a page of its own paints the textures (node/commands/ground.mjs)
    const problems = await ground.run(opts, log);
    log(`\nground took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    problems.forEach(p => log(`  FAILED: ${p}`));
    log(problems.length ? `\nPROBLEMS (${problems.length})` : 'no problems');
    process.exit(problems.length ? 1 : 0);
}
const sides = [];
const servers = [];
let browser;
let problems = [];
const sizeProblems = [];
try {
    const tree = values['no-build'] ? { name: 'this', dir: join(OUT, 'build-tree') } : buildTree(log);
    sides.push(tree);
    if (values.ab) sides.push(buildMain(log));
    // --quality low|high: the game's render quality (js/Quality.js) forced, as ?quality= does; unset, the game picks
    const quality = values.quality === 'low' || values.quality === 'high' ? values.quality : null;
    if (values.quality && !quality) throw new Error(`--quality ${values.quality}: low or high`);
    for (const s of sides) { const srv = await serve(s.dir); servers.push(srv); s.url = srv.url + (quality ? `?quality=${quality}` : ''); }
    browser = await launch();
    const pages = [];
    for (const s of sides) {
        const p = await openGame(browser, s.url, opts.screen);
        pages.push(p);
        log(`${s.name}: ${quality || 'game-picked'} quality, booted on ${p.gpu} at ${opts.screen.width}x${opts.screen.height}@${opts.screen.ratio} (window ${p.drawn.css}, canvas ${p.drawn.w}x${p.drawn.h}, scene target ${p.drawn.tw}x${p.drawn.th})`);
        // the game's box stops at 2400x1600 css px ($game-max-width/height) and its ratio at 2: a screen past them
        // draws no more pixels (a "16x" run at 7680x4320 was 4800x3200)
        const r = quality === 'low' ? 1 : Math.min(opts.screen.ratio, 2); // Low draws the scene at ratio 1
        const wantW = Math.round(Math.min(opts.screen.width, 2400) * r);
        if (Math.abs(p.drawn.tw - wantW) > 2) sizeProblems.push(`${s.name}: the scene is drawn at ${p.drawn.tw}x${p.drawn.th}, expected ${wantW} wide for ${opts.screen.width}x${opts.screen.height}@${opts.screen.ratio}`);
        else if (wantW < opts.screen.width * opts.screen.ratio) log(`  (the game's box caps the drawn size: ${p.drawn.tw}x${p.drawn.th} = ${(p.drawn.tw * p.drawn.th / 1e6).toFixed(1)} Mpx)`);
    }

    if (name === 'perf') {
        const rounds = [];
        for (let r = 0; r < opts.rounds; r++) {
            // interleaved, the order swapped each round: the machine's load drifts
            const order = sides.map((_, i) => i);
            if (r % 2) order.reverse();
            const round = [];
            for (const i of order) {
                log(`round ${r + 1}: ${sides[i].name}`);
                round[i] = await perf.runOnce(pages[i].page, opts);
            }
            rounds.push(round);
        }
        problems = perf.report(sides, perf.mergeAll(rounds, sides.length, opts), opts, log);
    } else if (name === 'parts') {
        if (sides.length > 1) log('parts: this tree only (--ab is for perf)');
        problems = await parts.run(pages[0].page, opts, log);
    } else if (name === 'look') {
        if (sides.length > 1) log('look: pictures of this tree only (--ab is for perf)');
        problems = await look.run(pages[0].page, opts, log);
    } else if (name === 'figures') {
        if (sides.length > 1) log('figures: pictures of this tree only');
        problems = await figures.run(pages[0].page, opts, log);
    }
    pages.forEach((p, i) => p.errors.forEach(e => problems.push(`${sides[i].name}: ${e}`)));
    problems.push(...sizeProblems);
} catch (e) {
    problems.push(e.stack || String(e));
} finally {
    if (browser) await Promise.race([browser.close(), new Promise(r => setTimeout(r, 5000))]);
    servers.forEach(s => s.close());
}

log(`\n${name} took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (problems.length) {
    log(`\nPROBLEMS (${problems.length}):`);
    problems.forEach(p => log(`  FAILED: ${p}`));
    process.exit(1);
}
log('no problems');
process.exit(0);
