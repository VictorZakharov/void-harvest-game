// Which skills a level-up offers. Pure: tests/unit/skillOffer.test.mjs runs it in Node.
//
// Slot 1 is always the next level of a skill the player already has (when one can still level up); the other
// slots are random from everything that can. A reroll gives a new set: its slot 1 is another skill the player has
// (one not shown at all when there is one, else any but the last slot 1), and the rest avoid what was just shown,
// falling back to the whole pool when too few are left.

const levelOf = (player, skill) => (player.skills && player.skills[skill.id]) || 0;

/**
 * @param {Array<{id:string, maxLevel?:number}>} pool - skills this player may be offered (already filtered)
 * @param {{skills:Object}} player
 * @param {number} count - how many cards
 * @param {Set<string>} [excludeIds] - on a reroll, the ids shown before, the old slot 1 first
 * @param {() => number} [rng]
 * @returns {Array} the skills offered, slot 1 first
 */
export function pickSkillOffer(pool, player, count, excludeIds = new Set(), rng = Math.random) {
    const upgradable = pool.filter(s => levelOf(player, s) < (s.maxLevel || Infinity));
    const take = (list) => list.splice(Math.floor(rng() * list.length), 1)[0];

    const choices = [];
    const owned = upgradable.filter(s => levelOf(player, s) > 0);
    if (owned.length > 0 && count > 0) {
        const lastFirst = excludeIds.values().next().value;
        const fresh = owned.filter(s => !excludeIds.has(s.id));
        const other = owned.filter(s => s.id !== lastFirst);
        choices.push(take(fresh.length > 0 ? fresh : other.length > 0 ? other : [...owned]));
    }

    const rest = (list) => list.filter(s => !choices.includes(s));
    let others = rest(upgradable.filter(s => !excludeIds.has(s.id)));
    if (others.length < count - choices.length && excludeIds.size > 0) others = rest(upgradable);
    while (choices.length < count && others.length > 0) choices.push(take(others));
    return choices;
}
