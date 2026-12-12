// The Trophies screen's model (js/ui/Trophies.js): the trophies declared in progress.json, in tiers from easy to hard,
// with what the player holds (Cassette's achievements.list(), plus the ones kept to send later). Pure, so
// tests/unit/trophies.test.mjs runs it in Node. A hidden trophy keeps its words to itself until it is earned.

/** The tiers, in order; every declared trophy that isn't hidden is in exactly one (a unit test holds it). */
export const TIERS = [
    { id: 'easy', title: 'Getting started', ids: ['first-run', 'wave-3', 'kills-100', 'level-10', 'first-upgrade', 'weathered'] },
    {
        id: 'medium', title: 'Going further', ids: ['wave-10', 'kills-500', 'mastery', 'lifeline', 'close-call', 'wave-25',
            'survivor', 'win-plains', 'win-tundra', 'win-wasteland', 'coop-win'],
    },
    { id: 'hard', title: 'The hardest', ids: ['kills-800', 'grandmaster', 'field-medic', 'max-upgrades', 'all-biomes', 'full-squad'] },
];
export const HIDDEN_TIER = { id: 'hidden', title: 'Hidden', note: 'Secret feats, revealed when you earn them' };

/**
 * @param {Array<{id:string,title:string,description:string,hidden?:boolean}>} declared progress.json's achievements
 * @param {Array<{id:string,unlockedAt?:string,unlocks?:number}>} list what Cassette answered (may be [])
 * @param {string[]} kept trophies earned but not yet sent (vh_cassette_pending)
 * @returns {{sections, earned:number, total:number, players:number|null}} players: the base for each trophy's share
 */
export function trophySections(declared, list = [], kept = []) {
    const live = new Map((list || []).map((a) => [a.id, a]));
    const item = (d) => {
        const a = live.get(d.id) || {};
        const pending = !a.unlockedAt && kept.includes(d.id);
        const earned = !!a.unlockedAt || pending;
        const secret = !!d.hidden && !earned;
        return {
            id: d.id, earned, pending, hidden: !!d.hidden,
            title: secret ? 'Hidden trophy' : d.title,
            description: secret ? 'Keep playing to find it.' : d.description,
            at: a.unlockedAt || null,
            unlocks: Number.isFinite(a.unlocks) ? a.unlocks : null,
        };
    };
    const byId = new Map(declared.map((d) => [d.id, d]));
    const sections = TIERS.map((t) => ({
        id: t.id, title: t.title,
        items: t.ids.filter((id) => byId.has(id) && !byId.get(id).hidden).map((id) => item(byId.get(id))),
    }));
    sections.push({ ...HIDDEN_TIER, items: declared.filter((d) => d.hidden).map(item) });
    for (const s of sections) s.earned = s.items.filter((i) => i.earned).length;
    const all = sections.flatMap((s) => s.items);
    return {
        sections: sections.filter((s) => s.items.length), earned: all.filter((i) => i.earned).length, total: all.length,
        players: playerBase(list),
    };
}

/**
 * How many players the shares are of. Cassette gives no total, only each trophy's holders: Into the Void
 * (`first-run`, earned by starting a run) is held by everyone who played, so its count is the total. Players
 * who earned trophies before it existed hold it only after their next run, so the largest count of any trophy
 * stands in when it is higher, and no share passes 100%. Null with no counts (the builds without Cassette).
 */
export function playerBase(list = []) {
    const counts = (list || []).map((a) => a.unlocks).filter(Number.isFinite);
    return counts.length ? Math.max(...counts) : null;
}

/** "12% of players", "0.4% of players", "No one yet": how rare a trophy is, as Steam shows it. */
/** The share of players who hold it, 0 to 1, for the bar under the words; null where there is no base. */
export function shareOf(unlocks, players) {
    if (unlocks === null || unlocks === undefined || !players) return null;
    return Math.max(0, Math.min(1, unlocks / players));
}

export function rarity(unlocks, players) {
    if (unlocks === null || unlocks === undefined) return '';
    if (unlocks === 0) return 'No one yet';
    if (!players) return '';
    const pct = Math.min(100, (unlocks / players) * 100);
    const shown = pct >= 10 ? String(Math.round(pct)) : (Math.round(pct * 10) / 10).toFixed(1).replace(/\.0$/, '');
    return `${shown === '0' ? '<0.1' : shown}% of players`;
}

/** "Dec 12", from an ISO time (the day in UTC, as Cassette stores it). */
export function earnedDay(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || isNaN(d)) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
