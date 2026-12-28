// What a run earned on Cassette's boards and trophies, from its end state alone, and the frame-rate
// section names. No browser or webpack needed: tests/unit/cassetteResults.test.mjs runs it in Node.

export const BIOME_WINS = { neutral: 'win-plains', snow: 'win-tundra', desert: 'win-wasteland' };
// Skills a Glass Cannon run never picks: the ones that keep a player alive
export const TANKY_SKILLS = ['health', 'armor', 'regen', 'shield'];
export const MEDIC_REVIVES = 5;
export const GRANDMASTER_SKILLS = 3;
// Deep Freeze: frozen in place (ice slows adding up to 100%) this long, in gameTime units (60 a HUD second)
export const DEEP_FREEZE_TIME = 2 * 60;
// The boards' bounds in progress.json (a unit test holds them equal). A run spawns one enemy per
// spawn tick, at most about 890 in its 10 minutes, so no honest run passes 1000 kills.
export const KILLS_MAX = 1000;
export const SURVIVAL_MAX = 600000; // the full 10 minutes, in ms

/** gameTime counts 60 units per HUD second. */
const runMs = (gameTime) => Math.round(gameTime / 60 * 1000);

/**
 * What a run earned, from its end state alone (pure, unit-tested).
 * @returns {{ ranked: boolean, coop: boolean, scores: Object<string, number>, trophies: string[], meta: string }}
 */
export function runResults({ victory, wave, kills, gameTime, biomeId, biomeName, coop, custom, training, players = 1, online = false, tanky = true, upgraded = true }) {
    const ranked = !custom && !training;
    if (!ranked) return { ranked, coop, scores: {}, trophies: [], meta: '' };
    const scores = {
        [coop ? 'kills-coop' : 'kills-solo']: Math.max(0, Math.min(KILLS_MAX, Math.floor(kills))),
        survival: Math.max(0, Math.min(SURVIVAL_MAX, runMs(gameTime))),
    };
    const trophies = [];
    if (wave >= 3) trophies.push('wave-3');
    if (kills >= 100) trophies.push('kills-100');
    if (wave >= 10) trophies.push('wave-10');
    if (wave >= 25) trophies.push('wave-25');
    if (kills >= 500) trophies.push('kills-500');
    if (kills >= 800) trophies.push('kills-800');
    if (victory) {
        trophies.push('survivor');
        if (BIOME_WINS[biomeId]) trophies.push(BIOME_WINS[biomeId]);
        if (coop) trophies.push('coop-win');
        if (online && players >= 4) trophies.push('full-squad');
        if (!tanky) trophies.push('glass-cannon');
        if (!upgraded) trophies.push('self-made');
    }
    const meta = `${biomeName || ''} · ${victory ? 'survived' : `wave ${wave}`}`.trim();
    return { ranked, coop, scores, trophies, meta, biomeId };
}

/** The last wave of each band of waves a section names. */
const WAVE_BANDS = [3, 10, 20, 30];

/** `1-3`, `4-10`, `11-20`, `21-30`, `31-up` */
function waveBand(wave) {
    const i = WAVE_BANDS.findIndex((last) => wave <= last);
    if (i < 0) return `${WAVE_BANDS.at(-1) + 1}-up`;
    return `${i ? WAVE_BANDS[i - 1] + 1 : 1}-${WAVE_BANDS[i]}`;
}

/**
 * Frame-rate section for a moment of the game: `menu`; playing, `high.solo.wave-4-10` or `low.coop.wave-31-up`;
 * and the run's frames that aren't play, `high.loading`, `low.levelup`, `low.paused`. The render quality leads:
 * a phone that stayed slow on Dec 24 couldn't be told to have been on High or Low, playing or paused. Waves go
 * in bands because Cassette keeps 50 section names a day and 30 a play: with the quality, each wave its own
 * would pass both.
 * @param {string} state game.state
 * @param {{quality?: 'high'|'low', loading?: boolean, levelUp?: boolean, held?: boolean}} [now]
 */
export function sectionName(state, wave, coop, { quality = 'high', loading = false, levelUp = false, held = false } = {}) {
    // Level-ups and the pause menu are 'paused', Quick Freeze is 'frozen'
    if (state !== 'playing' && state !== 'paused' && state !== 'frozen') return 'menu';
    if (loading) return `${quality}.loading`;
    if (levelUp) return `${quality}.levelup`;
    if (state !== 'playing' || held) return `${quality}.paused`;
    return `${quality}.${coop ? 'coop' : 'solo'}.wave-${waveBand(wave)}`;
}

/**
 * The one section an automated browser reports, from load to close, whatever it plays. Cassette's
 * health reports then separate those sessions (the owner's headless checks) from players'. A fixed
 * name, never a prefix on the wave names: Cassette keeps 50 section names a day and 30 a play.
 */
export const AUTO_SECTION = 'auto';

/** The section Cassette is told of: `section`, or `auto` whatever it is under an automated browser. */
export const reportedSection = (section, automated) => (automated ? AUTO_SECTION : section);

/**
 * The events for the waves a run has newly reached: `wave_2` .. `wave_N` (a run starts at wave 1, which
 * run_start stands for). One name a wave, so Cassette's funnels show how many runs reached each wave.
 * A run is 40 waves of 15 s, under Cassette's 100 new event names a play.
 */
export function waveEvents(fromWave, toWave) {
    const names = [];
    for (let w = Math.max(2, fromWave + 1); w <= toWave; w++) names.push(`wave_${w}`);
    return names;
}

/**
 * Why a run ended without a death or a win: the pause menu's Main Menu or Restart, the tab closed, or
 * a new run begun while it was on by any other way ('other').
 */
export const QUIT_REASONS = ['menu', 'restart', 'closed', 'other'];
