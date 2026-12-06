// The frame-rate overlay in the top-left corner, after Last Stand's performance overlay: three sizes, chosen in the
// pause menu's FPS pill (Off | Mini | Full) and kept in metaProgress.fpsCounter.
//   Mini: the frame rate and its graph, in a row.
//   Full: the frame rate, the average frame time, the 1% low and the slowest frame, over a larger graph.
// The graph covers the last 15 s, one point per half second; its colour says how the game is running (steady, dropping,
// low), and the number stays white.
//
// It counts every frame whether shown or not (game.fps feeds the debug dump) but draws only while shown, and only once
// per half second, so the numbers hold still instead of flickering frame to frame.

export const FPS_SIZES = ['off', 'mini', 'full'];

const BUCKET_MS = 500;
const WINDOW_MS = 15000;
const BUCKETS = WINDOW_MS / BUCKET_MS;
const GRAPH = { mini: [96, 24], full: [168, 40] };
const GUIDES = [30, 60, 144];
// the graph's colour by the latest frame rate (Last Stand's steady / dropping / low)
const COLOUR = { steady: '#00e5ff', warn: '#ffb347', bad: '#ff5a5a' };
const colourFor = fps => (fps >= 50 ? COLOUR.steady : fps >= 30 ? COLOUR.warn : COLOUR.bad);

export class FpsCounter {
    /** @param {HTMLElement|null} el the #fps-counter element (its parts are built here) */
    constructor(el) {
        this.el = el;
        this.size = 'off';
        this.fps = 0;
        this.history = [];            // fps per half second, oldest first
        this.frameMs = new Float32Array(Math.ceil(WINDOW_MS / 4)); // ring of frame times (15 s at up to 250 Hz)
        this.frameT = new Float64Array(this.frameMs.length);       // and when each frame ended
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
            </div>`;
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
