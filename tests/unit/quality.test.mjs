// Render quality (js/Quality.js): which devices boot Low, the scene's pixel ratio, and the slow-frame watch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickQuality, sceneRatio, SlowWatch, WEAK_GPU } from '../../js/Quality.js';

const MALI = 'ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)';

test('weak GPUs boot Low, the rest High', () => {
    for (const gpu of [MALI, 'Mali-G52', 'PowerVR Rogue GE8320', 'Adreno (TM) 610', 'Adreno (TM) 506', 'Adreno (TM) 640'])
        assert.equal(pickQuality({ gpu }), 'low', gpu);
    for (const gpu of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Apple GPU',
        'Adreno (TM) 650', 'Adreno (TM) 740', 'Adreno (TM) 830', 'ANGLE (Intel, Intel(R) UHD Graphics 620, D3D11)', '', null])
        assert.equal(pickQuality({ gpu }), 'high', String(gpu));
});

test('?quality wins, then a slow run saved on this device, then the GPU', () => {
    assert.equal(pickQuality({ query: 'high', saved: 'low', gpu: MALI }), 'high');
    assert.equal(pickQuality({ query: 'low', gpu: 'Apple GPU' }), 'low');
    assert.equal(pickQuality({ saved: 'low', gpu: 'Apple GPU' }), 'low');
    assert.equal(pickQuality({ query: 'ultra', saved: 'nonsense', gpu: 'Apple GPU' }), 'high');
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

test('canary: a watch reading the mean, not the median, trips on hitches alone', () => {
    const times = [];
    for (let i = 0; i < 180; i++) times.push(i % 10 === 0 ? 500 : 16.7);
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    assert.ok(mean > 33, `mean ${mean.toFixed(1)} ms`);
    const w = new SlowWatch(180, 33);
    assert.equal(times.some((t) => w.frame(t)), false);
});

test('canary: the weak-GPU list is not just any GPU', () => {
    assert.equal(WEAK_GPU.test('Malibu Graphics'), false);
    assert.equal(WEAK_GPU.test('Adreno (TM) 650'), false);
});
