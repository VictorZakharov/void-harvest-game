import * as THREE from 'three';

// Canvases drawn here only feed WebGL textures: on the CPU (willReadFrequently)
// the browser never puts them on the GPU, whose page-drawing pipelines took
// 110-140 ms each to compile and stalled the run's start (the readback waited).
const CPU_CANVAS = { willReadFrequently: true };

/** Ground map sets by biome (TextureGenerator.generateGroundMaps). */
const groundMapCache = new Map();
/** Ground map builds under way (TextureGenerator._groundSteps). */
const groundMapSteps = new Map();
/** Rows of the 512-px normal/roughness pass per idle slice (~1-2 ms). */
const GROUND_ROWS_PER_STEP = 64;

/**
 * Smooth value noise over a `size`-px tile, `cells` lattice cells across, wrapping at its edges so the tile
 * repeats without a seam: the whole field at once, its weights per column and row worked out once (a call
 * per pixel through closures cost tens of ms a tile). @returns {Float32Array} size*size values, 0..1
 */
function tileField(size, cells) {
    const g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = Math.random();
    const i0 = new Int32Array(size), i1 = new Int32Array(size), w = new Float32Array(size);
    for (let x = 0; x < size; x++) {
        const f = (x / size) * cells, i = Math.floor(f), t = f - i;
        i0[x] = i % cells; i1[x] = (i + 1) % cells; w[x] = t * t * (3 - 2 * t);
    }
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
        const r0 = i0[y] * cells, r1 = i1[y] * cells, ty = w[y];
        for (let x = 0; x < size; x++) {
            const a = g[r0 + i0[x]], b = g[r0 + i1[x]], c = g[r1 + i0[x]], d = g[r1 + i1[x]], tx = w[x];
            const top = a + (b - a) * tx, bot = c + (d - c) * tx;
            out[y * size + x] = top + (bot - top) * ty;
        }
    }
    return out;
}

/** Fills the tile between colours `low` and `high` ([r, g, b], 0..255) by `t` per pixel (0..1). */
function fillBetween(ctx, size, low, high, t) {
    const img = ctx.getImageData(0, 0, size, size), d = img.data;
    const dr = high[0] - low[0], dg = high[1] - low[1], db = high[2] - low[2];
    for (let i = 0, k = 0; i < t.length; i++, k += 4) {
        const v = t[i] < 0 ? 0 : t[i] > 1 ? 1 : t[i];
        d[k] = low[0] + dr * v; d[k + 1] = low[1] + dg * v; d[k + 2] = low[2] + db * v; d[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
}

/**
 * Strokes `count` short lines, drawn by `line()` -> [x, y, dx, dy], in `styles` (each a {color, width}),
 * one path a style (a stroke a line cost tens of ms), each line again across any tile edge it crosses so
 * the tile repeats without a seam. A generator: it yields after every `STROKES_PER_STEP` lines, so idle
 * slices can share the work.
 */
const STROKES_PER_STEP = 700;
function* strokes(ctx, size, count, styles, line) {
    ctx.lineCap = 'round';
    for (let start = 0; start < count; start += STROKES_PER_STEP) {
        const paths = styles.map(() => new Path2D());
        for (let i = start; i < Math.min(count, start + STROKES_PER_STEP); i++) {
            const [x, y, dx, dy] = line();
            const p = paths[i % styles.length];
            for (const ox of [-size, 0, size]) {
                for (const oy of [-size, 0, size]) {
                    const ax = x + ox, ay = y + oy, bx = ax + dx, by = ay + dy;
                    if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > size || Math.max(ay, by) < 0 || Math.min(ay, by) > size) continue;
                    p.moveTo(ax, ay);
                    p.lineTo(bx, by);
                }
            }
        }
        styles.forEach((st, i) => { ctx.strokeStyle = st.color; ctx.lineWidth = st.width; ctx.stroke(paths[i]); });
        ctx.getImageData(0, 0, 1, 1); // draw this batch now: canvas defers strokes to the next read, which then held them all
        yield;
    }
}

export class TextureGenerator {
    static generateDust() {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256; // Square for cloud
        const ctx = canvas.getContext('2d', CPU_CANVAS);

        // Draw a soft cloud-like puff
        const rad = 128;
        const grad = ctx.createRadialGradient(rad, rad, 0, rad, rad, rad);
        grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.4)'); // Soft center
        grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.1)');
        grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)'); // Transparent edge

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 256, 256);

        // Add some noise for texture so it's not too perfect
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        for (let i = 0; i < 50; i++) {
            const x = Math.random() * 256;
            const y = Math.random() * 256;
            const r = Math.random() * 30 + 10;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }

        const texture = new THREE.CanvasTexture(canvas);
        return texture;
    }

    static generateSnow() {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d', CPU_CANVAS);

        // Draw a soft circle
        const rad = 32;
        const grad = ctx.createRadialGradient(rad, rad, 0, rad, rad, rad);
        grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
        grad.addColorStop(0.4, 'rgba(255, 255, 255, 0.8)');
        grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(rad, rad, rad, 0, Math.PI * 2);
        ctx.fill();

        const texture = new THREE.CanvasTexture(canvas);
        return texture;
    }

    /**
     * Generates the full PBR map set for the ground: albedo, normal and roughness.
     * Normal/roughness are derived from the albedo luminance so surface detail
     * (dunes, ice, grass) catches the spotlight and reads as real relief.
     * @param {string} biomeType
     * @returns {{map: THREE.CanvasTexture, normalMap: THREE.CanvasTexture, roughnessMap: THREE.CanvasTexture}}
     */
    static generateGroundMaps(biomeType) {
        // Made once per biome and kept: a run start used to build them twice
        // (~30-60 ms on the click) and never freed the last run's. Usually
        // made before, in idle time (prepareGroundMaps); finished here if not.
        const cached = groundMapCache.get(biomeType);
        if (cached) return cached;
        const steps = this._groundSteps(biomeType);
        let r = steps.next();
        while (!r.done) r = steps.next();
        return r.value;
    }

    /**
     * Builds the ground maps of these biomes in idle time, a slice at a
     * time, while canRun() says so (not during a run: the first slice, the
     * drawing, takes ~5 ms). A run starting finds its maps ready instead of
     * building them on the click (~25 ms).
     * @param {string[]} biomeTypes
     * @param {() => boolean} canRun
     * @param {(maps: object, biomeType: string) => void} [onReady] e.g. to upload them
     */
    static prepareGroundMaps(biomeTypes, canRun, onReady) {
        const idle = globalThis.requestIdleCallback
            ? (f) => globalThis.requestIdleCallback(f, { timeout: 1000 })
            : (f) => setTimeout(() => f({ timeRemaining: () => 8, didTimeout: false }), 50);
        const queue = biomeTypes.slice();
        const work = (deadline) => {
            if (queue.length === 0) return;
            if (!canRun()) { setTimeout(() => idle(work), 500); return; }
            do {
                const type = queue[0];
                if (groundMapCache.has(type)) { queue.shift(); if (onReady) onReady(groundMapCache.get(type), type); continue; }
                this._groundSteps(type).next();
            } while (queue.length && deadline.timeRemaining() > 4);
            if (queue.length) idle(work);
        };
        idle(work);
    }

    /**
     * The ground maps' build, as steps (a generator): drawing, then the
     * normal/roughness pass a few rows at a time. One per biome is kept
     * while unfinished, so idle slices and a sync request share the work.
     */
    static _groundSteps(biomeType) {
        let steps = groundMapSteps.get(biomeType);
        if (!steps) {
            const gen = this._buildGroundMaps(biomeType);
            steps = {
                next: () => {
                    const r = gen.next();
                    if (r.done) { groundMapCache.set(biomeType, r.value); groundMapSteps.delete(biomeType); }
                    return r;
                }
            };
            groundMapSteps.set(biomeType, steps);
        }
        return steps;
    }

    static *_buildGroundMaps(biomeType) {
        const canvas = yield* this.paintGround(biomeType);
        yield;
        const size = canvas.width;
        const ctx = canvas.getContext('2d', CPU_CANVAS);
        const src = ctx.getImageData(0, 0, size, size).data;

        // Height field from luminance, or the painted shape's own height where it has one (the dunes), with
        // the luminance kept as fine grain
        const lum = new Float32Array(size * size);
        for (let i = 0; i < size * size; i++) {
            const j = i * 4;
            lum[i] = (src[j] * 0.299 + src[j + 1] * 0.587 + src[j + 2] * 0.114) / 255;
        }
        let height = lum;
        if (canvas.heightField) {
            height = new Float32Array(size * size);
            const gain = canvas.heightGain ?? 5, grain = canvas.lumGrain ?? 0.15;
            for (let i = 0; i < size * size; i++) height[i] = canvas.heightField[i] * gain + lum[i] * grain; // more grain cut cracks along the painted crest edges
        }
        yield;

        // Sobel-derived normal map (wrapping sample for seamless tiling)
        const normalCanvas = document.createElement('canvas');
        normalCanvas.width = size;
        normalCanvas.height = size;
        const nCtx = normalCanvas.getContext('2d', CPU_CANVAS);
        const nData = nCtx.createImageData(size, size);

        // Roughness: brighter (icy/sandy highlight) areas are smoother
        const roughCanvas = document.createElement('canvas');
        roughCanvas.width = size;
        roughCanvas.height = size;
        const rCtx = roughCanvas.getContext('2d', CPU_CANVAS);
        const rData = rCtx.createImageData(size, size);

        const strength = 2.0;
        const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];

        for (let y = 0; y < size; y++) {
            if (y % GROUND_ROWS_PER_STEP === 0) yield;
            for (let x = 0; x < size; x++) {
                const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
                const dy = (at(x, y + 1) - at(x, y - 1)) * strength; // the texture is shown flipped (canvas y down, v up): the other way round turned slopes the wrong way to the light
                const len = Math.sqrt(dx * dx + dy * dy + 1);
                const idx = (y * size + x) * 4;

                nData.data[idx] = ((dx / len) * 0.5 + 0.5) * 255;
                nData.data[idx + 1] = ((dy / len) * 0.5 + 0.5) * 255;
                nData.data[idx + 2] = ((1 / len) * 0.5 + 0.5) * 255;
                nData.data[idx + 3] = 255;

                const rough = 255 * (0.95 - lum[y * size + x] * 0.45);
                rData.data[idx] = rough;
                rData.data[idx + 1] = rough;
                rData.data[idx + 2] = rough;
                rData.data[idx + 3] = 255;
            }
        }
        nCtx.putImageData(nData, 0, 0);
        rCtx.putImageData(rData, 0, 0);

        const configure = (texture, isColor) => {
            texture.wrapS = THREE.RepeatWrapping;
            texture.wrapT = THREE.RepeatWrapping;
            texture.repeat.set(16, 16);
            if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
            return texture;
        };

        return {
            map: configure(new THREE.CanvasTexture(canvas), true),
            normalMap: configure(new THREE.CanvasTexture(normalCanvas), false),
            roughnessMap: configure(new THREE.CanvasTexture(roughCanvas), false)
        };
    }

    static generateGround(biomeType) {
        return this.generateGroundMaps(biomeType).map;
    }

    /** A biome's ground tile, painted at once (paintGround's steps run to the end). */
    static generateGroundCanvas(biomeType) {
        const steps = this.paintGround(biomeType);
        let r = steps.next();
        while (!r.done) r = steps.next();
        return r.value;
    }

    /**
     * A biome's ground tile, painted in steps (a generator: it yields between them and returns the canvas),
     * so the menu's idle slices share the work (in one go it held the page for up to ~25 ms).
     */
    static *paintGround(biomeType) {
        const size = 512;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', CPU_CANVAS);

        // Fill background based on biome
        let baseColor, secondaryColor, noiseAmount;

        switch (biomeType) {
            case 'snow':
                baseColor = '#666688'; // Much Darker Blue-Grey to allow lighting headroom
                secondaryColor = '#aaccff'; // Brighter ice for contrast
                noiseAmount = 20;
                break;
            case 'desert':
                baseColor = '#eebb88';
                secondaryColor = '#ddaa77'; // Dune shadows
                noiseAmount = 40; // High grit
                break;
            case 'neutral':
            default:
                baseColor = '#1a331a'; // Dark green
                secondaryColor = '#224422'; // Lighter green grass
                noiseAmount = 25;
                break;
        }

        // Base fill
        ctx.fillStyle = baseColor;
        ctx.fillRect(0, 0, size, size);

        // Pattern Generation
        if (biomeType === 'desert') {
            // Draw Fractal Noise Dunes (FBM) - Realistic, Organic, Seamless

            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';

            // Helper: Create a noise function that returns value for ANY x
            // Handles seamless wrapping automatically
            const createSeamlessNoise = (len, steps, min, max) => {
                const points = [];
                for (let i = 0; i < steps; i++) {
                    points.push(min + Math.random() * (max - min));
                }

                const stepSize = len / steps;

                return (x) => {
                    // Normalize x to 0..len range
                    let wrappedX = x % len;
                    if (wrappedX < 0) wrappedX += len;

                    const i = Math.floor(wrappedX / stepSize);
                    const t = (wrappedX % stepSize) / stepSize;

                    // Wrap indices
                    const p0 = points[i % steps];
                    const p1 = points[(i + 1) % steps];

                    // Cosine Interpolation
                    const ft = t * Math.PI;
                    const f = (1 - Math.cos(ft)) * 0.5;
                    return p0 * (1 - f) + p1 * f;
                };
            };

            // Draw ~8 organic dune layers
            const numRidges = 8;

            // Pre-generate noise for all layers so we can re-draw the last one at the top (Ghost Dune)
            const duneData = [];
            for (let i = 0; i < numRidges; i++) {
                duneData.push({
                    noise1: createSeamlessNoise(size, 3, 10, 110), // broad meanders, so the ridges bunch, part and cross
                    shift: (Math.random() - 0.5) * 30, // each ridge off the even spacing (even bands read as painted stripes)
                    // (was 30-70) // Increased amplitude (was 10-30) for wavy non-linear look
                    noise2: createSeamlessNoise(size, 12, 10, 25), // Increased detail
                    noise3: createSeamlessNoise(size, 32, -2, 2),
                    thickMap: createSeamlessNoise(size, 6, 15, 40)
                });
            }

            // Draw sequence: Include the last dune as a "Ghost" at the top to cover the seam
            // (every dune again one tile up first: one ghost left bare sand at the top where its crest dipped)
            const drawIndices = [];
            for (let i = -numRidges; i < numRidges; i++) drawIndices.push(i);

            for (const gridIndex of drawIndices) {
                yield; // a dune a step
                let i = gridIndex;
                let yOffset = 0;

                // a ghost dune: one tile up
                if (i < 0) {
                    i += numRidges;
                    yOffset = -size;
                }

                const data = duneData[i];
                const yBase = (size / numRidges) * i + data.shift + yOffset;

                const noise1 = data.noise1;
                const noise2 = data.noise2;
                const noise3 = data.noise3;
                const thickMap = data.thickMap;

                // (no per-point jitter: against the smooth height it zigzagged the crest's light into a comb)
                const ridge = (x) => yBase + noise1(x) + noise2(x) + noise3(x);
                const startX = -50;
                const endX = size + 50;
                // the band below `ridge` shifted down by `drop`, to the skirt far below
                const band = (drop) => {
                    ctx.beginPath();
                    for (let x = startX; x <= endX; x += 4) {
                        if (x === startX) ctx.moveTo(x, ridge(x) + drop);
                        else ctx.lineTo(x, ridge(x) + drop);
                    }
                    ctx.lineTo(endX, yBase + 400);
                    ctx.lineTo(startX, yBase + 400);
                    ctx.fill();
                };

                // 1. The lee side: darkest just under the crest, lightening down to the next ridge in soft
                // steps (one flat brown fill a band read as zebra stripes)
                ctx.globalAlpha = 1.0;
                // close tones: the slopes' light shapes the dunes now, and strong painted bands read as stripes
                const lee = ['#94643a', '#98683c', '#9c6b3e', '#a06e40', '#a47242', '#a87544', '#ab7846', '#ae7b48'];
                lee.forEach((color, k) => { ctx.fillStyle = color; band(k * 7); });

                // 2. The crest's glow: a sharp top edge fading down the slope (layers of the glow, each
                // shallower, stacked)
                ctx.fillStyle = '#d9a466';
                for (const share of [1, 0.75, 0.5, 0.3]) {
                    ctx.globalAlpha = 0.16;
                    ctx.beginPath();
                    for (let x = startX; x <= endX; x += 4) {
                        if (x === startX) ctx.moveTo(x, ridge(x) - 2);
                        else ctx.lineTo(x, ridge(x) - 2);
                    }
                    for (let x = endX; x >= startX; x -= 4) ctx.lineTo(x, ridge(x) + thickMap(x) * share);
                    ctx.fill();
                }
                ctx.getImageData(0, 0, 1, 1); // drawn in this step, not at the next read
            }

            ctx.globalAlpha = 1.0;
            ctx.filter = 'none';

            // The dunes' height, so the light shades them as slopes (painted bands alone read as stripes):
            // each pixel belongs to the last dune drawn whose crest is above it, as the paint does; from its
            // crest a steep slip face drops, then the sand rises gently to the next crest. The canvas
            // carries it to _buildGroundMaps' normal map.
            const crestRaw = (gi, x) => {
                const i = ((gi % numRidges) + numRidges) % numRidges;
                const data = duneData[i];
                const off = Math.floor(gi / numRidges) * size;
                // (the paint's ±1.5 px jitter left out: it streaked the slopes)
                return (size / numRidges) * i + data.shift + off + data.noise1(x) + data.noise2(x) + data.noise3(x);
            };
            // the smooth curve itself (the paint's 4 px straight steps put a comb of kinks into the slopes' light)
            const crestAt = crestRaw;
            const order = [];
            for (let i = -numRidges; i < numRidges * 2; i++) order.push(i); // the tile above's dunes, this tile's, the next's
            const SLIP = 26; // px of the lee face (steeper drew hard dark lines along the crests)
            const heightField = new Float32Array(size * size);
            const crests = new Float32Array(order.length);
            const owner = new Int16Array(size * 2);
            for (let x = 0; x < size; x++) {
                if (x % 64 === 0) yield;
                for (let k = 0; k < order.length; k++) crests[k] = crestAt(order[k], x);
                for (let y = 0; y < size * 2; y++) {
                    let o = -1;
                    for (let k = order.length - 1; k >= 0; k--) if (crests[k] <= y) { o = k; break; }
                    owner[y] = o;
                }
                for (let y = 0; y < size; y++) {
                    const o = owner[y];
                    let end = y + 1;
                    while (end < size * 2 && owner[end] === o) end++;
                    // the slip face takes at most 40% of the way to the next crest, so where two crests nearly
                    // meet the sand still climbs back up (a cut-off face left a cliff, read as a black crack)
                    // to the next crest's exact height, not the whole row it starts on (that jumped a px between
                    // columns and streaked the slopes)
                    const next = end < size * 2 ? crests[owner[end]] : end;
                    const d = y - crests[o], len = Math.max(2, next - crests[o]), slip = Math.min(SLIP, len * 0.4);
                    let h;
                    // and drops less the closer the next crest (the full drop over a few px was a cliff)
                    const drop = 0.8 * Math.min(1, len / (SLIP * 2.5));
                    if (d < slip) { const u = d / slip; h = 1 - drop * u * u * (3 - 2 * u); } // a rounded crest, not a crack
                    else { const t = Math.min(1, (d - slip) / (len - slip)); h = 1 - drop + drop * t * t * (3 - 2 * t); }
                    heightField[y * size + x] = h;
                }
            }
            canvas.heightField = heightField;

            // Soft mottling across the bands and fine wind ripples along them (flat bands read as painted
            // stripes)
            yield;
            const mottle = tileField(size, 8);
            yield;
            const img = ctx.getImageData(0, 0, size, size), d = img.data;
            for (let i = 0, k = 0; i < mottle.length; i++, k += 4) {
                const m = 0.88 + mottle[i] * 0.22;
                d[k] = Math.min(255, d[k] * m); d[k + 1] = Math.min(255, d[k + 1] * m); d[k + 2] = Math.min(255, d[k + 2] * m);
            }
            ctx.putImageData(img, 0, 0);
            yield;
            yield* strokes(ctx, size, 1800, [{ color: 'rgba(255,230,190,0.12)', width: 1.4 }, { color: 'rgba(120,80,40,0.12)', width: 1.4 }], () => {
                const a = (Math.random() - 0.5) * 0.25, len = 8 + Math.random() * 16;
                return [Math.random() * size, Math.random() * size, Math.cos(a) * len, Math.sin(a) * len];
            });

        } else if (biomeType === 'snow') {
            // Soft drifts of snow, lighter where it has piled, and fine wind-blown streaks all one way
            // (pale polygons read as hard-edged plates, and were taken for the ice zones)
            // The snow has a shape the light finds, as the dunes do (paint alone read flat): broad soft drifts,
            // and over parts of them wind ripples, each a gentle climb and a short steep drop on the lee side.
            // The ripples run a whole number of times across the tile (3 one way, 5 the other) so it repeats.
            const drift = tileField(size, 4);
            yield;
            const swell = tileField(size, 9);
            yield;
            const warp = tileField(size, 6);
            yield;
            const grain = tileField(size, 32);
            yield;
            const ss = (e0, e1, v) => { const u = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return u * u * (3 - 2 * u); };
            const height = new Float32Array(size * size), t = new Float32Array(size * size);
            for (let y = 0, i = 0; y < size; y++) {
                if (y % 64 === 0 && y > 0) yield;
                for (let x = 0; x < size; x++, i++) {
                    // fine ripples, 9 and 13 across the tile (big ones three across read as trenches)
                    const p = (9 * x - 13 * y) / size + warp[i] * 2.2 + swell[i] * 1.6 + grain[i] * 0.25; // (even waves read as contour lines)
                    const f = p - Math.floor(p);
                    const rip = 0.5 - 0.5 * Math.cos(f * Math.PI * 2); // soft both sides (a steep lee read as contour-line grooves)
                    const where = ss(0.38, 0.72, swell[i] * 0.7 + drift[i] * 0.3); // wind-swept here, smooth there
                    height[i] = drift[i] * 4 + swell[i] * 1.2 + rip * where * 0.12 + grain[i] * 0.2; // (drift 6 sank black hollows)
                    t[i] = drift[i] * 0.55 + swell[i] * 0.2 + rip * where * 0.18 + grain[i] * 0.2 - 0.05;
                }
            }
            canvas.heightField = height;
            fillBetween(ctx, size, [146, 154, 174], [200, 206, 220], t); // blue-white (122,126,156 read lavender; darker as slate beside the boulders' snow)
            yield;
            const wind = -0.35;
            yield* strokes(ctx, size, 1200, [{ color: 'rgba(190,196,224,0.10)', width: 1.4 }, { color: 'rgba(70,72,100,0.08)', width: 1.4 }], () => {
                const a = wind + (Math.random() - 0.5) * 0.4, len = 6 + Math.random() * 18;
                return [Math.random() * size, Math.random() * size, Math.cos(a) * len, Math.sin(a) * len];
            });

        } else {
            // Grass (Neutral): a meadow whose ground rolls and is tufted, its shape built from overlapping round
            // bumps placed anywhere (value noise on a square lattice put straight lanes and right angles into the
            // slopes, which the spotlight showed as grooves), the light shading it; the colour only follows it a
            // little: cool green down in the hollows, olive on the rises, muted earth where the tufts thin out.
            // Then grass drawn as tufts on the tufts' crowns: a few short curved blades fanned round one lean
            // (9000 straight marks at every angle read as scratches). All wraps at the tile's edges.
            const height = new Float32Array(size * size), cover = new Float32Array(size * size);
            const M = size - 1;
            const bump = (field, cx, cy, r, a) => {
                const r2 = r * r, x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r), y0 = Math.floor(cy - r), y1 = Math.ceil(cy + r);
                for (let y = y0; y <= y1; y++) {
                    const dy = y + 0.5 - cy, row = (y & M) * size;
                    for (let x = x0; x <= x1; x++) {
                        const dx = x + 0.5 - cx, q = (dx * dx + dy * dy) / r2;
                        if (q < 1) { const u = 1 - q; field[row + (x & M)] += a * u * u * u; }
                    }
                }
            };
            const sign = () => (Math.random() < 0.5 ? -1 : 1);
            for (let i = 0; i < 18; i++) bump(height, Math.random() * size, Math.random() * size, 50 + Math.random() * 55, sign() * (4.5 + Math.random() * 4.5)); // (3-7 shaded too gently to see a lit side; 6-13 dug holes)
            yield;
            for (let i = 0; i < 72; i++) bump(height, Math.random() * size, Math.random() * size, 20 + Math.random() * 22, sign() * (1.6 + Math.random() * 2.4));
            yield;
            // the broad shape alone, for the colour, before the tufts go on
            let lo = Infinity, hi = -Infinity;
            for (let i = 0; i < height.length; i++) { if (height[i] < lo) lo = height[i]; if (height[i] > hi) hi = height[i]; }
            const broad = new Float32Array(height.length);
            for (let i = 0; i < height.length; i++) broad[i] = (height[i] - lo) / (hi - lo || 1);
            // tufts: thinner in patches, so bare earth shows in irregular gaps
            const patchy = [];
            for (let i = 0; i < 9; i++) patchy.push([Math.random() * size, Math.random() * size, 18 + Math.random() * 30]);
            const thin = (x, y) => {
                let t = 0;
                for (const [px, py, pr] of patchy) {
                    const dx = Math.abs(x - px), dy = Math.abs(y - py);
                    const wx = Math.min(dx, size - dx), wy = Math.min(dy, size - dy);
                    t = Math.max(t, 1 - (wx * wx + wy * wy) / (pr * pr));
                }
                return t;
            };
            const tufts = [];
            for (let i = 0; i < 3600 && tufts.length < 2600; i++) { // dense: 900 left more earth than grass
                const x = Math.random() * size, y = Math.random() * size;
                if (Math.random() < thin(x, y) * 0.9) continue;
                tufts.push([x, y, 4 + Math.random() * 7]);
            }
            for (let k = 0; k < tufts.length; k++) {
                if (k % 400 === 0 && k > 0) yield;
                const [x, y, r] = tufts[k];
                bump(height, x, y, r, 0.16 + Math.random() * 0.24);
                bump(cover, x, y, r * 2, 1);
            }
            yield;
            const ss = (e0, e1, v) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
            const img = ctx.getImageData(0, 0, size, size), d = img.data;
            const eighth = height.length / 8;
            for (let i = 0, k = 0; i < height.length; i++, k += 4) {
                if (i % eighth === 0 && i > 0) yield;
                const t = broad[i];
                // a slight shift from cool green in the hollows to olive on the rises: the light does the shading
                // (a hollow painted darker read as a dark blotch with no lit side beside it)
                let r = 64 + 16 * t, g = 92 + 10 * t, bl = 42 + 4 * t;
                const x = i & M, y = i >> 9;
                const bare = (1 - ss(0.15, 0.9, cover[i])) * ss(0.2, 0.6, thin(x, y)); // earth only in the few thin patches (gaps everywhere read as polka dots)
                r += (88 - r) * bare * 0.5; g += (82 - g) * bare * 0.5; bl += (56 - bl) * bare * 0.5;
                d[k] = r; d[k + 1] = g; d[k + 2] = bl; d[k + 3] = 255;
            }
            ctx.putImageData(img, 0, 0);
            canvas.heightField = height;
            canvas.heightGain = 1; // its own units: the ×5 and the luminance grain were for the painted shapes
            canvas.lumGrain = 0;
            yield;
            // the blades: per tuft, 3-7 short curved strokes fanned round one lean, in a few greens and some straw
            const greens = ['rgba(62,92,40,0.6)', 'rgba(86,112,52,0.55)', 'rgba(42,66,32,0.6)', 'rgba(112,120,68,0.45)']; // (brighter leant lime under the light)
            let paths = greens.map(() => new Path2D());
            const blade = (p, x, y, a, len, bend) => {
                for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
                    const ax = x + ox, ay = y + oy;
                    if (ax < -12 || ax > size + 12 || ay < -12 || ay > size + 12) continue;
                    const ex = ax + Math.cos(a) * len, ey = ay + Math.sin(a) * len;
                    p.moveTo(ax, ay);
                    p.quadraticCurveTo(ax + Math.cos(a + bend) * len * 0.6, ay + Math.sin(a + bend) * len * 0.6, ex, ey);
                }
            };
            ctx.lineCap = 'round';
            for (let k = 0; k < tufts.length; k++) {
                if (k % 250 === 0 && k > 0) { // a batch a step (all at once held the page ~40 ms)
                    greens.forEach((c, i) => { ctx.strokeStyle = c; ctx.lineWidth = 1.1; ctx.stroke(paths[i]); });
                    ctx.getImageData(0, 0, 1, 1);
                    paths = greens.map(() => new Path2D());
                    yield;
                }
                const [x, y] = tufts[k], lean = -Math.PI / 2 + (Math.random() - 0.5) * 1.2, n = 3 + Math.floor(Math.random() * 5);
                for (let b = 0; b < n; b++) {
                    const a = lean + (b / (n - 1 || 1) - 0.5) * 1.3 + (Math.random() - 0.5) * 0.3;
                    blade(paths[(k + b) % paths.length], x + (Math.random() - 0.5) * 2, y + (Math.random() - 0.5) * 2, a, 2 + Math.random() * 4, (Math.random() - 0.5) * 0.6);
                }
            }
            greens.forEach((c, i) => { ctx.strokeStyle = c; ctx.lineWidth = 1.1; ctx.stroke(paths[i]); });
            ctx.getImageData(0, 0, 1, 1);
        }

        // Add Noise, a strip a step
        const strip = size / 4;
        for (let y0 = 0; y0 < size; y0 += strip) {
            yield;
            const imageData = ctx.getImageData(0, y0, size, strip);
            const data = imageData.data;
            for (let i = 0; i < data.length; i += 4) {
                const noise = (Math.random() - 0.5) * noiseAmount;
                data[i] = Math.max(0, Math.min(255, data[i] + noise));     // R
                data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + noise)); // G
                data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + noise)); // B
            }
            ctx.putImageData(imageData, 0, y0);
        }

        return canvas;
    }
}
