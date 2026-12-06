// Game-over "world view": hide the stats pane so the frozen world behind it
// can be seen (and screenshotted), then bring the pane back with the
// "Show menu" pill, Esc, or a click / tap anywhere on the screen.

const CLASS = 'world-view';

export class GameoverWorldView {
    constructor(modal) {
        this.modal = modal;
        this.hideBtn = modal && modal.querySelector('#gameover-hide-btn');
        if (!this.modal || !this.hideBtn) return;

        this.hideBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.hide();
        });
        // Any click or tap while the pane is hidden brings it back (the pill
        // included, it is just the obvious place to tap)
        this.modal.addEventListener('click', () => {
            if (this.active) this.show();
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
