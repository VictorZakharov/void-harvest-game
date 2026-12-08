// Fits the menus and the HUD to any screen, phones and tablets included.
//
// The HUD gets one scale, --hud, from the screen's size against the desktop
// layout it was drawn for: 1 on a desktop window, down to HUD_FLOOR on a
// phone held sideways. Its panels take it as CSS `zoom`, which scales their
// offsets from the screen's edges too.
//
// Each menu (.modal-content) is zoomed by itself only as far as it needs to
// fit the screen, so a desktop window, where every menu fits, is untouched.
// Below MENU_FLOOR a menu stops shrinking and scrolls instead.

const REF_W = 1200; // a 1280x720 window and anything bigger: full size
const REF_H = 700;
const HUD_FLOOR = 0.55;
const MENU_FLOOR = 0.5;
const MARGIN = 8; // css px kept clear round a menu
// Menus as tall as the screen that scroll inside (the guide, the custom
// game): they always "fit", so they take the screen's scale instead, at
// the same size on the screen.
const FILL = new Set(['guide-modal', 'custom-modal']);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class ScreenFit {
    constructor() {
        this.root = document.documentElement;
        this.contents = [...document.querySelectorAll('.modal > .modal-content')];
        this.pending = false;
        this.watch();
        this.fitAll();
    }

    watch() {
        const later = () => this.schedule();
        addEventListener('resize', later);
        addEventListener('orientationchange', later);
        visualViewport?.addEventListener('resize', later);
        // A menu fits when it shows and whenever its content changes size.
        // (a menu shown is fitted at once, before the frame is drawn: never a frame at full size)
        const shown = new MutationObserver(() => this.fitAll());
        const sized = new ResizeObserver(later);
        for (const c of this.contents) {
            shown.observe(c.parentElement, { attributes: true, attributeFilter: ['class'] });
            sized.observe(c);
        }
    }

    schedule() {
        if (this.pending) return;
        this.pending = true;
        requestAnimationFrame(() => {
            this.pending = false;
            this.fitAll();
        });
    }

    screen() {
        // The game container is the page; it is capped on huge screens.
        const box = document.getElementById('game-container').getBoundingClientRect();
        return { w: box.width, h: box.height };
    }

    fitAll() {
        const { w, h } = this.screen();
        if (w < 1 || h < 1) return;
        const hud = clamp(Math.min(w / REF_W, h / REF_H), HUD_FLOOR, 1);
        this.root.style.setProperty('--hud', String(Math.round(hud * 1000) / 1000));
        // the top bar only needs the width (it is short), so it can stay larger on a phone held sideways
        const top = clamp(w / REF_W, HUD_FLOOR, 1);
        this.root.style.setProperty('--hud-top', String(Math.round(top * 1000) / 1000));
        const menu = clamp(Math.min(w / REF_W, h / REF_H), MENU_FLOOR, 1);
        for (const c of this.contents) {
            if (c.parentElement.classList.contains('hidden')) continue;
            if (FILL.has(c.parentElement.id)) this.fill(c, menu);
            else this.fit(c, w, h);
        }
    }

    fill(c, z) {
        // The box the stylesheet gives it (a share of the screen), unzoomed
        c.style.zoom = '';
        c.style.height = '';
        c.style.maxWidth = '';
        if (z >= 0.999) {
            delete c.dataset.fit;
            return;
        }
        const w = c.offsetWidth;
        const h = c.offsetHeight;
        c.dataset.fit = String(Math.round(z * 1000) / 1000);
        c.style.zoom = c.dataset.fit;
        c.style.height = `${h / z}px`;
        c.style.maxWidth = `${w / z}px`;
    }

    // Size in screen px, from layout (offset sizes) so a transform playing
    // on the menu (its tilt, the game over's grow-in) doesn't count.
    // Content too wide for a narrow screen overflows the menu's box, so its
    // scroll width counts too.
    measure(c, z) {
        return {
            w: Math.max(c.offsetWidth, c.scrollWidth) * z,
            h: Math.max(c.offsetHeight, c.scrollHeight) * z,
        };
    }

    fit(c, screenW, screenH) {
        const availW = screenW - 2 * MARGIN;
        const availH = screenH - 2 * MARGIN;
        let z = Number(c.dataset.fit || 1);
        // Shrinking a menu lets its text wrap less, so its height isn't
        // proportional: step towards the fit a few times.
        for (let i = 0; i < 4; i++) {
            const { w, h } = this.measure(c, z);
            const room = Math.min(availW / w, availH / h);
            const slack = room > 1.06 && z < 1;
            if (room >= 1 && !slack) break;
            const next = clamp(z * room * 0.99, MENU_FLOOR, 1);
            if (Math.abs(next - z) < 0.005) break;
            z = next;
            this.apply(c, z, availH);
        }
        this.apply(c, z, availH);
    }

    apply(c, z, availH) {
        const was = c.dataset.fit;
        const value = z >= 0.999 ? '' : String(Math.round(z * 1000) / 1000);
        if ((was || '') === value && c.dataset.fitH === String(Math.round(availH))) return;
        if (value) {
            c.dataset.fit = value;
            c.style.zoom = value;
            // At the floor a menu scrolls rather than leave the screen
            // (only there: a scroller clips the menus' tooltips).
            const floor = z <= MENU_FLOOR + 0.001;
            c.style.maxHeight = floor ? `${Math.floor(availH / z)}px` : '';
            c.style.overflowY = floor ? 'auto' : '';
        } else {
            delete c.dataset.fit;
            c.style.zoom = '';
            c.style.maxHeight = '';
            c.style.overflowY = '';
        }
        c.dataset.fitH = String(Math.round(availH));
    }
}
