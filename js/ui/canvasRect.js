// The game canvas's place on the page, read once and kept until the page is
// resized or scrolled. getBoundingClientRect() makes the browser lay the
// page out first, and the HUD writes new text every frame, so reading it
// every frame (to pin labels to players) cost a full layout each frame:
// ~200 ms in the run's first 3 s, and frames over 10 ms mid-fight.

let cached = null;
let watched = null;

const forget = () => { cached = null; };

/** The canvas's DOMRect, as getBoundingClientRect() would give it. */
export function canvasRect(canvas) {
    if (canvas !== watched) {
        watched = canvas;
        cached = null;
        if (typeof window !== 'undefined') {
            window.addEventListener('resize', forget);
            window.addEventListener('scroll', forget, true);
            if (typeof ResizeObserver !== 'undefined') {
                // It reports once as soon as it observes: that's no change
                let first = true;
                new ResizeObserver(() => { if (first) first = false; else forget(); }).observe(canvas);
            }
        }
    }
    if (!cached) cached = canvas.getBoundingClientRect();
    return cached;
}
