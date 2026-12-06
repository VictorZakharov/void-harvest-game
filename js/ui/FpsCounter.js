// Optional frame-rate readout in the top-left corner: the frame rate, the average frame time and a graph of the last
// 15 seconds, after Last Stand's performance overlay (its "Mini" size). Off by default; the pause menu's "Show FPS"
// checkbox turns it on, kept in metaProgress.showFps.
//
// It counts every frame whether it is shown or not (game.fps feeds the debug dump), but draws only when shown, and
// only once per half-second bucket, so the readout is steady rather than flickering frame to frame.

const BUCKET_MS = 500;            // one reading (and one graph point) per bucket
const WINDOW_MS = 15000;          // history in the graph
const BUCKETS = WINDOW_MS / BUCKET_MS;
const GRAPH_W = 120, GRAPH_H = 28;
const GUIDES = [60, 144];         // dim lines at common refresh rates

export class FpsCounter {
    /** @param {HTMLElement|null} el the #fps-counter element (its children are built here) */
    constructor(el) {
        this.el = el;
        this.enabled = false;
        this.fps = 0;
        this.history = [];        // fps per bucket, oldest first
        this.worst = [];          // longest frame (ms) per bucket
        this.bucketStart = 0;
        this.frames = 0;
        this.longest = 0;
        this.last = 0;
        if (!el) return;
        el.textContent = '';
        const text = document.createElement('div');
        text.className = 'fps-text';
        this.valueEl = document.createElement('span');
        this.valueEl.className = 'fps-value';
        const unit = document.createElement('span');
        unit.className = 'fps-unit';
        unit.textContent = 'FPS';
        this.msEl = document.createElement('span');
        this.msEl.className = 'fps-ms';
        text.append(this.valueEl, unit, this.msEl);
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'fps-graph';
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = Math.round(GRAPH_W * dpr);
        this.canvas.height = Math.round(GRAPH_H * dpr);
        this.ctx = this.canvas.getContext('2d');
        this.ctx.scale(dpr, dpr);
        el.append(text, this.canvas);
        el.title = 'Frames per second, average frame time and the last 15 s';
        this.setEnabled(false);
    }

    /** Show or hide the readout. The history is kept, so the graph goes on where it left off. */
    setEnabled(on) {
        this.enabled = !!on;
        if (!this.el) return;
        this.el.classList.toggle('hidden', !this.enabled);
        if (this.enabled) this.draw();
    }

    /** Call once per animation frame with its timestamp (ms). */
    frame(now) {
        if (!this.bucketStart) { this.bucketStart = now; this.last = now; return; }
        const gap = now - this.last;
        this.last = now;
        this.frames++;
        if (gap > this.longest) this.longest = gap;
        const span = now - this.bucketStart;
        if (span < BUCKET_MS) return;
        // A bucket far longer than its time (a hidden tab, a debugger stop) would read as a fake dip: start over.
        if (span > BUCKET_MS * 4) { this.reset(now); return; }
        this.fps = Math.round(this.frames * 1000 / span);
        this.history.push(this.fps);
        this.worst.push(this.longest);
        if (this.history.length > BUCKETS) { this.history.shift(); this.worst.shift(); }
        this.frames = 0;
        this.longest = 0;
        this.bucketStart = now;
        if (this.enabled) this.draw();
    }

    reset(now) {
        this.bucketStart = now;
        this.last = now;
        this.frames = 0;
        this.longest = 0;
    }

    draw() {
        if (!this.ctx) return;
        const fps = this.fps;
        this.valueEl.textContent = fps ? String(fps) : '--';
        this.msEl.textContent = fps ? `${(1000 / fps).toFixed(1)} ms` : '';

        const ctx = this.ctx;
        ctx.clearRect(0, 0, GRAPH_W, GRAPH_H);
        const h = this.history;
        // the scale: the highest guide the readings reach, so 60 Hz and 144 Hz screens both fill the graph
        const peak = Math.max(60, ...h);
        const top = GUIDES.find(g => g >= peak * 0.95) ?? Math.ceil(peak / 30) * 30;
        const y = v => GRAPH_H - 1 - Math.min(v / top, 1) * (GRAPH_H - 3);

        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
        for (const g of GUIDES) {
            if (g > top) continue;
            const gy = Math.round(y(g)) + 0.5;
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(GRAPH_W, gy);
            ctx.stroke();
        }
        if (h.length < 2) return;

        const step = GRAPH_W / (BUCKETS - 1);
        const x0 = GRAPH_W - (h.length - 1) * step;
        ctx.beginPath();
        h.forEach((v, i) => (i ? ctx.lineTo(x0 + i * step, y(v)) : ctx.moveTo(x0, y(v))));
        ctx.lineTo(x0 + (h.length - 1) * step, GRAPH_H);
        ctx.lineTo(x0, GRAPH_H);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0, 255, 255, 0.12)';
        ctx.fill();

        ctx.beginPath();
        h.forEach((v, i) => (i ? ctx.lineTo(x0 + i * step, y(v)) : ctx.moveTo(x0, y(v))));
        ctx.strokeStyle = 'rgba(0, 255, 255, 0.75)';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // a bucket that held a hitch (a frame over 50 ms) gets a red tick at the bottom
        ctx.fillStyle = 'rgba(255, 90, 90, 0.85)';
        this.worst.forEach((ms, i) => {
            if (ms > 50) ctx.fillRect(Math.round(x0 + i * step) - 1, GRAPH_H - 3, 2, 3);
        });
    }
}
