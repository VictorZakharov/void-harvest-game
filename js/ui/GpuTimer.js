// The GPU's time for a frame's draws, for the FPS overlay's GPU row: a WebGL timer query
// (EXT_disjoint_timer_query_webgl2) around the frame's render. Results come back a few frames later and are
// read without waiting. Browsers without the extension (Safari, Firefox by default) show n/a.

const KEPT = 60;      // frames the average is over
const IN_FLIGHT = 4;  // queries waiting for their result at most; a frame past that isn't timed

export class GpuTimer {
    /** @param {WebGL2RenderingContext} gl */
    constructor(gl) {
        this.gl = gl;
        this.ext = gl && gl.getExtension ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
        this.pending = [];
        this.active = null;
        this.times = [];
    }

    get supported() { return !!this.ext; }

    begin() {
        if (!this.ext || this.active) return;
        this.poll();
        if (this.pending.length >= IN_FLIGHT) return;
        const q = this.gl.createQuery();
        this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
        this.active = q;
    }

    end() {
        if (!this.active) return;
        this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
        this.pending.push(this.active);
        this.active = null;
    }

    poll() {
        const gl = this.gl;
        // a disjoint (the GPU clock jumped: power state, another app) spoils the results waiting now
        const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
        while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
            const q = this.pending.shift();
            if (!disjoint) {
                this.times.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
                if (this.times.length > KEPT) this.times.shift();
            }
            gl.deleteQuery(q);
        }
    }

    /** The average of the last frames timed (ms), or NaN with none. */
    get ms() {
        return this.times.length ? this.times.reduce((a, b) => a + b, 0) / this.times.length : NaN;
    }
}
