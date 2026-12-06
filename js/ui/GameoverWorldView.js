// Game-over "world view": the menu's View Scene button hides the stats pane so the frozen world behind it
// can be seen (and screenshotted), then bring the pane back with the
// "Show menu" pill, Esc, or a click / tap anywhere on the screen.

const CLASS = 'world-view';

export class GameoverWorldView {
    constructor(modal) {
        this.modal = modal;
        if (!this.modal) return;

        // One listener for the modal: the menu's View Scene button (re-rendered
        // with each summary/stats view) hides the pane; while hidden, any click
        // or tap (the Show menu pill included) brings it back
        this.modal.addEventListener('click', (e) => {
            if (this.active) {
                this.show();
            } else if (e.target.closest && e.target.closest('#gameover-view-scene-btn')) {
                this.hide();
            }
        });
        // Every path that opens or closes the modal (restart, exit, upgrades,
        // online lobby, a new death) starts with the pane visible
        new MutationObserver(() => {
            if (this.modal.classList.contains('hidden')) this.show();
        }).observe(this.modal, { attributes: true, attributeFilter: ['class'] });
    }

    get active() {
        return !!this.modal && this.modal.classList.contains(CLASS);
    }

    hide() {
        if (this.modal) this.modal.classList.add(CLASS);
    }

    show() {
        if (this.active) this.modal.classList.remove(CLASS);
    }
}
