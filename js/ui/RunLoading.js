// The loading bar a run shows while it gets ready (ShaderWarmup.js
// warmUpShaders): the scene can't be drawn until then without stalling, so
// instead of a black screen the player sees what is being done and how far
// along it is.
//
// The warm-up reports its real progress (game.warmupProgress, each stage
// weighted by its usual time) and status (game.warmupStatus). The bar
// glides toward that progress every frame instead of jumping, so a stage
// finishing in a step (several shaders ready at once) or passed over (the
// lobby compiled them) still moves it smoothly: it eases toward the real
// progress but never faster than MAX_SPEED. When the run is ready the bar
// runs on to 100 % at that speed before the screen gives way.
//
// Updated from render3D every frame: transform and text only, no CSS
// animation (a transform transition's first run cost a 50-60 ms frame).

/** How quickly the bar closes on the real progress (s): small, so it never trails far. */
const EASE_S = 0.08;

/** Least time between text changes (s): each one lays out and paints text (~1-2 ms), the bar doesn't. */
const TEXT_EVERY_S = 0.1;

/** Fastest the bar moves (bars per second): 1.7 % a frame at 144 Hz, no visible jump. */
export const MAX_SPEED = 2.5;

export class RunLoading {
    constructor(doc = globalThis.document) {
        const el = doc ? doc.getElementById('run-loading') : null;
        this.el = el;
        this.fill = el ? el.querySelector('.run-loading-fill') : null;
        this.pct = el ? el.querySelector('.run-loading-pct') : null;
        this.status = el ? el.querySelector('.run-loading-status') : null;
        this.shown = false;
        this.at = 0; // the bar shown, 0..1
        this.last = 0;
        this.drawn = { width: -1, pct: '', status: '', stage: '', textAt: 0 };
    }

    /**
     * Each frame: shows the bar while the run warms up, then runs it out.
     * @returns {boolean} whether the loading screen still covers the run
     */
    update(game, now = performance.now()) {
        if (!this.el) return false;
        const warming = !!game.warmingShaders;
        if (!warming && !this.shown) return false;
        if (!this.shown) {
            this.shown = true;
            this.at = 0;
            this.last = now;
            this.endWarm();
            this.el.classList.remove('hidden');
        }
        const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
        this.last = now;
        const target = warming ? Math.min(1, Math.max(0, game.warmupProgress || 0)) : 1;
        const gap = Math.max(0, target - this.at);
        const step = warming ? gap * (1 - Math.exp(-dt / EASE_S)) : gap;
        this.at = Math.min(1, this.at + Math.min(step, MAX_SPEED * dt));
        this.draw(warming ? game.warmupStatus : null, now);
        if (!warming && this.at >= 1) this.hide();
        return this.shown;
    }

    draw(status, now) {
        const width = Math.round(this.at * 1000) / 1000;
        if (width !== this.drawn.width) {
            this.drawn.width = width;
            this.fill.style.transform = `scaleX(${width})`;
        }
        // The text a few times a second (the stage's name at once), and 100 % when it gets there
        const stage = status ? status.stage : 'ready';
        if (stage === this.drawn.stage && now - this.drawn.textAt < TEXT_EVERY_S * 1000 && this.at < 1) return;
        this.drawn.stage = stage;
        this.drawn.textAt = now;
        const pct = `${Math.floor(this.at * 100)}%`;
        if (pct !== this.drawn.pct) this.pct.textContent = this.drawn.pct = pct;
        let text = 'Ready';
        if (status) {
            text = status.label;
            if (status.count && status.total > 0) text += `  ${Math.min(status.done, status.total)} / ${status.total} ${status.count}`;
        }
        if (text !== this.drawn.status) this.status.textContent = this.drawn.status = text;
    }

    /**
     * In the menu: fades the loading screen in to 1 % and out, once, with
     * its bar part-filled, through a real opacity transition (the
     * browser runs it on the compositor, drawing the screen at full
     * opacity). The browser builds the GPU programs for its text, track and
     * bar layer then; the first run built them as its loading began (a
     * 37-50 ms frame, traced: Graphite "PerEdgeAAQuad + SolidColor").
     */
    warm() {
        const el = this.el;
        const win = el && el.ownerDocument && el.ownerDocument.defaultView;
        if (!win || this.shown || this.warming) return;
        this.warming = true;
        el.style.opacity = '0';
        el.classList.remove('hidden');
        // A width off the pixel grid, as while loading: its edge is drawn
        // antialiased (a whole-pixel edge is another GPU program)
        this.fill.style.transform = 'scaleX(0.4637)';
        this.pct.textContent = '50%';
        this.status.textContent = 'Building shaders  230 / 459 objects';
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
            if (!this.warming) return;
            el.style.transition = 'opacity 0.3s linear';
            el.style.opacity = '0.01';
            this.warmTimer = win.setTimeout(() => this.endWarm(), 700);
        }));
    }

    endWarm() {
        if (!this.warming) return;
        this.warming = false;
        clearTimeout(this.warmTimer);
        this.el.style.transition = '';
        this.el.style.opacity = '';
        if (!this.shown) {
            this.el.classList.add('hidden');
            this.fill.style.transform = 'scaleX(0)';
        }
    }

    hide() {
        if (!this.shown) return;
        this.shown = false;
        this.el.classList.add('hidden');
        this.drawn = { width: -1, pct: '', status: '', stage: '', textAt: 0 };
        this.fill.style.transform = 'scaleX(0)';
    }
}
