// What one XP orb is worth. Pure: tests/unit/xp.test.mjs runs it in Node.
//
// Every player still in the run takes the whole orb (co-op players level together), boosted by the XP Boost meta
// upgrade: +20% a level. The value stays fractional (1.2, 1.4, 1.6): rounding it per orb, as the split once did,
// made level 1 double every orb and levels 2-3 add nothing.

export const XP_BOOST_PER_LEVEL = 0.2;

/** XP each recipient gets from one orb at an XP Boost level. */
export function xpPerOrb(boostLevel = 0) {
    return 1 + XP_BOOST_PER_LEVEL * (boostLevel || 0);
}

/** A sum of fractional XP, kept to 6 decimals so 1.2 five times is exactly 6, not 5.999999. */
export function addXp(xp, amount) {
    return Math.round((xp + amount) * 1e6) / 1e6;
}
