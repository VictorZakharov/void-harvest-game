// The loading bar a run shows while its shaders get ready (ShaderWarmup.js
// warmUpShaders): the scene can't be drawn until then without stalling, so
// instead of a black screen the player sees how far along it is. Shown and
// moved from render3D each frame while game.warmingShaders is set; hidden
// in the frame the scene is first drawn.

export class RunLoading {
    constructor(doc = globalThis.document) {
        this.el = doc ? doc.getElementById('run-loading') : null;
        this.fill = this.el ? this.el.querySelector('.run-loading-fill') : null;
        this.shown = false;
        this.shownAt = -1; // the progress last drawn, in hundredths
    }

    /** @param {number} progress 0..1 */
    show(progress) {
        if (!this.el) return;
        if (!this.shown) {
            this.shown = true;
            this.el.classList.remove('hidden');
        }
        const at = Math.round(Math.min(1, Math.max(0, progress)) * 100);
        if (at === this.shownAt) return;
        this.shownAt = at;
        this.fill.style.transform = `scaleX(${at / 100})`;
    }

    hide() {
        if (!this.shown) return;
        this.shown = false;
        this.shownAt = -1;
        this.el.classList.add('hidden');
        this.fill.style.transform = 'scaleX(0)';
    }
}
