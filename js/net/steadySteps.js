// ==================== ONLINE CO-OP: STEADY STEPS ====================
// Ported from Last Stand (src/core/steadySteps.ts, backgroundTick.ts).
// Online, a game that draws slowly must still play on time: its reports
// (a peer's position and hits, the host's whole world) are what everyone
// else sees. A browser gives a hidden tab no frames at all, and a weak
// machine may draw at a few frames a second.
//
// So while a run is online a timer ticks every STEP_MS, and when the last
// drawn frame is more than LATE_MS old the game takes a logic-only step
// (Game.steadyStep): input, the net reports and the simulation, without
// drawing. The timer runs in a small worker, because a hidden page's own
// timers are slowed to once a second (and after five minutes to once a
// minute); a worker's are not. If a worker can't be made (a strict page
// policy), the page's own timer is the fallback.
export const STEP_MS = 33;  // 30 steps a second while frames are late
export const LATE_MS = 50;  // a frame this late counts as missing

const WORKER_SOURCE = `setInterval(() => postMessage(0), ${STEP_MS});`;

/**
 * Starts ticking `step` (called every STEP_MS, even in a hidden tab).
 * Returns the stop function.
 */
export function startTicker(step) {
    let worker = null;
    let timer = null;
    let url = null;
    const fallback = () => {
        if (timer === null) timer = setInterval(step, STEP_MS);
    };
    try {
        url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = () => step();
        worker.onerror = () => {
            worker.terminate();
            worker = null;
            fallback();
        };
    } catch (e) {
        worker = null;
        fallback();
    }
    return () => {
        if (worker) worker.terminate();
        if (url) URL.revokeObjectURL(url);
        if (timer !== null) clearInterval(timer);
        worker = null;
        timer = null;
    };
}
