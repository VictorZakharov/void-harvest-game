// Off-screen partners: an arrow on the screen's edge for each teammate the camera doesn't show, pointing at
// them, in their colour with their name. A partner who is down (and can still be revived) gets a bigger red,
// pulsing arrow, so a player far off knows at a glance which way to run; the rescue banner sits beside it
// (UIManager.updateDownedBanner). Drawn per frame from render3D, after the downed banner; DOM only, no
// gameplay state is changed.
import * as THREE from 'three';
import { canvasRect as readCanvasRect } from './canvasRect.js';

/** How far inside the screen's edge an arrow's centre sits, in css px at HUD scale 1. */
export const EDGE_INSET = 34;
/** A partner whose point is this far inside the edge counts as on screen (their own body and bar show). */
export const ON_SCREEN_MARGIN = 24;

/**
 * Where a point off the screen is pinned on its edge, as seen from the screen's centre.
 * @returns {{ x: number, y: number, angle: number, offscreen: boolean }}
 */
export function edgePoint(px, py, rect, inset, margin = ON_SCREEN_MARGIN) {
    const cx = (rect.left + rect.right) / 2;
    const cy = (rect.top + rect.bottom) / 2;
    const offscreen = px < rect.left + margin || px > rect.right - margin
        || py < rect.top + margin || py > rect.bottom - margin;
    const dx = px - cx, dy = py - cy;
    const angle = Math.atan2(dy, dx);
    if (!offscreen) return { x: px, y: py, angle, offscreen };
    // along the ray from the centre, to the inset box's side it meets first
    const hw = Math.max(1, (rect.right - rect.left) / 2 - inset);
    const hh = Math.max(1, (rect.bottom - rect.top) / 2 - inset);
    const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
    return { x: cx + dx * t, y: cy + dy * t, angle, offscreen };
}

/** The HUD's panels an arrow or the rescue banner must not cover. */
export const HUD_KEEP_OUT = '#minimap-container, .hud-topbar, .hud-panel, #autoshoot-pill, #fps-counter, .touch-btn';

/** Whether a box (centre x, y, half sizes hw, hh) covers any of `rects`, each grown by `pad`. */
export function covers(x, y, hw, hh, rects, pad = 6) {
    return rects.some(r => x + hw > r.left - pad && x - hw < r.right + pad && y + hh > r.top - pad && y - hh < r.bottom + pad);
}

/** Which side of the screen a point pinned by edgePoint lies on, and the way into the screen from it. */
export function sideOf(x, y, rect, inset) {
    const d = { left: x - (rect.left + inset), right: rect.right - inset - x, top: y - (rect.top + inset), bottom: rect.bottom - inset - y };
    const side = Object.keys(d).reduce((a, b) => (Math.abs(d[b]) < Math.abs(d[a]) ? b : a));
    const inward = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[side];
    return { side, inward };
}

/**
 * Slides a box along the screen's edge (the inset box's outline), both ways from where it is, to the nearest
 * place it covers none of `rects`: it stays on the side of the screen and only moves past the HUD's panels.
 */
export function slideClear(x, y, rect, inset, hw, hh, rects, pad = 6) {
    if (!rects.length || !covers(x, y, hw, hh, rects, pad)) return { x, y };
    const L = rect.left + inset, R = rect.right - inset, T = rect.top + inset, B = rect.bottom - inset;
    const w = Math.max(1, R - L), h = Math.max(1, B - T), per = 2 * (w + h);
    // the outline as one line, clockwise from the top left corner
    const at = (s) => {
        s = ((s % per) + per) % per;
        if (s < w) return { x: L + s, y: T };
        if (s < w + h) return { x: R, y: T + s - w };
        if (s < 2 * w + h) return { x: R - (s - w - h), y: B };
        return { x: L, y: B - (s - 2 * w - h) };
    };
    const { side } = sideOf(x, y, rect, inset);
    const s0 = side === 'top' ? x - L : side === 'right' ? w + (y - T) : side === 'bottom' ? w + h + (R - x) : 2 * w + h + (B - y);
    for (let k = 4; k <= per / 2; k += 4) {
        for (const s of [s0 + k, s0 - k]) {
            const p = at(s);
            if (!covers(p.x, p.y, hw, hh, rects, pad)) return p;
        }
    }
    return { x, y };
}

/** A player's colour as CSS (colours may be stored as numbers). */
export function cssColor(c) {
    if (typeof c === 'number') return `#${c.toString(16).padStart(6, '0')}`;
    return typeof c === 'string' && c ? c : '#44ccff';
}

const ARROW = '<svg class="pm-arrow" viewBox="0 0 40 40" aria-hidden="true"><path class="pm-body" d="M37 20 L7 5 L14 20 L7 35 Z"/>'
    + '<path class="pm-cross" d="M17.5 14 h4 v4 h4 v4 h-4 v4 h-4 v-4 h-4 v-4 h4 Z"/></svg>';


export class PartnerMarkers {
    constructor(game) {
        this.game = game;
        this.root = null;
        /** player id → { el, name, down } */
        this.marks = new Map();
        this.v = new THREE.Vector3();
        this.keepOut = [];
        this.keepOutAt = -Infinity;
    }

    /** The HUD's panels on screen now, read twice a second (they hardly move, and reading forces layout). */
    hudRects(now = performance.now()) {
        if (now - this.keepOutAt < 500) return this.keepOut;
        this.keepOutAt = now;
        this.keepOut = [...document.querySelectorAll(HUD_KEEP_OUT)]
            .filter(el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
            .map(el => el.getBoundingClientRect())
            .filter(r => r.width > 0 && r.height > 0);
        return this.keepOut;
    }

    ensureRoot() {
        if (this.root && this.root.isConnected) return this.root;
        this.root = document.getElementById('partner-markers');
        if (!this.root) {
            this.root = document.createElement('div');
            this.root.id = 'partner-markers';
            document.body.appendChild(this.root);
        }
        return this.root;
    }

    /** The teammates this screen may lose sight of: online everyone but us, local 2P both. */
    partners() {
        const g = this.game;
        if (!g.isMultiplayer || g.state !== 'playing' || !g.players) return [];
        return g.players.filter(p => p && (!g.net || p !== g.player) && !p.isBledOut);
    }

    /** The name shown under the arrow. */
    nameOf(p) {
        const g = this.game;
        return g.net ? (p.netName || `Player ${p.id + 1}`) : `Player ${p.id + 1}`;
    }

    update() {
        const g = this.game;
        const list = this.partners();
        const cam = g.rendering && g.rendering.camera3D;
        if (!list.length || !cam || !g.canvas) {
            if (this.marks.size) this.clear();
            return;
        }
        const root = this.ensureRoot();
        const rect = readCanvasRect(g.canvas);
        const hud = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hud')) || 1;
        const inset = EDGE_INSET * Math.max(0.6, hud);
        const seen = new Set();
        const keepOut = this.hudRects();
        this.inset = inset;
        this.rect = rect;
        for (const p of list) {
            const { x: px, y: py } = this.screenPoint(p, cam, rect);
            const at = edgePoint(px, py, rect, inset);
            if (!at.offscreen) continue;
            // past the HUD's panels along the screen's edge; the arrow keeps the way from the screen's middle (as the
            // minimap shows it): re-aimed from where it slid, perspective turned it near sideways at the top
            const half = (p.isDowned && p.canBeRevived ? 32 : 24) * Math.max(0.6, hud);
            Object.assign(at, slideClear(at.x, at.y, rect, inset, half, half, keepOut));
            seen.add(p.id);
            const down = !!(p.isDowned && p.canBeRevived);
            const name = this.nameOf(p);
            let m = this.marks.get(p.id);
            if (!m) {
                const el = document.createElement('div');
                el.className = 'partner-marker';
                el.dataset.player = String(p.id);
                el.innerHTML = `${ARROW}<span class="pm-name"></span>`;
                root.appendChild(el);
                m = { el, name: null, down: null, color: null };
                this.marks.set(p.id, m);
            }
            const color = cssColor(p.color);
            if (m.color !== color) { m.el.style.setProperty('--pm-own', color); m.color = color; }
            if (m.name !== name || m.down !== down) {
                m.el.querySelector('.pm-name').textContent = down ? `${name} · down` : name;
                m.el.classList.toggle('down', down);
                m.name = name;
                m.down = down;
            }
            // the arrow points at the partner; the name sits on the screen's side of it
            m.el.style.left = `${at.x.toFixed(1)}px`;
            m.el.style.top = `${at.y.toFixed(1)}px`;
            m.el.style.setProperty('--pm-angle', `${at.angle.toFixed(3)}rad`);
            // the name beside the arrow, straight in from the edge it is on
            const { inward } = sideOf(at.x, at.y, rect, inset);
            m.el.dataset.side = sideOf(at.x, at.y, rect, inset).side;
            const away = 26 * Math.max(0.6, hud);
            m.el.style.setProperty('--pm-label-x', `${(inward[0] * away).toFixed(1)}px`);
            m.el.style.setProperty('--pm-label-y', `${(inward[1] * away).toFixed(1)}px`);
        }
        for (const [id, m] of this.marks) {
            if (!seen.has(id)) { m.el.remove(); this.marks.delete(id); }
        }
    }

    /**
     * Where a player is on the screen (css px), or, for one behind the camera's plane, a far point the way they
     * are: projecting a point behind the camera flips it, and the arrow pointed away from them (the camera
     * looks down at a slant, so a partner far toward the screen's foot is behind it).
     */
    screenPoint(p, cam, rect) {
        const toScreen = (v) => ({ x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height });
        const wx = p.x + p.width / 2, wz = p.y + p.height / 2;
        this.v.set(wx, 0, wz).applyMatrix4(cam.matrixWorldInverse);
        if (this.v.z < -cam.near) return toScreen(this.v.set(wx, 0, wz).project(cam));
        // from a point in front of the camera (this screen's player, else the screen's middle on the ground),
        // a short step toward them gives the way on screen
        const g = this.game;
        const ref = g.player && g.player !== p ? g.player : (g.players || []).find(q => q && q !== p) || p;
        const rx = ref.x + ref.width / 2, rz = ref.y + ref.height / 2;
        const dx = wx - rx, dz = wz - rz, d = Math.hypot(dx, dz) || 1;
        const a = toScreen(this.v.set(rx, 0, rz).project(cam));
        const b = toScreen(this.v.set(rx + dx / d * 40, 0, rz + dz / d * 40).project(cam));
        const sx = b.x - a.x, sy = b.y - a.y, sl = Math.hypot(sx, sy) || 1;
        // far past the edge, from the screen's middle, that way
        const cx = (rect.left + rect.right) / 2, cy = (rect.top + rect.bottom) / 2;
        return { x: cx + sx / sl * 1e5, y: cy + sy / sl * 1e5 };
    }

    /** Where the marker for player `id` is, or null (the downed banner sits beside it). */
    markerOf(id) {
        const m = this.marks.get(id);
        return m ? m.el : null;
    }

    clear() {
        for (const m of this.marks.values()) m.el.remove();
        this.marks.clear();
    }
}

