// Autoshoot's targeting (js/systems/TargetingSystem.js): an enemy is a
// target once the player's bullets reach its body. Shooters and ice
// enemies stop to fire at SHOOTER_STOP_RANGE, measured corner to corner,
// and hold still through aim, burst and cooldown; measured centre to
// centre against the bare range, they stood a few units out of it, and
// in a fight full of them nobody's autoshoot fired. And autoshoot fires
// at what the screen shows: an enemy in any light enemies are drawn in,
// a teammate's included.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TargetingSystem } from '../../js/systems/TargetingSystem.js';
import { lightSources } from '../../js/visibility.js';
import { SHOOTER_STOP_RANGE, BULLET_BASE_RANGE, PLAYER_GUN_OFFSET, PLAYER_SIZE } from '../../js/constants.js';

const PLAYER_BOX = PLAYER_SIZE * 2 + 8; // Player.js
const ENEMY_SIZES = [28, 32, 40];       // Enemy.js, by type

/** A light over everything (or none at all). */
const ALL = () => [{ x: 0, z: 0, r: 1e9 }];
const NONE = () => [];

/** Every enemy is a candidate (the spatial hash's box is checked on its own below). */
const system = (enemies, lights = ALL) => {
    const queries = [];
    const hash = { query: (x, y, w, h) => { queries.push({ x, y, w, h }); return enemies; } };
    return { sys: new TargetingSystem(hash, lights), queries };
};
const player = () => ({ x: 1000, y: 1000, width: PLAYER_BOX, height: PLAYER_BOX, range: BULLET_BASE_RANGE });
const enemy = (x, y, size = 32) => ({ x, y, width: size, height: size, health: 100 });

test('a shooter standing to fire, anywhere it stops, is a target', () => {
    for (const size of ENEMY_SIZES) {
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 16) {
            const p = player();
            // Where its AI stops (corner to corner), then the player backs off a little while it fires
            const back = 20;
            const e = enemy(p.x + Math.cos(a) * (SHOOTER_STOP_RANGE + back), p.y + Math.sin(a) * (SHOOTER_STOP_RANGE + back), size);
            const { sys } = system([e]);
            assert.equal(sys.findTarget(p), e, `size ${size} at ${a.toFixed(2)} rad`);
        }
    }
});

test('canary: centre to centre against the bare range, a stopped shooter is out of it', () => {
    const p = player();
    const e = enemy(p.x + SHOOTER_STOP_RANGE + 3, p.y + 1); // the probe's 301-305
    const pc = { x: p.x + p.width / 2, y: p.y + p.height / 2 };
    const ec = { x: e.x + e.width / 2, y: e.y + e.height / 2 };
    assert.ok(Math.hypot(ec.x - pc.x, ec.y - pc.y) > p.range, 'the old check missed it');
    assert.equal(system([e]).sys.findTarget(p), e, 'the new one takes it');
});

test('out of the bullets\' reach, or unlit, or dead: no target; the nearest of several', () => {
    const p = player();
    const reach = p.range + PLAYER_GUN_OFFSET;
    const cx = p.x + p.width / 2;
    // Its near edge just past the reach
    const far = enemy(cx + reach + 1, p.y + p.height / 2 - 16);
    assert.equal(system([far]).sys.findTarget(p), null);
    const near = enemy(p.x + 100, p.y);
    const mid = enemy(p.x + 200, p.y);
    assert.equal(system([mid, near, far]).sys.findTarget(p), near);
    assert.equal(system([near], NONE).sys.findTarget(p), null, 'unlit');
    assert.equal(system([{ ...near, health: 0 }]).sys.findTarget(p), null, 'dead');
    assert.equal(system([{ ...near, isDummy: true }]).sys.findTarget(p), null, 'a training dummy');
});

test('the spatial hash is asked for a box that holds every enemy in reach', () => {
    const p = player();
    const { sys, queries } = system([]);
    sys.findTarget(p);
    const q = queries[0];
    const reach = p.range + PLAYER_GUN_OFFSET + Math.max(...ENEMY_SIZES);
    assert.ok(q.x <= p.x - reach && q.y <= p.y - reach, 'reaches far enough left and up');
    assert.ok(q.x + q.w >= p.x + p.width + reach && q.y + q.h >= p.y + p.height + reach, 'and right and down');
});

test('online: an enemy beside the guest, lit by the host\'s light, is the one it fires at', () => {
    const guest = { ...player(), netSeat: 1 };
    const host = { ...player(), x: guest.x + 200, y: guest.y, netRemote: true, netLightAt: { x: guest.x + 100, z: guest.y }, angle: 0 };
    // The guest's own cursor light shines well off to its left (its mouse rests there)
    const cursor = { x: guest.x - 700, z: guest.y };
    const lights = () => lightSources([guest, host], guest, cursor);
    const beside = enemy(guest.x + 90, guest.y);    // shown by the host's light only
    const farther = enemy(guest.x - 250, guest.y);  // in the guest's own light
    assert.equal(system([farther, beside], lights).sys.findTarget(guest), beside);
    // Canary: with only its own cursor light counted, it fired at the farther one
    assert.equal(system([farther, beside], () => lightSources([guest], guest, cursor)).sys.findTarget(guest), farther);
    // Nothing in any light: nothing to fire at
    assert.equal(system([beside], () => lightSources([guest], guest, cursor)).sys.findTarget(guest), null);
});
