import { CANVAS_WIDTH, CANVAS_HEIGHT, ENEMY_SPRITE_COLORS } from '../constants.js';
import { lightSources, visibilityAt, visibilityRadius } from '../visibility.js';
import { activeField } from '../world/obstacles.js';

/** Least time between two pictures of the minimap */
const MIN_REDRAW_MS = 12;

/** The radar's face (after the HUD design): dark glass, lighter at the middle, its grid faint cyan */
const FACE_MID = 'rgba(62, 90, 108, 0.8)';
const FACE_RIM = 'rgba(26, 36, 50, 0.9)';
const GRID = 'rgba(120, 205, 225, 0.2)';
/** The grid's rings, as shares of the radius */
const GRID_RINGS = [0.36, 0.68];
/** Props near the player: grey dots, as the design shows them */
const PROP_DOT = 'rgba(175, 190, 200, 0.42)';
/** Pools on the radar: a faint disc and its rim (ice glazed blue, quicksand the dry crust's amber) */
const POOLS = {
    ice: { fill: 'rgba(110, 160, 210, 0.16)', rim: 'rgba(140, 190, 235, 0.55)' },
    quicksand: { fill: 'rgba(170, 130, 80, 0.16)', rim: 'rgba(200, 160, 100, 0.55)' }
};

/** A prop's radius on the map: a tree's crown past its trunk, a pine's boughs */
function propSize(s) {
    if (s.kind === 'tree') return s.h < 40 ? s.r * 0.9 : s.r * 3;
    if (s.kind === 'pine') return s.r * 2.5;
    if (s.kind === 'cactus') return s.r * 1.8;
    return s.r;
}

/** A downed teammate's colour: the edge arrow's red (styles/_hud.scss .partner-marker.down) */
const DOWNED_COLOR = '#ff3b3b';

/** Past this many map radii a drop or a teammate off the map gets no marker on the rim */
const PIP_REACH = 4;

/** A weapon's rim marker: the drop's blue, lighter, to stand out on the dark bezel */
const WEAPON_PIP = '#6cb4ff';

// Drops on the map: each its own shape as well as its colour (the green and blue of Item.js's meshes, lighter)
const DROPS = {
    // small plain dots, no dark edge: the many orbs read as a sprinkle, not as markers to chase
    xp: { color: '#7dffa8', r: 1.5, shape: 'dot', plain: true }, // pale, to stand off the green grass
    weapon: { color: '#6cb4ff', r: 3.4, shape: 'diamond' },
    health: { color: '#ffffff', r: 3.2, shape: 'cross' },
    other: { color: '#ffffff', r: 2.5, shape: 'diamond' }
};

/**
 * Circular radar minimap (top-right HUD).
 *
 * Shows, relative to Player 1 and rotated to match camera yaw:
 * - Enemies: only when inside a light, the cursor's or a teammate's (fog of war respected,
 *   with the same fade band as EnemyInstancedRenderer)
 * - Enemy projectiles ("shots fired" at the player)
 * - Powerups/items: always visible, regardless of fog of war
 * - Players: dot + facing cone
 * - Arena boundary and the light circles (cursor, teammates) for orientation
 *
 * World coverage scales with the Light Radius upgrade (more world shown
 * in the same physical widget size).
 */
export class MinimapSystem {
    constructor(game, container, canvas) {
        this.game = game;
        this.container = container;
        this.canvas = canvas;

        // Fixed physical size (the scope inside the ring); backing store at 2x for crispness
        this.size = 168;
        // the bezel's ring and its north, turned with the camera (restyled only when it turns)
        this.bezel = container.querySelector('.mm-bezel');
        this.bezelYaw = null;
        // the plate under it, named for the run's place
        this.plate = container.querySelector('.mm-plate');
        this.place = container.querySelector('.mm-place');
        this.placeName = null;
        this.dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = this.size * this.dpr;
        this.canvas.height = this.size * this.dpr;
        // Drawn on the CPU (willReadFrequently): small enough to draw and send
        // each frame for well under a millisecond, while on the GPU its first
        // frame compiled the browser's drawing pipelines (110-160 ms) as the
        // run started
        this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }

    /**
     * Effective enemy-visibility radius around the cursor light.
     * Mirrors EnemyInstancedRenderer: lightHeight(300 * mult) * 1.8.
     */
    getVisibilityRadius(player) {
        return visibilityRadius(player);
    }

    update() {
        const game = this.game;
        const playing = game.state === 'playing' || game.state === 'paused';
        this.container.classList.toggle('hidden', !playing);
        if (!playing) return;

        const player = game.player;
        if (!player) return;

        const name = (game.currentBiome && game.currentBiome.name) || '';
        if (this.place && name !== this.placeName) {
            this.placeName = name;
            this.place.textContent = name;
            this.plate.hidden = !name;
            // an even width, so the plate sits on whole pixels under the dial and its slanted ends stay smooth
            // (read once a place, not every frame)
            this.plate.style.width = '';
            if (name) this.plate.style.width = `${Math.ceil(this.plate.offsetWidth / 2) * 2 + 2}px`;
        }

        // At most about 72 times a second (every other frame at 144 Hz, every frame at 60): each new picture of
        // this canvas costs the browser its upload and compositing too, 2-3 ms a frame with a late run's swarm
        const now = performance.now();
        if (now - (this.drawnAt || 0) < MIN_REDRAW_MS) return;
        this.drawnAt = now;

        const ctx = this.ctx;
        const dpr = this.dpr;
        const size = this.size;
        const half = size / 2;

        const bounds = player.getBounds();
        const cx = bounds.centerX;
        const cy = bounds.centerY;

        // Coverage scales with light radius upgrade; widget size stays fixed
        const visRadius = this.getVisibilityRadius(player);
        const worldRadius = visRadius * 1.5;
        const scale = half / worldRadius;

        // Rotate world so minimap "up" matches screen "up" (inverse of camYaw)
        const yaw = game.rendering.camYaw || 0;
        if (this.bezel && yaw !== this.bezelYaw) {
            this.bezelYaw = yaw;
            this.bezel.style.transform = `rotate(${yaw}rad)`;
            this.bezel.style.setProperty('--mm-upright', `${-yaw}rad`);
        }
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        const toMap = (wx, wy) => {
            const dx = wx - cx;
            const dy = wy - cy;
            return {
                x: half + (c * dx - s * dy) * scale,
                y: half + (s * dx + c * dy) * scale
            };
        };

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size, size);

        // Circular clip
        ctx.save();
        ctx.beginPath();
        ctx.arc(half, half, half - 1, 0, Math.PI * 2);
        ctx.clip();

        // The face: dark glass, lighter at the middle, then the grid (rings and eight spokes, turned with the
        // camera so its north spoke meets the ring's N), the pools as faint rings and the props near the player as
        // grey dots
        if (!this.face) {
            this.face = ctx.createRadialGradient(half, half, 0, half, half, half);
            this.face.addColorStop(0, FACE_MID);
            this.face.addColorStop(1, FACE_RIM);
        }
        ctx.fillStyle = this.face;
        ctx.fillRect(0, 0, size, size);
        ctx.strokeStyle = GRID;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const k of GRID_RINGS) {
            ctx.moveTo(half + half * k, half);
            ctx.arc(half, half, half * k, 0, Math.PI * 2);
        }
        for (let i = 0; i < 4; i++) {
            const a = yaw + i * Math.PI / 4, ux = Math.cos(a) * half, uy = Math.sin(a) * half;
            ctx.moveTo(half - ux, half - uy);
            ctx.lineTo(half + ux, half + uy);
        }
        ctx.stroke();

        const field = activeField();
        const lights = lightSources(game.players, player, game.lighting.getCursorTarget());
        if (field) {
            ctx.lineWidth = 1;
            for (const z of field.zones) {
                const look = POOLS[z.kind];
                if (!look) continue;
                const p = toMap(z.x, z.y), r = z.r * scale;
                if (p.x + r < 0 || p.x - r > size || p.y + r < 0 || p.y - r > size) continue;
                ctx.beginPath();
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                ctx.fillStyle = look.fill;
                ctx.fill();
                ctx.strokeStyle = look.rim;
                ctx.stroke();
            }
            ctx.fillStyle = PROP_DOT;
            ctx.beginPath();
            for (const sd of field.solids) {
                const p = toMap(sd.x, sd.y);
                if (p.x < -6 || p.x > size + 6 || p.y < -6 || p.y > size + 6) continue;
                const r = Math.min(4, Math.max(2.2, propSize(sd) * scale * 0.5));
                ctx.moveTo(p.x + r, p.y);
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
            }
            ctx.fill();
        }

        // the edge of play: a pale hairline, so where play stops reads on the radar
        const edge = new Path2D();
        if (field && field.boundary) {
            const bd = field.boundary, n = bd.radii.length;
            for (let i = 0; i <= n; i += 2) {
                const th = ((i % n) / n) * Math.PI * 2, r = bd.radii[i % n];
                const pt = toMap(bd.cx + Math.cos(th) * r, bd.cy + Math.sin(th) * r);
                if (i === 0) edge.moveTo(pt.x, pt.y); else edge.lineTo(pt.x, pt.y);
            }
        } else {
            const b0 = toMap(0, 0), b1 = toMap(CANVAS_WIDTH, 0), b2 = toMap(CANVAS_WIDTH, CANVAS_HEIGHT), b3 = toMap(0, CANVAS_HEIGHT);
            edge.moveTo(b0.x, b0.y); edge.lineTo(b1.x, b1.y); edge.lineTo(b2.x, b2.y); edge.lineTo(b3.x, b3.y);
        }
        edge.closePath();
        ctx.strokeStyle = 'rgba(235, 245, 255, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke(edge);

        // depth: the face darkens towards the bezel
        if (!this.rim) {
            this.rim = ctx.createRadialGradient(half, half, half * 0.55, half, half, half);
            this.rim.addColorStop(0, 'rgba(0, 0, 0, 0)');
            this.rim.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
        }
        ctx.fillStyle = this.rim;
        ctx.fillRect(0, 0, size, size);
        // and a faint inner rim, 5 px inside the bezel's ring, as drawn
        ctx.strokeStyle = 'rgba(150, 200, 215, 0.2)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(half, half, half - 5.5, 0, Math.PI * 2);
        ctx.stroke();
        // Players' facing cones, growing out of their dot, under the other dots (over them, the foe right in
        // front was the one dimmed). An arrowhead in their place was tried three ways (a swallow-tailed
        // chevron, a short triangle, a notched dart) and each read as pointing backwards at some angle; one fixed
        // pointing up the screen said nothing the cone doesn't.
        for (const p of game.players) {
            if (!p || p.health <= 0) continue;
            const pb = p.getBounds();
            const pos = toMap(pb.centerX, pb.centerY);
            if (Math.hypot(pos.x - half, pos.y - half) > half - 6) continue; // off the map: a marker on the rim
            const a = p.angle + yaw;
            const grad = ctx.createRadialGradient(pos.x, pos.y, 2, pos.x, pos.y, 74);
            grad.addColorStop(0, this.rgba(p.color || '#00ffff', 0.6));
            grad.addColorStop(1, this.rgba(p.color || '#00ffff', 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(pos.x, pos.y);
            ctx.arc(pos.x, pos.y, 74, a - 0.31, a + 0.31);
            ctx.closePath();
            ctx.fill();
        }

        // The dots are drawn a path a colour (and a fade step), one fill each: a fill a dot made the minimap
        // 5 ms of a frame with a late run's 1,500 drops and 500 foes on the map
        // A dot on a half pixel another dot of its colour already covers is skipped (a pile of drops is one dot)
        const dots = this.dots || (this.dots = new Map());
        for (const d of dots.values()) { d.n = 0; d.seen.clear(); }
        // shape: 'dot' for foes and shots, a 'diamond' or a 'cross' for drops (by colour alone, a health pack
        // read as a red foe and a weapon as an ice-blue one)
        const dot = (color, alpha, x, y, r, shape = 'dot') => {
            const key = `${color}|${alpha}|${shape}`;
            let d = dots.get(key);
            if (!d) dots.set(key, d = { color, alpha, shape, xs: [], n: 0, seen: new Set() });
            const cell = Math.round(x * 2) * 1024 + Math.round(y * 2);
            if (d.seen.has(cell)) return;
            d.seen.add(cell);
            d.xs[d.n * 3] = x; d.xs[d.n * 3 + 1] = y; d.xs[d.n * 3 + 2] = r;
            d.n++;
        };
        // outlined: a dark edge round each dot, so foes read on the light wash and the shaded water alike
        const flush = (outlined = false) => {
            for (const d of dots.values()) {
                if (!d.n) continue;
                ctx.fillStyle = d.color;
                ctx.globalAlpha = d.alpha;
                ctx.beginPath();
                for (let i = 0; i < d.n * 3; i += 3) {
                    const x = d.xs[i], y = d.xs[i + 1], r = d.xs[i + 2];
                    if (d.shape === 'diamond') {
                        ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
                    } else if (d.shape === 'cross') {
                        const b = r * 0.38;
                        ctx.rect(x - r, y - b, r * 2, b * 2);
                        ctx.rect(x - b, y - r, b * 2, r * 2);
                    } else {
                        ctx.moveTo(x + r, y);
                        ctx.arc(x, y, r, 0, Math.PI * 2);
                    }
                }
                if (outlined) {
                    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
                    ctx.lineWidth = 2; // half of it outside the mark: foes too (unedged, orange ones sank into the sand)
                    ctx.stroke();
                }
                ctx.fill();
                d.n = 0;
            }
            ctx.globalAlpha = 1;
        };

        // Items/powerups: always visible, ignore fog of war
        // Past the map's edge a weapon, a health pack while hurt, or a teammate gets a marker on the rim pointing
        // its way (one a colour a few degrees), fainter the farther it is
        const pips = this.pips || (this.pips = []);
        pips.length = 0;
        const pipSeen = this.pipSeen || (this.pipSeen = new Set());
        pipSeen.clear();
        const offMap = (color, x, y) => {
            const dx = x - half, dy = y - half, d = Math.hypot(dx, dy);
            if (d <= half - 6) return false;
            if (d > half * PIP_REACH) return true;
            const key = `${color}|${Math.round(Math.atan2(dy, dx) * 12)}`;
            if (!pipSeen.has(key)) {
                pipSeen.add(key);
                pips.push({ color, ux: dx / d, uy: dy / d, alpha: 1 - 0.3 * Math.min(1, (d - half) / (half * (PIP_REACH - 1))) });
            }
            return true;
        };
        const hurt = player.health < player.maxHealth;

        // Enemies: fog of war applies (same rule + fade band as the 3D renderer; its fade in 10 steps)
        if (lights.length > 0) {
            for (const enemy of game.enemies) {
                if (enemy.isDying) continue; // corpses are not threats
                const alpha = visibilityAt(lights, enemy.x, enemy.y);
                if (alpha < 0.3) continue; // the fade's faint fringe read as dirt on the glass

                const p = toMap(enemy.x + enemy.width / 2, enemy.y + enemy.height / 2);
                if (p.x < -4 || p.x > size + 4 || p.y < -4 || p.y > size + 4) continue;

                const col = ENEMY_SPRITE_COLORS[enemy.type];
                dot(col ? col.main : '#ff0000', Math.max(0.6, Math.ceil(alpha * 5) / 5), p.x, p.y, enemy.type === 'tank' ? 3.6 : 2.7);
            }
            flush(true);
        }

        // drops over the foes (under them, a foe on a weapon merged into one blot)
        const items = game.itemManager ? game.itemManager.items : [];
        // the plain ones (XP) first, without the edge, then the rest outlined over them
        for (const plain of [true, false]) {
            for (const item of items) {
                const look = DROPS[item.type] || DROPS.other;
                if (!!look.plain !== plain) continue;
                const p = toMap(item.x, item.y);
                if ((item.type === 'weapon' || (item.type === 'health' && hurt)) && offMap(item.type === 'health' ? 'health' : WEAPON_PIP, p.x, p.y)) continue;
                if (p.x < -4 || p.x > size + 4 || p.y < -4 || p.y > size + 4) continue;
                dot(look.color, 1, p.x, p.y, look.r, look.shape);
            }
            flush(!plain);
        }

        // Enemy projectiles (player shots intentionally excluded)
        const bullets = game.bulletManager ? game.bulletManager.bullets : [];
        for (const bullet of bullets) {
            if (bullet.isPlayer) continue;
            const p = toMap(bullet.x, bullet.y);
            if (p.x < -2 || p.x > size + 2 || p.y < -2 || p.y > size + 2) continue;
            dot('#ff8844', 1, p.x, p.y, 1.2);
        }
        flush();

        // Players: facing cone + dot
        for (const p of game.players) {
            // a teammate down (and still revivable) stays on the map, in the downed red of the edge arrow
            // (js/ui/PartnerMarkers.js), larger, so the way to them reads here too
            const down = !!(p && p.isDowned && p.canBeRevived);
            if (!p || (p.health <= 0 && !down)) continue;
            const pb = p.getBounds();
            const pos = toMap(pb.centerX, pb.centerY);
            const color = down ? DOWNED_COLOR : (p.color || '#00ffff');
            if (p !== player && offMap(color, pos.x, pos.y)) continue;

            // Player: their dot (its cone drawn above, under the other dots), a dark edge then a white one, so
            // it stays apart from a foe dot touching it
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, down ? 5 : 3.5, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = down ? 2 : 1;
            ctx.stroke();
            ctx.fill();
            if (down) {
                // a white cross, as on the edge arrow: a teammate down, not a bigger foe
                ctx.fillStyle = '#fff';
                ctx.fillRect(pos.x - 0.75, pos.y - 3, 1.5, 6);
                ctx.fillRect(pos.x - 3, pos.y - 0.75, 6, 1.5);
            }
        }

        // the rim's markers just inside the bezel, a dark edge round each: a wedge pointing out, blue for a weapon,
        // white for a health pack (a red one read as a foe; a cross, as a second pack close by), a teammate's colour
        ctx.lineJoin = 'round';
        for (const q of pips) {
            ctx.globalAlpha = q.alpha;
            ctx.beginPath();
            const tip = half - 2, back = tip - 8, w = 4.5;
            ctx.moveTo(half + q.ux * tip, half + q.uy * tip);
            ctx.lineTo(half + q.ux * back - q.uy * w, half + q.uy * back + q.ux * w);
            ctx.lineTo(half + q.ux * back + q.uy * w, half + q.uy * back - q.ux * w);
            ctx.closePath();
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = q.color === 'health' ? '#ffffff' : q.color;
            ctx.fill();
        }
        ctx.globalAlpha = 1;

        ctx.restore();
    }

    /** '#rrggbb' -> 'rgba(r,g,b,a)' */
    rgba(hex, a) {
        const n = parseInt(hex.replace('#', ''), 16);
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }
}
