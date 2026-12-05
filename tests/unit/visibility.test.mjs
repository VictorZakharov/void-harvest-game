// Fog of war in co-op (js/visibility.js): enemies show inside the cursor
// light or any teammate's light, each the size of its owner's Light Radius.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightSources, visibilityAt, visibilityRadius, VIS_FADE, TEAMMATE_AHEAD } from '../../js/visibility.js';

const player = (o) => ({ x: 0, y: 0, width: 20, height: 20, angle: 0, health: 100, lightRadiusBonus: 0, ...o });

test('alone, only the cursor light shows enemies', () => {
    const me = player({});
    const lights = lightSources([me], me, { x: 1000, z: 0 });
    assert.equal(lights.length, 1);
    assert.equal(lights[0].r, 540);
    assert.equal(visibilityAt(lights, 1000, 0), 1);
    assert.equal(visibilityAt(lights, 1000 + 540 - VIS_FADE / 2, 0), 0.5, 'half way through the fade band');
    assert.equal(visibilityAt(lights, 1000 + 541, 0), 0);
    assert.equal(visibilityAt(lights, 0, 0), 0, 'not around my own body');
});

test('online, an enemy in a teammate\'s light shows on my screen, sized by their Light Radius', () => {
    const me = player({});
    // Facing +z (angle π/2), with one Light Radius pick
    const mate = player({ x: 3000, y: 3000, angle: Math.PI / 2, lightRadiusBonus: 0.5, netRemote: true });
    const lights = lightSources([me, mate], me, { x: 0, z: 0 });
    assert.equal(lights.length, 2);
    const r = visibilityRadius(mate);
    assert.equal(r, 810);
    const ahead = 3010 + r * TEAMMATE_AHEAD;
    assert.ok(Math.abs(lights[1].x - 3010) < 1e-9 && Math.abs(lights[1].z - ahead) < 1e-9, 'ahead along their aim');
    assert.equal(visibilityAt(lights, 3010, 3010 + 300), 1, 'in front of them');
    assert.equal(visibilityAt(lights, 3010, ahead + r + 10), 0, 'past their light');
    // Canary: without the teammate's light the same enemy is hidden
    assert.equal(visibilityAt(lightSources([me], me, { x: 0, z: 0 }), 3010, 3310), 0);
});

test('a bled-out or dead teammate lights nothing; local P2 needs Personal Light', () => {
    const me = player({});
    const far = { x: 5000, y: 0 };
    assert.equal(lightSources([me, player({ ...far, netRemote: true, isBledOut: true })], me, null).length, 0);
    assert.equal(lightSources([me, player({ ...far, netRemote: true, health: 0 })], me, null).length, 0);
    assert.equal(lightSources([me, player({ ...far })], me, null).length, 0, 'local P2 without the skill');
    assert.equal(lightSources([me, player({ ...far, hasPersonalLight: true })], me, null).length, 1);
    assert.equal(lightSources([me, player({ ...far, netRemote: true, isDowned: true })], me, null).length, 1,
        'a downed teammate still holds their torch');
});

test("online, a teammate's light is where their cursor light shines once they have said where", () => {
    const me = player({});
    const mate = player({ x: 3000, y: 3000, angle: 0, netRemote: true, netLightAt: { x: 2400, z: 3600 } });
    const lights = lightSources([me, mate], me, { x: 0, z: 0 });
    assert.deepEqual(lights[1], { x: 2400, z: 3600, r: 540 });
    assert.equal(visibilityAt(lights, 2400, 3600), 1, 'under their cursor light');
    assert.equal(visibilityAt(lights, 3010 + 540 * TEAMMATE_AHEAD, 3010), 0, 'not ahead of their body any more');
    // A teammate who left lights nothing
    assert.equal(lightSources([me, { ...mate, netLeft: true }], me, null).length, 0);
});
