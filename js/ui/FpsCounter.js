// The frame-rate overlay in the top-left corner, after Last Stand's performance overlay: three sizes, chosen in the
// pause menu's FPS pill (Off | Mini | Full) and kept in metaProgress.fpsCounter.
//   Mini: the frame rate and its graph, in a row.
//   Full: the frame rate, the average frame time, the 1% low and the slowest frame, over a larger graph.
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
const GRAPH = { mini: [96, 24], full: [168, 40] };
const GUIDES = [30, 60, 144];
// the graph's colour by the latest frame rate (Last Stand's steady / dropping / low)
const COLOUR = { steady: '#00e5ff', warn: '#ffb347', bad: '#ff5a5a' };
const colourFor = fps => (fps >= 50 ? COLOUR.steady : fps >= 30 ? COLOUR.warn : COLOUR.bad);
const HINT = 'Click to copy report';
// Long animation frames: the browser's own account of a slow frame (Chrome and Edge)
const LONG_FRAMES = 'long-animation-frame';
const longFramesSeen = () => (globalThis.PerformanceObserver?.supportedEntryTypes || []).includes(LONG_FRAMES);
const percentile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0);

export class FpsCounter {
    /**
     * @param {HTMLElement|null} el the #fps-counter element (its parts are built here)
     * @param {{ describe?: () => string[], frameContext?: () => string }} [game] the report's lines about the game, and
     *   a few words on what one frame had on screen (kept for the slow ones)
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
            <div class="fps-head"><b class="fps-value">--</b><span class="fps-unit">FPS</span></div>
            <canvas class="fps-graph"></canvas>
            <div class="fps-times">
                <span><i>avg</i> <b data-f="avg">--</b> ms</span>
                <span><i>1% low</i> <b data-f="low">--</b></span>
                <span><i>max</i> <b data-f="max">--</b> ms</span>
            </div>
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
        const slowest = ms.slice(Math.floor(ms.length * 0.99));
        const low = slowest.length ? 1000 / (slowest.reduce((a, b) => a + b, 0) / slowest.length) : 0;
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
            `FPS now ${this.fps} | 15s avg ${avg ? Math.round(1000 / avg) : '-'} | 1% low ${Math.round(low)}`,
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
        if (this.size === 'full') this.drawTimes();
        this.drawGraph();
    }

    drawTimes() {
        const frames = this.recentFrames();
        if (!frames.length) return;
        const sorted = Float32Array.from(frames).sort();
        const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
        // 1% low: the frame rate of the slowest 1% of frames, as benchmarks give it
        const slowest = sorted.subarray(Math.floor(sorted.length * 0.99));
        const slowAvg = slowest.reduce((a, b) => a + b, 0) / slowest.length;
        this.fields.avg.textContent = avg.toFixed(1);
        this.fields.low.textContent = String(Math.round(1000 / slowAvg));
        this.fields.max.textContent = sorted[sorted.length - 1].toFixed(0);
    }

    drawGraph() {
        const [W, H] = GRAPH[this.size];
        const ctx = this.ctx, h = this.history;
        ctx.clearRect(0, 0, W, H);
        // the scale: the lowest guide above the readings, so 60 Hz and 144 Hz screens both fill the graph
        const peak = Math.max(30, ...h);
        const top = GUIDES.find(g => g >= peak * 0.95) ?? Math.ceil(peak / 30) * 30;
        // (a fifth of headroom: at the screen's own rate the line runs below the top, not along it)
        const y = v => H - 1 - Math.min(v / (top * 1.2), 1) * (H - 3);

        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        for (const g of GUIDES) {
            if (g > top) continue;
            const gy = Math.round(y(g)) + 0.5;
            ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
        }
        if (h.length < 2) return;

        const colour = colourFor(this.fps);
        const step = W / (BUCKETS - 1);
        const x0 = W - (h.length - 1) * step;
        const trace = () => h.forEach((v, i) => (i ? ctx.lineTo(x0 + i * step, y(v)) : ctx.moveTo(x0, y(v))));
        const fill = ctx.createLinearGradient(0, 0, 0, H);
        fill.addColorStop(0, `${colour}40`);
        fill.addColorStop(1, `${colour}05`);
        ctx.beginPath(); trace();
        ctx.lineTo(x0 + (h.length - 1) * step, H); ctx.lineTo(x0, H); ctx.closePath();
        ctx.fillStyle = fill; ctx.fill();
        ctx.beginPath(); trace();
        ctx.strokeStyle = colour; ctx.lineWidth = 1.5; ctx.lineJoin = 'round';
        ctx.stroke();
    }
}
