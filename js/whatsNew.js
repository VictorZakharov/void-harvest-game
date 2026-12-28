// What's new: the start screen's What's new list (js/ui/WhatsNew.js), one short line a player-visible PR, read as
// it is by the player. Each entry is 'YYYY-MM-DD PR text': the day it was merged, the PR's number and one line of
// plain words of what the player now sees (a statement, typographic quotes and apostrophes), about 70 characters at
// most, no markup. Kept short because every line
// ships in the game's bundle. A PR adds its own line in its sorted place (by day, then number: never at the end,
// where two PRs would touch the same lines); a PR of tools, tests or docs alone adds none. Lines older than a month
// or so are cleared out now and then, in a PR of their own. tests/unit/whatsNew.test.mjs checks the shape and order.

export const WHATS_NEW = [
    '2026-12-04 19 Music and sound effects rise and fall with the fight',
    '2026-12-04 20 The Upgrades screen shows how many Souls you have',
    '2026-12-05 21 Online co-op lets up to four players fight together',
    '2026-12-06 27 Every menu has a fresh look, and a frame rate counter can be shown',
    '2026-12-06 28 Play by touch on phones and tablets, and install the game',
    '2026-12-06 29 Playing on Cassette earns leaderboard places and trophies',
    '2026-12-06 30 Online lobbies have a Ready button and party chat',
    '2026-12-06 31 Late waves stay smooth with hundreds of enemies',
    '2026-12-06 33 Room codes with digits now work when joining',
    '2026-12-06 34 After you fall, View Scene lets you turn and zoom the camera',
    '2026-12-07 35 Biomes have obstacles, slippery ice and quicksand',
    '2026-12-07 38 Escape no longer unpauses the game while you choose a skill',
    '2026-12-07 39 The minimap has a new look, with a compass ring',
    '2026-12-08 43 Runs start smoothly, with no stutter in the first seconds',
    '2026-12-08 52 XP Boost now gives +20% per level',
    '2026-12-08 54 Players and enemies have new bodies that move limb by limb',
    '2026-12-08 55 The in-run HUD is redesigned, with clearer health and XP bars',
    '2026-12-08 56 Levelling is faster, skills are stronger, and co-op players have more health',
    '2026-12-08 58 Party chat sits above the HUD and fades when quiet',
    '2026-12-08 61 In co-op, each player levels up as fast as in a solo run',
    '2026-12-08 62 Graphics quality can be set to Auto, High or Low',
    '2026-12-09 63 Graphics quality changes apply at once, even mid-run',
    '2026-12-09 64 Profile this spot, in the pause menu, checks how well your device runs the game',
    '2026-12-09 65 The pause menu’s options are gathered under Settings',
    '2026-12-10 69 In co-op, an arrow at the screen’s edge points to each teammate out of view',
    '2026-12-10 70 The minimap shows XP orbs as small dots',
    '2026-12-10 71 Souls can be spent on upgrades without leaving the lobby',
    '2026-12-10 72 In co-op, downed teammates call for help',
    '2026-12-11 74 Picking up your first XP no longer causes a stutter',
    '2026-12-11 76 What’s new: this list and a count of changes since your last visit',
    '2026-12-12 78 17 new trophies, a Trophies screen, and sign-in to keep them on any device',
    '2026-12-13 82 Storms now slow you, and ice slows last as long at any frame rate',
    '2026-12-28 84 Slower phones start on Low graphics, instead of a choppy first minute',
];

/**
 * One entry as its parts.
 * @param {string} line 'YYYY-MM-DD PR text'
 * @returns {{ day: string, pr: number, text: string } | null} null when the line isn't in that shape
 */
export function parseLine(line) {
    const m = /^(\d{4}-\d{2}-\d{2}) (\d+) (\S.*)$/.exec(line);
    return m ? { day: m[1], pr: Number(m[2]), text: m[3] } : null;
}

/**
 * The entries by day, newest day first and newest PR first within a day.
 * @param {readonly string[]} lines
 * @returns {{ day: string, items: { pr: number, text: string }[] }[]}
 */
export function byDay(lines = WHATS_NEW) {
    const days = new Map();
    for (const e of lines.map(parseLine).filter(Boolean)) {
        if (!days.has(e.day)) days.set(e.day, []);
        days.get(e.day).push({ pr: e.pr, text: e.text });
    }
    return [...days.entries()]
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .map(([day, items]) => ({ day, items: items.sort((a, b) => b.pr - a.pr) }));
}

/**
 * How many entries the player hasn't seen.
 * @param {readonly string[]} lines
 * @param {Set<number>} seen the PR numbers of the entries seen
 */
export function unseenCount(lines, seen) {
    return lines.map(parseLine).filter((e) => e && !seen.has(e.pr)).length;
}

/**
 * A day as a heading: "Friday, December 12". Read as a calendar day, so no time zone moves it.
 * @param {string} day 'YYYY-MM-DD'
 */
export function dayHeading(day) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
        weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC'
    });
}
