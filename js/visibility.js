// ==================== FOG OF WAR: WHERE ENEMIES SHOW ====================
// Enemies (their 3D bodies, health bars and minimap dots) show only inside
// a light. Your own light is the cursor light; in co-op each teammate's
// light counts too, so whatever a teammate lights, you see. Online, a
// teammate's light is their cursor light, drawn on your screen where it
// shines on theirs (LightingManager.updateTeammates), of their own size
// (their Light Radius picks). Until their first report says where, and
// for local 2P's Personal Light, it is a circle around them, pushed ahead
// along their aim, where their torch shines.

/** Width of the band where an enemy fades in at a light's edge. */
export const VIS_FADE = 150;
/** How far ahead of a teammate their light's centre sits, as a share of its radius. */
export const TEAMMATE_AHEAD = 0.4;

/** Radius of a player's light: the cursor light's height (300 × upgrades) × 1.8. */
export function visibilityRadius(player) {
    const mult = 1 + ((player && player.lightRadiusBonus) || 0);
    return 300 * mult * 1.8;
}

/** Whether a teammate on this screen carries a light that shows enemies. */
function teammateLit(p, local) {
    if (!p || p === local || p.isBledOut || p.health <= 0) return false;
    // Online, everyone carries a torch; local 2P's second player needs Personal Light
    return !p.netLeft && !!(p.netRemote || p.hasPersonalLight);
}

/**
 * The lights enemies show in, this frame: { x, z, r }[] in world units.
 * @param {object[]} players every player in the run
 * @param {object} local the player this screen's cursor light belongs to
 * @param {{x: number, z: number}|null} cursor the cursor light's target
 */
export function lightSources(players, local, cursor) {
    const out = [];
    if (cursor) out.push({ x: cursor.x, z: cursor.z, r: visibilityRadius(local) });
    for (const p of players || []) {
        if (!teammateLit(p, local)) continue;
        const r = visibilityRadius(p);
        if (p.netLightAt) { out.push({ x: p.netLightAt.x, z: p.netLightAt.z, r }); continue; }
        const cx = p.x + (p.width || 0) / 2;
        const cz = p.y + (p.height || 0) / 2;
        const a = p.angle || 0;
        out.push({ x: cx + Math.cos(a) * r * TEAMMATE_AHEAD, z: cz + Math.sin(a) * r * TEAMMATE_AHEAD, r });
    }
    return out;
}

/**
 * How visible a point is: 1 well inside any light, fading to 0 over the
 * last VIS_FADE of the nearest edge, 0 outside every light.
 */
export function visibilityAt(sources, x, z) {
    let best = 0;
    for (const s of sources) {
        const d = Math.sqrt((x - s.x) ** 2 + (z - s.z) ** 2);
        if (d >= s.r) continue;
        const a = d <= s.r - VIS_FADE ? 1 : (s.r - d) / VIS_FADE;
        if (a > best) best = a;
        if (best >= 1) break;
    }
    return best;
}
