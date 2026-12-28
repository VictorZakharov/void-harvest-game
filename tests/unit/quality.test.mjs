// Render quality (js/Quality.js): what a device boots with, the scene's pixel ratio, and the slow-frame watch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickQuality, sceneRatio, readSetting, SlowWatch, probeSlow, PROBE_FRAMES } from '../../js/Quality.js';

test('every device boots High until its frames have been slow', () => {
    assert.equal(pickQuality(), 'high');
    assert.equal(pickQuality({ query: null, saved: null }), 'high');
    // nothing about the device decides it: no GPU name is read
    assert.equal(pickQuality({ gpu: 'ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)' }), 'high');
});

test('a High or Low setting wins over what Auto found; ?quality over both', () => {
    assert.equal(pickQuality({ setting: 'high', saved: 'low' }), 'high');
    assert.equal(pickQuality({ setting: 'low' }), 'low');
    assert.equal(pickQuality({ setting: 'auto', saved: 'low' }), 'low');
    assert.equal(pickQuality({ setting: 'auto' }), 'high');
    assert.equal(pickQuality({ query: 'high', setting: 'low', saved: 'low' }), 'high');
    assert.equal(pickQuality({ query: 'low', setting: 'high' }), 'low');
    assert.equal(pickQuality({ query: 'ultra', setting: 'nonsense', saved: 'nonsense' }), 'high');
});

test('a stored setting reads back as Auto unless it is High or Low', () => {
    assert.equal(readSetting('high'), 'high');
    assert.equal(readSetting('low'), 'low');
    for (const v of [null, undefined, '', 'auto', 'ultra', 'LOW']) assert.equal(readSetting(v), 'auto', String(v));
});

test('the scene draws at the screen\'s ratio (up to 2) on High, at 1 on Low', () => {
    assert.equal(sceneRatio('high', 1.75), 1.75);
    assert.equal(sceneRatio('high', 3), 2);
    assert.equal(sceneRatio('high', undefined), 1);
    assert.equal(sceneRatio('low', 1.75), 1);
    assert.equal(sceneRatio('low', 3), 1);
});

/** Feeds the watch frames of `ms` until it trips. @returns {{frames: number, seconds: number}|null} null: never in `most` */
function tripAfter(w, ms, most = 2000) {
    for (let i = 1; i <= most; i++) if (w.frame(ms)) return { frames: i, seconds: i * ms / 1000 };
    return null;
}

test('the watch trips once on frames that stay slow, never on hitches', () => {
    const w = new SlowWatch();
    let trips = 0;
    // 60 fps with a 500 ms hitch every 10th frame: most frames are fast
    for (let i = 0; i < 1000; i++) trips += w.frame(i % 10 === 0 ? 500 : 16.7) ? 1 : 0;
    assert.equal(trips, 0);
    // the tablet's 66 ms frames: trips, and only once
    for (let i = 0; i < 1000; i++) trips += w.frame(66) ? 1 : 0;
    assert.equal(trips, 1);
    assert.equal(w.tripped, true);
});

test('clearly slow frames trip it in 4 seconds however few they are; frames just under 30 fps in 6', () => {
    for (const ms of [70, 107, 150, 200]) {
        const t = tripAfter(new SlowWatch(), ms);
        assert.ok(t && t.seconds >= 3.9 && t.seconds <= 4.3, `${ms} ms: ${JSON.stringify(t)}`);
    }
    const t = tripAfter(new SlowWatch(), 40);
    assert.ok(t && t.seconds >= 5.9 && t.seconds <= 6.2, `40 ms: ${JSON.stringify(t)}`);
    // over 30 fps never does
    for (const ms of [6.9, 16.7, 32.9]) assert.equal(tripAfter(new SlowWatch(), ms), null, `${ms} ms`);
    // canary: the 180-frame window it was takes 27 s at the weak phone's 150 ms
    assert.ok(180 * 0.15 > 4 * tripAfter(new SlowWatch(), 150).seconds);
});

test('after a fast stretch slow frames still trip it soon, and a short burst of them does not', () => {
    const w = new SlowWatch();
    for (let i = 0; i < 2000; i++) w.frame(6.9);
    for (let i = 0; i < 42; i++) assert.equal(w.frame(60), false, 'another program holding it up for 2.5 s');
    for (let i = 0; i < 2000; i++) assert.equal(w.frame(6.9), false);
    const t = tripAfter(w, 150);
    assert.ok(t && t.seconds <= 4.3, JSON.stringify(t));
    // a few long stalls in a row fill 4 s by themselves: too few frames to judge
    const stalls = new SlowWatch();
    for (let i = 0; i < 100; i++) stalls.frame(16.7);
    for (let i = 0; i < 6; i++) assert.equal(stalls.frame(800), false);
});

test('the check behind the loading screen: slow only when every frame is, and one fast frame ends it', async () => {
    const probe = async (times) => {
        let drawn = 0;
        const slow = await probeSlow(async () => times[drawn++]);
        return { slow, drawn };
    };
    assert.deepEqual(await probe([90, 80, 85, 90, 80]), { slow: true, drawn: PROBE_FRAMES });
    assert.deepEqual(await probe([4]), { slow: false, drawn: 1 });
    assert.deepEqual(await probe([400, 5]), { slow: false, drawn: 2 }, 'a compile in the first frame');
    assert.deepEqual(await probe([90, 90, null]), { slow: false, drawn: 3 }, 'the run was left');
});

test('canary: a High setting ignored would leave a slow device stuck on Low', () => {
    const ignoringSetting = ({ saved }) => (saved === 'low' ? 'low' : 'high');
    assert.notEqual(ignoringSetting({ setting: 'high', saved: 'low' }), pickQuality({ setting: 'high', saved: 'low' }));
});

test('canary: a watch reading the mean, not the median, trips on hitches alone', () => {
    const times = [];
    for (let i = 0; i < 180; i++) times.push(i % 10 === 0 ? 500 : 16.7);
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    assert.ok(mean > 33, `mean ${mean.toFixed(1)} ms`);
    const w = new SlowWatch();
    assert.equal(times.some((t) => w.frame(t)), false);
});
