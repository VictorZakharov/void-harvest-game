// `lab perf`: frame time of a run, by phase and biome, on the real GPU (see tools/lab/AGENTS.md).
import { summarize, mergeRounds, line, versus } from '../stats.mjs';

export const summary = 'frame time by phase (standing, walking past props, a horde of enemies) per biome: CPU, GPU, draws, triangles, late compiles';

export const help = `lab perf [--biome neutral,snow,desert] [--enemies 150,300,600] [--wave 35] [--skills id:level,...] [--frames 600] [--rounds 2] [--seed 4242] [--canary] [--ab] [--screen 1920x1080@1]

Phases per biome, each frame stepped by the lab (1/144 s of game time) and timed whole, the GPU waited out:
  stand  the player still at the centre, no enemies
  walk   a square walked from the centre, past whatever stands near it
  hordeN N enemies (one phase per --enemies count) of --wave's mix and strength, on a ring round the
         player coming in, autoshoot firing; the game is 40 waves long, so 35 is its last minutes
--canary  a further phase of the largest horde with the scene drawn twice and 2 ms added to the update: the lab must
          see both (update +1.6 ms or more, GPU ×1.3 or more), or its timings can't be trusted
--skills  the player's skills, as Custom Game sets them (firerate:3,multishot:3,piercing:3,explosive:3): what
          the hordes cost with a build's shots and splashes
--ab      the same on origin/main, rounds interleaved in one browser`;

const WALK = ['d', 's', 'a', 'w'];

/** One phase on the page: returns its frames. */
async function phase(page, name, opts) {
    return page.evaluate(async ({ name, opts, WALK }) => {
        const lab = window.__lab;
        const g = window.game;
        lab.hold();
        const horde = name === 'canary' ? Math.max(...opts.hordes) : name.startsWith('horde') ? +name.slice(5) : 0;
        if (!horde) lab.clearEnemies();
        lab.place(2250, 2250);
        g.rendering.camYaw = 0;
        for (const k of WALK.concat(['w'])) g.input.keys[k] = false;
        let restore = null;
        if (name === 'canary') {
            const render3D = g.render3D.bind(g);
            const update = g.update.bind(g);
            g.render3D = (dt) => { render3D(dt); g.rendering.render ? g.rendering.render() : render3D(dt); };
            g.update = (dt) => { const t = lab.realNow(); while (lab.realNow() - t < 2) { /* busy */ } update(dt); };
            restore = () => { delete g.render3D; delete g.update; };
        }
        if (horde) { lab.clearEnemies(); g.wave = opts.wave; lab.spawnRing(horde, 500, 1400, opts.wave); }
        // settle: the camera onto the player, the enemies' first steps
        await lab.step(40, () => lab.hold());
        const side = Math.max(1, Math.floor(opts.frames / 4));
        const frames = await lab.step(opts.frames, (i) => {
            lab.hold();
            if (name === 'walk') {
                const key = WALK[Math.floor(i / side) % 4];
                for (const k of WALK) g.input.keys[k] = k === key;
            }
        });
        for (const k of WALK) g.input.keys[k] = false;
        if (restore) restore();
        return frames;
    }, { name, opts, WALK });
}

/** Runs every biome's phases once on one side's page. @returns {{[biome]: {[phase]: summary}}} */
export async function runOnce(page, opts) {
    const out = {};
    for (const biome of opts.biomes) {
        const run = await page.evaluate(({ biome, seed, skills }) => window.__lab.startRun(biome, seed, skills), { biome, seed: opts.seed, skills: opts.skills });
        out[biome] = { solids: run.solids, props: run.props };
        for (const name of opts.phases) out[biome][name] = summarize(await phase(page, name, opts));
    }
    return out;
}

/** Canary judgement: the lab's own timers must see what was added. */
export function canaryProblems(biome, s) {
    const out = [];
    const base = s[Object.keys(s).filter(k => k.startsWith('horde')).sort((a, b) => +b.slice(5) - +a.slice(5))[0]];
    if (!s.canary || !base) return out;
    if (!(s.canary.update - base.update >= 1.6)) {
        out.push(`${biome}: canary missed: 2 ms added to the update read +${(s.canary.update - base.update).toFixed(2)} ms`);
    }
    if (Number.isFinite(base.gpu) && !(s.canary.gpu >= base.gpu * 1.3)) {
        out.push(`${biome}: canary missed: the scene drawn twice read GPU ×${(s.canary.gpu / base.gpu).toFixed(2)}`);
    }
    return out;
}

export function report(sides, results, opts, log) {
    const problems = [];
    for (const biome of opts.biomes) {
        log(`\n${biome}${results[0][biome] ? ` (${results[0][biome].solids} solids on ${sides[0].name})` : ''}`);
        // each prop kind's triangles, heaviest first: where a scene's count comes from
        const props = results[0][biome] && results[0][biome].props;
        if (props && props.length) log(`  props on ${sides[0].name}: ${props.map(p => `${p.kind} ${(p.tris / 1000).toFixed(1)}k (${p.n}×${p.each})`).join(', ')}`);
        for (const name of opts.phases) {
            sides.forEach((s, i) => log(`  ${name.padEnd(9)} ${s.name.padEnd(12)} ${line(results[i][biome][name])}`));
            if (sides.length > 1) log(`  ${''.padEnd(9)} ${'this/main'.padEnd(12)} ${versus(results[0][biome][name], results[1][biome][name])}`);
            for (let i = 0; i < sides.length; i++) {
                const s = results[i][biome][name];
                if (s.compiled > 0 && name !== 'canary') problems.push(`${sides[i].name} ${biome} ${name}: ${s.compiled} shader programs compiled while timed (the warm-up missed them)`);
                if (!(s.p50 > 0)) problems.push(`${sides[i].name} ${biome} ${name}: frames read 0 ms`);
            }
        }
        if (opts.canary) for (let i = 0; i < sides.length; i++) problems.push(...canaryProblems(`${sides[i].name} ${biome}`, results[i][biome]));
    }
    return problems;
}

/** Merges rounds: results[round][side] → per side, each phase's median over rounds. */
export function mergeAll(rounds, sideCount, opts) {
    const out = [];
    for (let i = 0; i < sideCount; i++) {
        const side = {};
        for (const biome of opts.biomes) {
            side[biome] = { solids: rounds[0][i][biome].solids, props: rounds[0][i][biome].props };
            for (const name of opts.phases) side[biome][name] = mergeRounds(rounds.map(r => r[i][biome][name]));
        }
        out.push(side);
    }
    return out;
}
