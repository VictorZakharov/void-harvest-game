// The camera's follow (js/systems/CameraSystem.js easeShare): a hero walking at a steady speed stays put on the
// screen at any frame rate, even frames of mixed length (a tablet at 39 fps on a 60 Hz screen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { easeShare } from '../../js/systems/CameraSystem.js';

const SPEED = 0.36; // world px a ms, about the hero's walk

/** Walks the hero through `frames` (ms each); returns how far it sits from the camera after each frame. */
function trail(frames, share) {
    let hero = 0, cam = 0;
    const out = [];
    for (const dt of frames) {
        hero += SPEED * dt; // the game steps by the frame's time
        cam += (hero - cam) * share(dt);
        out.push(hero - cam);
    }
    return out.slice(200); // past the ease-in
}
const spread = (a) => Math.max(...a) - Math.min(...a);
const newEase = (dt) => easeShare(0.1, dt);
const oldEase = () => 0.1; // a fixed share a frame, as before

// 39 fps on a 60 Hz screen: frames held one refresh or two, about 1:2
const REFRESH = 1000 / 60;
const tablet = Array.from({ length: 600 }, (_, i) => (i % 3 === 0 ? REFRESH : 2 * REFRESH));

test('at 144 fps the follow is what it was: 10% of the gap a frame', () => {
    assert.ok(Math.abs(easeShare(0.1, 1000 / 144) - 0.1) < 1e-12);
    assert.equal(easeShare(0.1, 0), 0);
    assert.ok(Math.abs(easeShare(0.1, 2000 / 144) - 0.19) < 1e-12); // two ticks' worth
    assert.equal(easeShare(0.1, 5000), easeShare(0.1, 100)); // a hidden tab's return is held to 100 ms
});

test('a hero walking through uneven frames stays within a pixel of one spot on screen', () => {
    const offsets = trail(tablet, newEase);
    assert.ok(spread(offsets) < 1, `moves ${spread(offsets).toFixed(2)} px on screen`);
});

test('canary: a fixed share a frame makes the hero jump about the screen at the same frames', () => {
    const offsets = trail(tablet, oldEase);
    assert.ok(spread(offsets) > 3, `moves ${spread(offsets).toFixed(2)} px on screen`);
});
