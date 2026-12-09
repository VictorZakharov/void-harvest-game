// What one XP orb is worth. Pure: tests/unit/xp.test.mjs runs it in Node.
//
// Every player still in the run takes the orb (co-op players level together), boosted by the XP Boost meta
// upgrade: +20% a level. In co-op each takes the orb's share that keeps the party at single player's pace: a party
// of n deals about n players' damage to enemies with coopHealthScale(n) times the health, so it kills about
// n / coopHealthScale(n) as fast as one player does, and each player's share is coopHealthScale(n) / n
// (+60% health a player: 0.8 for two, 0.733 for three, 0.7 for four). The value stays fractional: rounding it per
// orb, as the split once did, made XP Boost level 1 double every orb and levels 2-3 add nothing.
import { coopHealthScale } from './balance.js';

export const XP_BOOST_PER_LEVEL = 0.2;

/** XP each recipient gets from one orb at an XP Boost level, with `party` players standing. */
export function xpPerOrb(boostLevel = 0, party = 1) {
    const n = Math.max(1, party || 1);
    return (1 + XP_BOOST_PER_LEVEL * (boostLevel || 0)) * coopHealthScale(n) / n;
}

/** A sum of fractional XP, kept to 6 decimals so 1.2 five times is exactly 6, not 5.999999. */
export function addXp(xp, amount) {
    return Math.round((xp + amount) * 1e6) / 1e6;
}
