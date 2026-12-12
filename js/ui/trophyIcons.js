// Each trophy's own icon on the Trophies screen (js/ui/Trophies.js): line drawings on a 24 box, drawn with a 1.8 stroke
// in the row's colour (gold when earned). Cassette shows no trophy icons, so these are the game's alone.
// tests/unit/trophies.test.mjs holds one for every declared trophy, each different.

const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

export const TROPHY_ICONS = {
    // Getting started
    'first-run': 'M5 21V10a7 7 0 0 1 14 0v11M3 21h18M12 21v-6M9.5 17.5L12 15l2.5 2.5', // a gate, and the way in
    'wave-3': 'M3 20h5v-5h5v-5h5V5h3', // steps up
    'kills-100': `${circle(12, 12, 6)}M12 3v4M12 17v4M3 12h4M17 12h4`, // crosshair
    'level-10': 'M5 12l7-7 7 7M5 19l7-7 7 7', // level up
    'first-upgrade': 'M12 3c3.5 3.5 6 6.5 6 10.5a6 6 0 0 1-12 0c0-2.5 1.2-4.3 2.5-5.5 0 2.5 1.2 3.8 2.5 3.8 0-3.5-1-6.3 1-8.8z', // a soul
    'weathered': 'M7 13a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 6a3.5 3.5 0 0 1 .5 7zM13.5 13L10 17.5h4.5L11 22', // storm cloud and bolt
    // Going further
    'wave-10': 'M3 20V8h3.6v3h3.6V8h3.6v3h3.6V8H21v12zM10 20v-4.5h4V20', // a wall held
    'kills-500': 'M12 22V9M12 9c-1.8-1.2-2.4-3.4-2-6 2 .8 2.8 3 2 6zM12 9c1.8-1.2 2.4-3.4 2-6-2 .8-2.8 3-2 6zM12 13c-2.6-.2-4.4-2-4.6-4.6 2.6.2 4.4 2 4.6 4.6zM12 13c2.6-.2 4.4-2 4.6-4.6-2.6.2-4.4 2-4.6 4.6zM12 17c-2.6-.2-4.4-2-4.6-4.6 2.6.2 4.4 2 4.6 4.6zM12 17c2.6-.2 4.4-2 4.6-4.6-2.6.2-4.4 2-4.6 4.6z', // an ear of wheat, the harvest
    'mastery': 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z', // star
    'lifeline': 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10zM12 9v5M9.5 11.5h5', // heart and cross
    'close-call': 'M3 12h4l2-5 4 10 2-5h6', // a pulse
    'wave-25': `${circle(12, 12, 1.6)}M12 10.4C12 6.5 14.5 3.8 18.5 3.8M13.4 12.8c3.4 1.9 4.6 5.6 2.6 9.1M10.6 12.8c-3.4 1.9-7.2 1-9.2-2.4`, // a vortex into the void
    'survivor': 'M6 3h12M6 21h12M7 3c0 6 10 6 10 9s-10 3-10 9M17 3c0 6-10 6-10 9s10 3 10 9', // hourglass
    'win-plains': `M2 19c3.5-4.5 7.5-4.5 11 0 2.5-2.5 6-2.5 9 0M2 19h20${circle(15.5, 8, 3)}`, // hills under the sun
    'win-tundra': 'M12 2v20M3.3 7l17.4 10M3.3 17l17.4-10M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5M3.9 10.6l3.5-1L6.5 6M20.1 13.4l-3.5 1 .9 3.6M3.9 13.4l3.5 1-.9 3.6M20.1 10.6l-3.5-1 .9-3.6', // snowflake: the tundra
    'win-wasteland': 'M3 8h9a2.5 2.5 0 1 0-2.5-2.5M3 12h14a2.5 2.5 0 1 1-2.5 2.5M3 19.5c3-2.5 6-2.5 9 0s6 2.5 9 0', // wind over dunes
    'coop-win': `${circle(9, 8, 3)}M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .7 3 2.6 3 6`, // two players
    // The hardest
    'kills-800': `M12 3c-4.4 0-8 3.1-8 7.5 0 2.5 1.2 4.2 3 5.3V19h10v-3.2c1.8-1.1 3-2.8 3-5.3C20 6.1 16.4 3 12 3zM10 19v2M14 19v2${circle(9, 11, 1.5)}${circle(15, 11, 1.5)}`, // skull
    'grandmaster': 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z', // crown
    'field-medic': 'M4 8h16v12H4zM9 8V5h6v3M12 11v6M9 14h6', // a medic's bag
    'max-upgrades': `M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z${circle(12, 12, 3)}`, // an eye, awake
    'all-biomes': 'M3 21a9 6.5 0 0 1 18 0zM12 14.5V3M12 3h7l-2 2.5 2 2.5h-7', // a flag planted on the world
    'full-squad': `${circle(7, 5.5, 2.2)}${circle(17, 5.5, 2.2)}${circle(7, 14.5, 2.2)}${circle(17, 14.5, 2.2)}M3 11a4 3 0 0 1 8 0M13 11a4 3 0 0 1 8 0M3 20a4 3 0 0 1 8 0M13 20a4 3 0 0 1 8 0`, // four players
    // Hidden
    'untouchable': `${circle(12, 12, 9.5)}${circle(12, 9.3, 2.3)}M8.3 17a3.7 3.7 0 0 1 7.4 0`, // untouched inside a ring
    'ghost': 'M5 21V10a7 7 0 0 1 14 0v11l-2.3-3.2-2.4 3.2-2.3-3.2-2.3 3.2-2.4-3.2zM9 10h1M14 10h1', // ghost
    'glass-cannon': 'M6.5 3h11v4.5a5.5 5.5 0 0 1-11 0zM12 13v7.5M8 21h8M10.5 3.5l2 3-1.5 1.8 1.2 2', // a cracked glass: power, and fragile
    'self-made': 'M3 6h14c0 2.5 1.5 4 4 4v1.5h-5.5l-1 4h-5l-1-4H6.5C4.5 11.5 3 9.5 3 6zM8 20h8M9.5 15.5L8 20M14.5 15.5L16 20', // an anvil
    'deep-freeze': `M4 4h16v16H4z${circle(12, 9.5, 2.3)}M8 17.5a4 4 0 0 1 8 0M7 4v2.5M17 4v2`, // frozen in a block of ice
};

export const LOCK_ICON = 'M5 11h14v10H5zM8 11V8a4 4 0 0 1 8 0v3';
