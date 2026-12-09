// The pause menu's "Profile this spot": the device times its own frames with each part of the frame taken out in
// turn (js/spotProfile.js), then shows a report to copy. For a device whose GPU can't be timed (a Mali's
// "GPU n/a") and that no lab run reproduces: what costs the frame there, measured there.
//
// Off line only, from the pause menu: the run is paused, so the scene stands still and every step draws the same
// frame. The pause menu is hidden while it runs (it is measured as a part of its own), a card says how far it is,
// and Esc or a tap on the card stops it. Parts are taken out without changing any shader program (no compile
// mid-profile): hidden at draw time (RenderingManager.render's profileHide), shadow maps not redrawn, the pixel
// ratio halved, the HUD made invisible, or the scene not drawn at all.
import { PARTS, schedule, StepTimer, summarize, reportText } from '../spotProfile.js';

/** Top-level scene objects by part (lights are never hidden: that would change every program). */
function sceneParts(game) {
    const scene = game.rendering.scene;
    const named = (test) => scene.children.filter(o => test(o.name || ''));
    const own = {
        ground: game.groundMesh ? [game.groundMesh] : [],
        props: [
            ...(game.obstacleView && game.obstacleView.group ? [game.obstacleView.group] : []),
            ...(game.grassField && game.grassField.meshes ? game.grassField.meshes : []),
        ],
        enemies: [...named(n => n === 'enemyFigures' || n === 'healthBars'),
            ...(game.enemies || []).map(e => e.mesh).filter(m => m && m.parent === scene)],
        heroes: [...named(n => n === 'PlayerGroup'),
            ...(game.players || []).map(p => p.mesh).filter(m => m && m.parent === scene)],
        effects: named(n => /^(shots-|items-|sparks|explosion)/.test(n)),
        weather: game.weatherSystem ? [game.weatherSystem.mesh, game.weatherSystem.particles].filter(Boolean) : [],
    };
    const claimed = new Set(Object.values(own).flat());
    own.rest = scene.children.filter(o => !claimed.has(o));
    // hidden mesh by mesh, never a group: a hero's group holds its light, and a light hidden changes every
    // program (11 compiled mid-profile when the heroes' groups were hidden whole)
    for (const id of Object.keys(own)) own[id] = drawables(own[id]);
    return own;
}

function drawables(roots) {
    const out = [];
    for (const root of roots) root.traverse(o => { if (o.isMesh || o.isPoints || o.isLine || o.isSprite) out.push(o); });
    return out;
}

export class SpotProfiler {
    constructor(game) {
        this.game = game;
        this.active = false;
        this.card = null;
        this.lastReport = null;
    }

    /** Whether it can run now: a run, off line, paused. */
    available() {
        const g = this.game;
        return !g.net && ['paused', 'frozen'].includes(g.state) && !g.warmingShaders && !g.qualityHold;
    }

    start() {
        if (this.active || !this.available()) return false;
        const g = this.game;
        this.active = true;
        this.steps = schedule();
        this.index = -1;
        this.results = [];
        this.hid = {}; // each scene part's objects hidden (the most in one frame): a part that hid nothing says so
        this.cleanup = null;
        g.ui.hidePauseScreen();
        this.showCard();
        this.next(performance.now());
        return true;
    }

    /** Esc or a tap on the card: everything back, the pause menu again. */
    stop() {
        if (!this.active) return;
        this.undo();
        this.active = false;
        this.hideCard();
        this.game.ui.showPauseScreen();
    }

    /** Every game frame, after it is drawn: `interval` since the last, `work` the game's own ms in it. */
    frame(now, interval, work) {
        if (!this.active) return;
        if (document.hidden) { this.stop(); return; }
        if (this.timer.frame(now, interval, work)) {
            const programs = this.programs();
            this.results.push({ id: this.steps[this.index], ...this.timer.result(), compiled: programs - this.stepPrograms });
            this.next(now);
        }
    }

    next(now) {
        this.undo();
        this.index++;
        if (this.index >= this.steps.length) { this.finish(); return; }
        const id = this.steps[this.index];
        this.cleanup = this.apply(id);
        this.timer = new StepTimer(now);
        this.stepPrograms = this.programs();
        const part = PARTS.find(p => p.id === id);
        this.say(`Profiling this spot ${this.index + 1}/${this.steps.length}`,
            part ? (part.adds ? `Timing the frame with ${part.label.toLowerCase()}` : `Timing the frame without: ${part.label} (hidden on purpose)`)
                : 'Timing the whole frame',
            document.body.classList.contains('touch') ? 'Tap to stop' : 'Stop');
        if (this.card) this.card.style.setProperty('--profile-done', String(this.index / this.steps.length));
    }

    programs() {
        const list = this.game.rendering.renderer.info.programs;
        return list ? list.length : 0;
    }

    undo() {
        if (this.cleanup) { this.cleanup(); this.cleanup = null; }
    }

    /** Takes part `id` out (or puts it in); returns what puts it back. */
    apply(id) {
        const g = this.game;
        const r = g.rendering;
        const renderer = r.renderer;
        if (id === 'base') return null;
        if (id === 'shadows') {
            const was = renderer.shadowMap.autoUpdate;
            renderer.shadowMap.autoUpdate = false;
            return () => { renderer.shadowMap.autoUpdate = was; renderer.shadowMap.needsUpdate = true; };
        }
        if (id === 'half') {
            const ratio = renderer.getPixelRatio();
            const set = (v) => { renderer.setPixelRatio(v); if (r.composer) r.composer.setPixelRatio(v); r.onResize(); };
            set(ratio / 2);
            return () => set(ratio);
        }
        if (id === 'hud') {
            document.body.classList.add('profiling-no-hud');
            return () => document.body.classList.remove('profiling-no-hud');
        }
        if (id === 'nothing') {
            r.profileSkip = true;
            return () => { r.profileSkip = false; };
        }
        if (id === 'menu') {
            g.ui.dom.show(g.ui.dom.pauseModal);
            if (this.card) this.card.classList.add('over-menu');
            return () => { g.ui.dom.hide(g.ui.dom.pauseModal); if (this.card) this.card.classList.remove('over-menu'); };
        }
        r.profileHide = () => {
            const list = sceneParts(g)[id] || [];
            this.hid[id] = Math.max(this.hid[id] || 0, list.filter(o => o.visible).length);
            return list;
        };
        return () => { r.profileHide = null; };
    }

    finish() {
        this.active = false;
        const g = this.game;
        const r = g.rendering;
        const gl = r.renderer;
        const ctx = gl.getContext();
        const ext = ctx.getExtension('WEBGL_debug_renderer_info');
        const gpu = ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER);
        const meta = [
            `URL ${location.origin}${location.pathname}`,
            `GPU ${gpu}`,
            `Quality ${r.quality} (${r.qualityWhy}) | canvas ${gl.domElement.width}x${gl.domElement.height}`
            + ` | pixel ratio ${gl.getPixelRatio()} | devicePixelRatio ${window.devicePixelRatio}`,
            `Biome ${g.currentBiome ? g.currentBiome.name : '?'} | wave ${g.wave} | enemies ${(g.enemies || []).filter(e => !e.isDying).length}`
            + ` | players ${(g.players || []).length} | draw calls ${g.frameDraws ? g.frameDraws.calls : '?'}`
            + ` | triangles ${g.frameDraws ? g.frameDraws.tris : '?'}`,
            `UA ${navigator.userAgent}`,
        ];
        const missing = PARTS.filter(p => p.id in this.hid && !this.hid[p.id]);
        this.summary = summarize(this.results.filter(r => !missing.some(p => p.id === r.id)));
        const empty = missing.map(p => p.label);
        if (empty.length) meta.push(`Not in view here, so nothing to take out: ${empty.join(', ')}`);
        this.lastReport = reportText(this.summary, meta);
        this.showResult(this.lastReport);
    }

    // ---- the card ----

    showCard() {
        if (!this.card) {
            const el = document.createElement('div');
            el.id = 'profile-card';
            el.className = 'profile-card';
            el.innerHTML = '<div class="profile-title"></div><div class="profile-step"></div><div class="profile-bar"></div><div class="profile-hint"></div>'
                + '<div class="profile-report" hidden></div><div class="profile-more" hidden>Scroll the report for more</div>'
                + '<div class="profile-actions" hidden>'
                + '<button type="button" class="btn action-btn profile-back"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg><span class="btn-label">Back</span><kbd>Esc</kbd></button>'
                + '<button type="button" class="btn action-btn primary profile-copy"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg><span class="btn-label">Copy report</span></button></div>';
            el.addEventListener('pointerdown', (e) => {
                if (this.active) { e.preventDefault(); e.stopPropagation(); this.stop(); }
            });
            el.querySelector('.profile-copy').addEventListener('click', () => this.copy());
            el.querySelector('.profile-back').addEventListener('click', () => this.close());
            document.body.append(el);
            this.card = el;
        }
        this.card.classList.remove('hidden', 'done');
        this.card.querySelector('.profile-report').hidden = true;
        this.card.querySelector('.profile-actions').hidden = true;
    }

    say(title, step, hint) {
        if (!this.card) return;
        this.card.querySelector('.profile-title').textContent = title;
        this.card.querySelector('.profile-step').textContent = step;
        const el = this.card.querySelector('.profile-hint');
        el.textContent = hint;
        if (hint === 'Stop') { const key = document.createElement('kbd'); key.textContent = 'Esc'; el.append(key); }
    }

    showResult(text) {
        if (!this.card) return;
        this.say('Spot profile', 'Done. Copy the report and send it to the developer', '');
        this.card.classList.add('done');
        const pre = this.card.querySelector('.profile-report');
        // a block a line: a long line wraps under its own hanging indent
        pre.replaceChildren(...text.split('\n').map((line) => {
            const div = document.createElement('div');
            div.textContent = line || ' ';
            return div;
        }));
        pre.hidden = false;
        pre.scrollTop = 0;
        this.card.querySelector('.profile-actions').hidden = false;
        // a report taller than its box says so until it is read to its end (a phone shows half of it)
        const more = this.card.querySelector('.profile-more');
        const check = () => { more.hidden = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 4; };
        if (!this.moreWired) { this.moreWired = true; pre.addEventListener('scroll', check); }
        requestAnimationFrame(check);
    }

    async copy() {
        const btn = this.card && this.card.querySelector('.profile-copy');
        let done = false;
        try {
            await navigator.clipboard.writeText(this.lastReport);
            done = true;
        } catch {
            const ta = document.createElement('textarea');
            ta.value = this.lastReport;
            document.body.append(ta);
            ta.select();
            done = document.execCommand('copy');
            ta.remove();
        }
        const label = btn && btn.querySelector('.btn-label');
        if (label) label.textContent = done ? 'Copied' : 'Copy failed';
    }

    /** The result's Back (or Esc): the pause menu again. */
    close() {
        this.hideCard();
        this.game.ui.showPauseScreen();
    }

    hideCard() {
        if (!this.card) return;
        this.card.classList.add('hidden');
        const label = this.card.querySelector('.profile-copy .btn-label');
        if (label) label.textContent = 'Copy report';
    }

    /** Whether the result card is up (Esc closes it). */
    showingResult() {
        return !!(this.card && !this.card.classList.contains('hidden') && this.card.classList.contains('done'));
    }
}
