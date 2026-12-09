// Render quality (js/Quality.js): what a device boots with, the scene's pixel ratio, and the slow-frame watch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickQuality, sceneRatio, readSetting, SlowWatch } from '../../js/Quality.js';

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

test('the watch trips once on frames that stay slow, never on hitches', () => {
    const w = new SlowWatch(180, 33);
    let trips = 0;
    // 60 fps with a 500 ms hitch every 10th frame: the median stays fast
    for (let i = 0; i < 1000; i++) trips += w.frame(i % 10 === 0 ? 500 : 16.7) ? 1 : 0;
    assert.equal(trips, 0);
    // the tablet's 66 ms frames: trips once the window is full of them, and only once
    for (let i = 0; i < 1000; i++) trips += w.frame(66) ? 1 : 0;
    assert.equal(trips, 1);
    assert.equal(w.tripped, true);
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
    const w = new SlowWatch(180, 33);
    assert.equal(times.some((t) => w.frame(t)), false);
});
