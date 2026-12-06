// Game-over "world view": the menu's View Scene button hides the pane so the
// frozen world behind it can be seen (and screenshotted). While it's hidden
// the camera can be moved, as in play: drag to turn it (either mouse button,
// or one finger), the wheel or a two-finger pinch to zoom. A click or tap that
// doesn't drag, the "Show menu" pill, or Esc brings the menu back.

const CLASS = 'world-view';
const DRAG_PX = 6;          // a press that moves further than this turns the camera, not a click
const TURN_PER_PX = 0.01;   // as RenderingManager.updateCamera's right drag
const MIN_PITCH = 0.5;
const MAX_PITCH = Math.PI / 2 - 0.1;
const ZOOM_PER_PX = 0.02;   // wheel steps per px of pinch, as TouchControls

export class GameoverWorldView {
    constructor(modal, game) {
        this.modal = modal;
        this.game = game;
        this.pointers = new Map(); // pointerId -> { x, y, startX, startY }
        this.dragged = false;      // this press turned or zoomed the camera
        if (!this.modal) return;

        // Menu showing: the View Scene button (re-rendered with each
        // summary/stats view) hides the pane. Hidden: a click with no pointer
        // behind it (Enter / Space on the pill) brings the menu back; pointer
        // presses are judged in pointerup, so a drag doesn't
        this.modal.addEventListener('click', (e) => {
            if (this.active) {
                if (e.detail === 0) this.show();
            } else if (e.target.closest && e.target.closest('#gameover-view-scene-btn')) {
                this.hide();
            }
        });

        this.modal.addEventListener('pointerdown', (e) => {
            if (!this.active) return;
            if (this.pointers.size === 0) this.dragged = false;
            this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
            if (this.modal.setPointerCapture) {
                try { this.modal.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
            }
            if (this.pointers.size === 2) this.dragged = true; // two fingers: a pinch, never a tap
        });

        this.modal.addEventListener('pointermove', (e) => {
            const p = this.pointers.get(e.pointerId);
            if (!p || !this.active) return;
            const rendering = this.game && this.game.rendering;
            if (this.pointers.size === 1) {
                if (!this.dragged && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > DRAG_PX) this.dragged = true;
                if (this.dragged && rendering) {
                    rendering.camYaw -= (e.clientX - p.x) * TURN_PER_PX;
                    rendering.camPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, rendering.camPitch - (e.clientY - p.y) * TURN_PER_PX));
                }
            } else if (this.pointers.size === 2) {
                const before = this.pinchDistance();
                p.x = e.clientX; p.y = e.clientY;
                const after = this.pinchDistance();
                if (this.game && this.game.input) this.game.input.zoomDelta -= (after - before) * ZOOM_PER_PX;
            }
            p.x = e.clientX; p.y = e.clientY;
        });

        const release = (e, cancelled) => {
            if (!this.pointers.delete(e.pointerId)) return;
            if (!cancelled && this.pointers.size === 0 && !this.dragged && this.active) this.show();
        };
        this.modal.addEventListener('pointerup', (e) => release(e, false));
        this.modal.addEventListener('pointercancel', (e) => release(e, true));

        this.modal.addEventListener('wheel', (e) => {
            if (!this.active) return;
            e.preventDefault();
            if (this.game && this.game.input) this.game.input.zoomDelta += Math.sign(e.deltaY);
        }, { passive: false });

        // Right drag turns the camera here as it does in play: no browser menu
        this.modal.addEventListener('contextmenu', (e) => {
            if (this.active) e.preventDefault();
        });

        // Every path that opens or closes the modal (restart, exit, upgrades,
        // online lobby, a new death) starts with the pane visible
        new MutationObserver(() => {
            if (this.modal.classList.contains('hidden')) this.show();
        }).observe(this.modal, { attributes: true, attributeFilter: ['class'] });
    }

    pinchDistance() {
        const [a, b] = [...this.pointers.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
    }

    get active() {
        return !!this.modal && this.modal.classList.contains(CLASS);
    }

    hide() {
        if (this.modal) this.modal.classList.add(CLASS);
    }

    show() {
        this.pointers.clear();
        if (this.active) this.modal.classList.remove(CLASS);
    }
}
