// The frame-rate overlay in the top-left corner, laid out as Last Stand's performance overlay: three sizes, chosen in
// the pause menu's FPS pill (Off | Mini | Full) and kept in metaProgress.fpsCounter.
//   Mini: the frame rate and its graph, in a row.
//   Full: the frame rate with the frame time (p50, p95), the graph with its scale, the 15 s average and the 1% low,
//   then the game's numbers: CPU (our update + render a frame), GPU (a timer query, js/ui/GpuTimer.js), draws,
//   triangles, shaders (+ compiled mid-run), geometries and textures, the canvas, and enemies / shots / effects.
// The graph covers the last 15 s, one point per half second; its colour says how the game is running (steady, dropping,
// low), and the number stays white.
//
// It counts every frame whether shown or not (game.fps feeds the debug dump) but draws only while shown, and only once
// per half second, so the numbers hold still instead of flickering frame to frame.
//
// A click on it copies a performance report, as Last Stand's does: the frame rate and frame times, each slow frame with
// what the game did in it (update and render ms, shaders compiled, what was on screen), the browser's long frames with
// the scripts that ran in them, and the machine.

export const FPS_SIZES = ['off', 'mini', 'full'];

const BUCKET_MS = 500;
const WINDOW_MS = 15000;
const BUCKETS = WINDOW_MS / BUCKET_MS;
const GRAPH = { mini: [82, 17], full: [214, 40] }; // Mini as the HUD design draws it
// the graph's colour by the latest frame rate (Last Stand's steady / dropping / low)
const COLOUR = { steady: '#4fd0c6', warn: '#ffb347', bad: '#ff5a5a' }; // steady: the HUD design's teal
const HINT = 'Click to copy a report';
// Long animation frames: the browser's own account of a slow frame (Chrome and Edge)
const LONG_FRAMES = 'long-animation-frame';
const longFramesSeen = () => (globalThis.PerformanceObserver?.supportedEntryTypes || []).includes(LONG_FRAMES);
const kilo = n => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : String(n));
const percentile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0);

export class FpsCounter {
    /**
     * @param {HTMLElement|null} el the #fps-counter element (its parts are built here)
     * @param {{ describe?: () => string[], frameContext?: () => string, live?: () => object }} [game] the report's
     *   lines about the game, a few words on what one frame had on screen (kept for the slow ones), and the Full
     *   overlay's rows: { gpu, calls, tris, progs, late, geo, tex, canvas, ents, gpuName }
     */
    constructor(el, game = {}) {
        this.game = game;
        this.el = el;
        this.size = 'off';
        this.fps = 0;
        this.history = [];            // fps per half second, oldest first
        this.frameMs = new Float32Array(Math.ceil(WINDOW_MS / 4)); // ring of frame times (15 s at up to 250 Hz)
        this.frameT = new Float64Array(this.frameMs.length);       // and when each frame ended
        // What the game did in each interval (update and render ms, shaders compiled), and its context for slow ones
        this.frameUpd = new Float32Array(this.frameMs.length);
        this.frameRnd = new Float32Array(this.frameMs.length);
        this.frameProgs = new Uint16Array(this.frameMs.length);
        this.frameCtx = new Array(this.frameMs.length).fill('');
        this.pending = { upd: 0, rnd: 0, progs: 0, ctx: '' };
        this.longFrames = [];
        this.watchLongFrames();
        this.frameAt = 0;
        this.frameCount = 0;
        this.bucketStart = 0;
        this.bucketFrames = 0;
        this.last = 0;
        if (!el) return;
        el.textContent = '';
        el.innerHTML = `
            <div class="fps-head">
                <b class="fps-value">--</b><span class="fps-unit">FPS</span>
                <span class="fps-ms"><span><b data-f="ms">--</b> ms</span><span>P95 <b data-f="p95">--</b></span></span>
            </div>
            <div class="fps-graph-wrap">
                <canvas class="fps-graph"></canvas>
                <span class="fps-top" data-f="top"></span><span class="fps-mid" data-f="mid"></span>
            </div>
            <div class="fps-sub">15s avg <b data-f="avg">--</b> fps · 1% low <b data-f="low">--</b> fps</div>
            <dl class="fps-rows">
                <dt>CPU</dt><dd title="The game's own work a frame: update and render"><b data-f="cpu">--</b> ms</dd>
                <dt>GPU</dt><dd title="The GPU's time for a frame's draws"><b data-f="gpu">--</b> ms</dd>
                <dt>Draws</dt><dd data-f="calls">--</dd>
                <dt>Tris</dt><dd data-f="tris">--</dd>
                <dt>Shaders</dt><dd data-f="progs" title="Shader programs (and how many were compiled mid-run, after the run's warm-up)">--</dd>
                <dt>Geo / Tex</dt><dd data-f="geotex">--</dd>
                <dt>Canvas</dt><dd data-f="canvas">--</dd>
                <dt>Foes / Shots / Fx</dt><dd data-f="ents">--</dd>
            </dl>
            <div class="fps-gpu" data-f="gpuName"></div>
            <div class="fps-hint">${HINT}</div>`;
        this.hintEl = el.querySelector('.fps-hint');
        el.title = 'Click to copy a performance report';
        el.addEventListener('click', () => this.copyReport());
        this.valueEl = el.querySelector('.fps-value');
        this.canvas = el.querySelector('.fps-graph');
        this.ctx = this.canvas.getContext('2d');
        this.fields = Object.fromEntries([...el.querySelectorAll('[data-f]')].map(n => [n.dataset.f, n]));
        this.setSize('off');
    }

    /** 'off' | 'mini' | 'full'. The history is kept, so the graph goes on where it left off. */
    setSize(size) {
        this.size = FPS_SIZES.includes(size) ? size : 'off';
        if (!this.el) return;
        this.el.classList.toggle('hidden', this.size === 'off');
        this.el.classList.toggle('mini', this.size === 'mini');
        this.el.classList.toggle('full', this.size === 'full');
        if (this.size === 'off') return;
        const [w, h] = GRAPH[this.size];
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.canvas.style.width = `${w}px`;
        this.canvas.style.height = `${h}px`;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.draw();
    }

    /** Call once per animation frame with its timestamp (ms). */
    frame(now) {
        if (!this.bucketStart) { this.reset(now); return; }
        const gap = now - this.last;
        this.last = now;
        const span = now - this.bucketStart;
        // A gap far longer than a bucket (a hidden tab, a debugger stop) would read as a fake dip: start over.
        if (span > BUCKET_MS * 4) { this.reset(now); return; }
        this.bucketFrames++;
        this.frameMs[this.frameAt] = gap;
        this.frameT[this.frameAt] = now;
        const p = this.pending;
        this.frameUpd[this.frameAt] = p.upd;
        this.frameRnd[this.frameAt] = p.rnd;
        this.frameProgs[this.frameAt] = p.progs;
        this.frameCtx[this.frameAt] = p.ctx;
        p.upd = p.rnd = p.progs = 0;
        p.ctx = '';
        this.frameAt = (this.frameAt + 1) % this.frameMs.length;
        this.frameCount = Math.min(this.frameCount + 1, this.frameMs.length);
        if (span < BUCKET_MS) return;
        this.fps = Math.round(this.bucketFrames * 1000 / span);
        this.history.push(this.fps);
        if (this.history.length > BUCKETS) this.history.shift();
        this.bucketFrames = 0;
        this.bucketStart = now;
        if (this.size !== 'off') this.draw();
    }

    /**
     * What the frame just drawn did: its update and render ms and the shaders it compiled. It is told on the next
     * frame's interval, which it held up. A slow one keeps a few words on what was on screen.
     */
    work(upd, rnd, progs = 0) {
        const p = this.pending;
        p.upd = upd;
        p.rnd = rnd;
        p.progs = progs;
        p.ctx = (upd + rnd > 12 || progs) && this.game.frameContext ? this.game.frameContext() : '';
    }

    watchLongFrames() {
        if (!longFramesSeen()) return;
        new PerformanceObserver(list => {
            const from = performance.now() - WINDOW_MS;
            for (const e of list.getEntries()) this.longFrames.push(e);
            while (this.longFrames.length && this.longFrames[0].startTime < from) this.longFrames.shift();
            if (this.longFrames.length > 200) this.longFrames.splice(0, this.longFrames.length - 200);
        }).observe({ type: LONG_FRAMES, buffered: false });
    }

    reset(now) {
        this.bucketStart = now;
        this.last = now;
        this.bucketFrames = 0;
    }

    /** The frame times of the last 15 s. */
    recentFrames() {
        const len = this.frameMs.length, from = this.last - WINDOW_MS, out = [];
        for (let i = 1; i <= this.frameCount; i++) {
            const at = (this.frameAt - i + len) % len;
            if (this.frameT[at] < from) break;
            out.push(this.frameMs[at]);
        }
        return Float32Array.from(out);
    }

    /** The last 15 s's frames, newest first: { ms, t, upd, rnd, progs, ctx }. */
    recentDetail() {
        const len = this.frameMs.length, from = this.last - WINDOW_MS, out = [];
        for (let i = 1; i <= this.frameCount; i++) {
            const at = (this.frameAt - i + len) % len;
            if (this.frameT[at] < from) break;
            out.push({ ms: this.frameMs[at], t: this.frameT[at], upd: this.frameUpd[at], rnd: this.frameRnd[at],
                progs: this.frameProgs[at], ctx: this.frameCtx[at] });
        }
        return out;
    }

    report() {
        const now = performance.now();
        const frames = this.recentDetail();
        const ms = frames.map(f => f.ms).sort((a, b) => a - b);
        const avg = ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : 0;
        // 1% low: the frame rate at the 99th percentile frame time, as the overlay shows it (Last Stand's rule)
        const low = ms.length ? 1000 / percentile(ms, 0.99) : 0;
        const work = frames.map(f => f.upd + f.rnd).sort((a, b) => a - b);
        const ago = t => `-${((now - t) / 1000).toFixed(1)}s`;
        const worst = [...frames].sort((a, b) => b.ms - a.ms).slice(0, 10).map(f =>
            `  ${f.ms.toFixed(1)} ms at ${ago(f.t)}: ours ${(f.upd + f.rnd).toFixed(1)} = update ${f.upd.toFixed(1)}`
            + ` + render ${f.rnd.toFixed(1)}${f.progs ? ` | ${f.progs} shader${f.progs > 1 ? 's' : ''} compiled` : ''}`
            + `${f.ctx ? ` | ${f.ctx}` : ''}`);
        const compiled = frames.filter(f => f.progs).length;
        return [
            `Void Harvest performance report (${new Date().toISOString()})`,
            `URL ${location.href}`,
            `FPS now ${this.fps} | 15s avg ${avg ? Math.round(1000 / avg) : '-'} fps | 1% low ${Math.round(low)} fps (${percentile(ms, 0.99).toFixed(1)} ms)`,
            `Frame avg ${avg.toFixed(2)} ms | p50 ${percentile(ms, 0.5).toFixed(2)} | p95 ${percentile(ms, 0.95).toFixed(2)}`
            + ` | p99 ${percentile(ms, 0.99).toFixed(2)} | max ${(ms[ms.length - 1] || 0).toFixed(1)} | frames ${ms.length}`,
            `Ours (update + render) p50 ${percentile(work, 0.5).toFixed(2)} ms | p95 ${percentile(work, 0.95).toFixed(2)}`
            + ` | max ${(work[work.length - 1] || 0).toFixed(1)} | frames that compiled shaders ${compiled}`,
            ...(this.game.describe ? this.game.describe() : []),
            `CPU cores ${navigator.hardwareConcurrency ?? '?'} | devicePixelRatio ${window.devicePixelRatio}`
            + ` | window ${window.innerWidth}x${window.innerHeight}`,
            `UA ${navigator.userAgent}`,
            `FPS history (0.5s buckets) ${this.history.join(' ')}`,
            'Worst frames (interval ms; ours = what the game did in it):',
            ...worst,
            ...this.longFramesText(now, ago),
        ].join('\n');
    }

    longFramesText(now, ago) {
        if (!longFramesSeen()) return ['Long frames: not reported by this browser'];
        const recent = this.longFrames.filter(f => f.startTime >= now - WINDOW_MS);
        const worst = [...recent].sort((a, b) => b.duration - a.duration).slice(0, 6);
        return [`Long frames (50 ms+, the main thread's work in them, ms): ${recent.length} in the window`,
            ...worst.map(f => {
                const end = f.startTime + f.duration, render = f.renderStart || end, layout = f.styleAndLayoutStart || end;
                const scripts = f.scripts || [];
                const total = scripts.reduce((sum, s) => sum + s.duration, 0);
                const longest = [...scripts].sort((a, b) => b.duration - a.duration)[0];
                const file = longest?.sourceURL?.split('/').pop()?.split('?')[0];
                const named = longest && [longest.invoker, longest.sourceFunctionName, file].filter(Boolean).join(' ');
                return `  ${f.duration.toFixed(0)} ms at ${ago(f.startTime)}: before its render ${(render - f.startTime).toFixed(0)},`
                    + ` frame callbacks ${(layout - render).toFixed(0)}, style and layout ${(end - layout).toFixed(0)}`
                    + ` | scripts ${total.toFixed(0)}${longest ? `, the longest ${longest.duration.toFixed(0)}: ${named}` : ''}`;
            })];
    }

    async copyReport() {
        const text = this.report();
        let done = false;
        try {
            await navigator.clipboard.writeText(text);
            done = true;
        } catch {
            // no clipboard API (an insecure page, a denied permission): the copy that always works
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.append(ta);
            ta.select();
            done = document.execCommand('copy');
            ta.remove();
        }
        if (!this.hintEl) return;
        this.hintEl.textContent = done ? 'Copied to clipboard' : 'Copy failed';
        this.el.classList.add('said');
        clearTimeout(this.sayTimer);
        this.sayTimer = setTimeout(() => {
            this.hintEl.textContent = HINT;
            this.el.classList.remove('said');
        }, 1600);
    }

    draw() {
        if (!this.ctx || this.size === 'off') return;
        this.valueEl.textContent = this.fps ? String(this.fps) : '--';
        const top = this.scaleTop();
        if (this.size === 'full') this.drawTimes(top);
        this.drawGraph(top);
    }

    /** The game's average work a frame (update + render, ms) over its last `frames` frames. */
    recentWork(frames = 60) {
        const len = this.frameMs.length, n = Math.min(frames, this.frameCount);
        let sum = 0;
        for (let i = 1; i <= n; i++) {
            const at = (this.frameAt - i + len) % len;
            sum += this.frameUpd[at] + this.frameRnd[at];
        }
        return n ? sum / n : 0;
    }

    /** The graph's top (fps), as Last Stand's: the readings' peak rounded up to 30, at least 60. */
    scaleTop() {
        return Math.ceil(Math.max(60, ...this.history) / 30) * 30;
    }

    drawTimes(top) {
        const f = this.fields;
        const frames = this.recentFrames();
        if (frames.length) {
            const sorted = Float32Array.from(frames).sort();
            const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
            // 1% low: the frame rate at the 99th percentile frame time (Last Stand's rule)
            f.ms.textContent = percentile(sorted, 0.5).toFixed(1);
            f.p95.textContent = percentile(sorted, 0.95).toFixed(1);
            f.avg.textContent = String(Math.round(1000 / avg));
            f.low.textContent = String(Math.round(1000 / percentile(sorted, 0.99)));
        }
        f.top.textContent = String(top);
        f.mid.textContent = String(top / 2);
        f.cpu.textContent = this.recentWork().toFixed(2);
        const live = this.game.live ? this.game.live() : null;
        if (!live) return;
        f.gpu.textContent = Number.isFinite(live.gpu) ? live.gpu.toFixed(2) : 'n/a';
        f.calls.textContent = kilo(live.calls);
        f.tris.textContent = kilo(live.tris);
        f.progs.textContent = `${live.progs} (+${live.late})`;
        f.geotex.textContent = `${live.geo} / ${live.tex}`;
        f.canvas.textContent = live.canvas;
        f.ents.textContent = live.ents;
        f.gpuName.textContent = live.gpuName;
    }

    drawGraph(top) {
        const [W, H] = GRAPH[this.size];
        const ctx = this.ctx, h = this.history;
        ctx.clearRect(0, 0, W, H);
        const y = v => H - 1 - Math.min(v / top, 1) * (H - 2);

        // guides at the scale's top and middle, as the labels say
        ctx.lineWidth = 1;
        const mini = this.size === 'mini';
        ctx.strokeStyle = mini ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.1)';
        for (const g of [top, top / 2]) {
            const gy = Math.round(y(g)) + 0.5;
            ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
        }
        // Mini, as the design draws it: a faint column every 13 px and a dotted baseline under a thin line, no area
        if (mini) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
            ctx.beginPath();
            for (let gx = W - 0.5; gx > 0; gx -= 13) { ctx.moveTo(gx, 0); ctx.lineTo(gx, H); }
            ctx.stroke();
            ctx.fillStyle = 'rgba(150, 210, 220, 0.18)';
            for (let gx = W - 1; gx > 0; gx -= 3) ctx.fillRect(gx, H - 1, 1, 1);
        }
        if (h.length < 2) return;

        // amber when the last seconds dropped well below the 15 s average, red under 30 (Last Stand's rule)
        const avg = h.reduce((a, b) => a + b, 0) / h.length;
        const colour = this.fps < 30 ? COLOUR.bad : this.fps < avg * 0.75 ? COLOUR.warn : COLOUR.steady;
        const step = W / (BUCKETS - 1);
        const x0 = W - (h.length - 1) * step;
        const trace = () => h.forEach((v, i) => (i ? ctx.lineTo(x0 + i * step, y(v)) : ctx.moveTo(x0, y(v))));
        const fill = ctx.createLinearGradient(0, 0, 0, H);
        fill.addColorStop(0, `${colour}40`);
        fill.addColorStop(1, `${colour}05`);
        if (!mini) {
            ctx.beginPath(); trace();
            ctx.lineTo(x0 + (h.length - 1) * step, H); ctx.lineTo(x0, H); ctx.closePath();
            ctx.fillStyle = fill; ctx.fill();
        }
        ctx.beginPath(); trace();
        ctx.strokeStyle = colour; ctx.lineWidth = mini ? 1.25 : 1.5; ctx.lineJoin = 'round';
        ctx.stroke();
    }
}
