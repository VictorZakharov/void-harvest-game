import { SKILLS, skillLevelValues, formatSkillValue } from './skills.js';

// The Survivor's Guide (styles/_guide.scss). Each <section class="guide-sec"> becomes an entry in the side rail
// (js/ui-modals.js builds the rail from the sections' h3s).

const keycap = k => `<kbd class="keycap">${k}</kbd>`;

const ENEMIES = [
    {
        id: 'basic', name: 'Basic', wave: 1, hp: 30, speed: 'Medium', damage: '10',
        text: 'The most common threat. They move straight at you and hit moderately on contact. Easy to kill alone, deadly in swarms.'
    },
    {
        id: 'fast', name: 'Fast', wave: 3, hp: 15, speed: 'Fast', damage: '5',
        text: 'Fragile but quick. They close the distance fast and are hard to avoid, but die easily and give double XP.'
    },
    {
        id: 'shooter', name: 'Shooter', wave: 5, hp: 20, speed: 'Medium', damage: '5 + ranged',
        text: 'The most dangerous foe. They keep their distance and fire at you every 2 seconds. Kill them first.'
    },
    {
        id: 'tank', name: 'Tank', wave: 7, hp: 100, speed: 'Slow', damage: '20',
        text: 'Living walls that soak up damage and hit hard. Slow, but they block escape routes. Killing one gives a lot of XP.'
    },
    {
        id: 'ice', name: 'Ice Shooter', wave: 8, hp: 25, speed: 'Medium-slow', damage: '5 + slow',
        text: 'Each ice bullet slows you by 15% for 1 second, and the slows stack: enough hits freeze you completely. The ❄ count next to your health bar shows your stacks, and the screen frosts over as they build.'
    }
];

const TIPS = [
    'Keep moving. Circle the arena to bunch enemies up behind you, then turn and unload.',
    'Kill Shooters first. Their bullets pile up fast; the melee swarm can wait.',
    'XP orbs are pulled in from 80 pixels away. Kite enemies through uncollected XP to gather it safely.',
    'Health pickups restore 20% of your max HP. Leave them on the ground at full health and come back when you\'re hurt.',
    'Spend your first Souls on Base Health I. More HP means more room for mistakes while you learn.',
    'Watch the ❄ count by your health bar. At 7 stacks you are frozen solid; speed is your best defence.',
    'Esc opens the pause menu. Space is Quick Freeze: the action stops but the battlefield stays in view.'
];

const BUILDS = [
    {
        name: 'Glass Cannon', focus: ['Damage', 'Rapid Fire', 'Multi-Shot', 'Explosive Rounds'],
        text: 'Kill everything before it reaches you. High risk, high reward, and it needs good positioning.'
    },
    {
        name: 'Immortal Tank', focus: ['Max Health', 'Passive Heal', 'Armor', 'Energy Shield'],
        text: 'Very hard to kill. Slower to clear waves, but forgiving. Good for a first win.'
    },
    {
        name: 'Piercing Artillery', focus: ['Multi-Shot', 'Piercing Shots', 'Extended Range', 'Freeze Chance'],
        text: 'Crowd control: your shots tear through whole enemy formations.'
    },
    {
        name: 'Balanced Survivor', focus: ['Offense', 'Defense'],
        text: 'A bit of everything. Flexible and forgiving; the one to start with.'
    }
];

const TIMELINE = [
    { time: '0:00 – 1:15', waves: 'Waves 1–5', phase: 'Early game', text: 'Learn the patterns and stack Damage and Rapid Fire.' },
    { time: '1:15 – 3:45', waves: 'Waves 6–15', phase: 'Mid game', text: 'Shooters and Tanks arrive. Pick defensive skills and crowd control.' },
    { time: '3:45 – 6:15', waves: 'Waves 16–25', phase: 'Late game', text: 'Survival comes first. Prioritise health and regeneration.' },
    { time: '6:15 – 10:00', waves: 'Waves 26–40', phase: 'Endgame', text: 'Extreme difficulty. Just stay alive: victory is at 10:00.' }
];

function skillCard(skill) {
    let description;
    if (skill.id === 'luck') {
        description = `+${skill.baseValue}% health drop chance per level`;
    } else if (skill.levelValues) {
        // 15 / 30 / 45% less damage; with a word among them each number keeps its unit (100% / 300% / Whole map)
        const values = skillLevelValues(skill);
        const hasWord = values.some(v => typeof v === 'string');
        description = hasWord
            ? values.map(v => formatSkillValue(skill, v)).join(' / ')
            : formatSkillValue(skill, values.join(' / '));
    } else {
        const space = skill.unit.startsWith('%') ? '' : ' ';
        description = `+${skill.baseValue}${space}${skill.unit}${skill.maxLevel > 1 ? ' per level' : ''}`;
    }
    const levels = skill.maxLevel || 3;
    return `
        <div class="guide-skill-card ${skill.category || 'defensive'}">
            <div class="guide-skill-icon">${skill.icon}</div>
            <div class="guide-skill-body">
                <h4>${skill.name}</h4>
                <p>${description}</p>
                <p class="guide-skill-desc">${skill.description}</p>
            </div>
            <div class="guide-skill-max">Max ${levels}</div>
        </div>`;
}

function enemyCard(e) {
    return `
        <div class="enemy-card ${e.id}">
            <div class="enemy-card-model"><img data-enemy-model="${e.id}" alt="${e.name}"></div>
            <div class="enemy-card-body">
                <div class="enemy-card-head">
                    <h4>${e.name}</h4>
                    <span class="enemy-card-wave">From wave ${e.wave}</span>
                </div>
                <div class="stat-chips">
                    <span class="stat-chip"><span class="k">Health</span><span class="v">${e.hp}</span></span>
                    <span class="stat-chip"><span class="k">Speed</span><span class="v">${e.speed}</span></span>
                    <span class="stat-chip"><span class="k">Damage</span><span class="v">${e.damage}</span></span>
                </div>
                <p>${e.text}</p>
            </div>
        </div>`;
}

export function getGuideHTML() {
    return `
        <section class="guide-sec" id="guide-welcome">
            <h3>Welcome</h3>
            <p class="guide-lead">The invasion has begun. Waves of hostile entities pour out of the void, and you are
            humanity's last line of defence. Your mission: <span class="hl">survive 10 minutes</span>.</p>
            <p>Each kill makes you stronger. Each death teaches you something new, and the Souls you collect make your
            next attempt start with more power.</p>
        </section>

        <section class="guide-sec" id="guide-objective">
            <h3>Objective</h3>
            <div class="kv-list">
                <div class="kv"><span class="k">Win</span><span class="v">Survive for 10 minutes (600 seconds)</span></div>
                <div class="kv"><span class="k">Lose</span><span class="v">Your health reaches 0</span></div>
                <div class="kv"><span class="k">Grow</span><span class="v">Level up during the run to pick skills; spend Souls between runs on permanent upgrades</span></div>
            </div>
        </section>

        <section class="guide-sec" id="guide-controls">
            <h3>Controls</h3>
            <div class="control-list">
                <div class="control"><span class="keys">${keycap('W')}${keycap('A')}${keycap('S')}${keycap('D')}</span><span>Move</span></div>
                <div class="control"><span class="keys">${keycap('Left mouse')}</span><span>Aim and shoot</span></div>
                <div class="control"><span class="keys">${keycap('Right mouse')}</span><span>Orbit the camera</span></div>
                <div class="control"><span class="keys">${keycap('Scroll')}</span><span>Zoom in and out</span></div>
                <div class="control"><span class="keys">${keycap('Esc')}</span><span>Pause menu</span></div>
                <div class="control"><span class="keys">${keycap('Space')}</span><span>Quick Freeze (tactical pause)</span></div>
            </div>
        </section>

        <section class="guide-sec" id="guide-modes">
            <h3>Game Modes</h3>
            <div class="guide-cards two">
                <div class="guide-card">
                    <h4>Normal game</h4>
                    <p>The standard roguelite run. Every enemy type spawns as the waves progress.</p>
                </div>
                <div class="guide-card">
                    <h4>Custom game</h4>
                    <p>Practice: choose which enemies spawn, the biome, and the skills you start with. Pick a single
                    enemy type to study it, or none for Training mode. Play Again repeats the same setup.</p>
                </div>
            </div>
        </section>

        <section class="guide-sec" id="guide-coop">
            <h3>2 Player Co-op</h3>
            <p>Two survivors, one screen, one light. P1 moves with ${keycap('W')}${keycap('A')}${keycap('S')}${keycap('D')}
            and aims with the mouse; P2 moves with the arrow keys and fires automatically. The mouse steers the shared
            light, so stay inside it together.</p>
            <div class="rule-list">
                <div class="rule"><span class="k">Shared XP</span><span class="v">Every orb either of you picks up counts for both, so you level up together, at the pace of a solo run: each orb gives each of you a share that makes up for the tougher co-op enemies.</span></div>
                <div class="rule"><span class="k">Tougher enemies</span><span class="v">Enemies spawn with 60% more health while both of you are standing.</span></div>
                <div class="rule"><span class="k">Level-up heal</span><span class="v">Levelling up restores a standing player to full health.</span></div>
                <div class="rule"><span class="k">Going down</span><span class="v">At 0 HP a player is downed, not dead, and a rescue marker shows where (with an edge arrow when off-screen). After 30 seconds they bleed out: no more revives or level-ups, and the run goes on with one survivor.</span></div>
                <div class="rule"><span class="k">Reviving</span><span class="v">Stand by your partner and hold ${keycap('E')} (P1) or ${keycap('R-Ctrl')} (P2) for 2 seconds. They get up with 50% HP.</span></div>
                <div class="rule"><span class="k">Down at level-up</span><span class="v">A downed player still gains the level, but skips the skill pick and the heal. Get them up before the next one.</span></div>
                <div class="rule"><span class="k">Game over</span><span class="v">Only when both players are down.</span></div>
                <div class="rule"><span class="k">Friendly fire</span><span class="v">Off by default; turn it on in Custom Game if you like danger.</span></div>
            </div>
        </section>

        <section class="guide-sec" id="guide-enemies">
            <h3>Know Your Enemy</h3>
            <p>Five kinds of hostile entity will hunt you. Learn their patterns to survive.</p>
            ${ENEMIES.map(enemyCard).join('')}
        </section>

        <section class="guide-sec" id="guide-scaling">
            <h3>Difficulty Scaling</h3>
            <div class="callout">
                <span class="callout-number">7.65×</span>
                <span class="callout-text">Enemies have 7.65 times their base stats by wave 40, which is where
                you win.</span>
            </div>
            <div class="rule-list">
                <div class="rule"><span class="k">Every 15 s</span><span class="v">A new wave begins.</span></div>
                <div class="rule"><span class="k">Each wave</span><span class="v">Enemy stats rise by 10%, and they spawn faster.</span></div>
                <div class="rule"><span class="k">Wave 15+</span><span class="v">A further 5% per wave.</span></div>
                <div class="rule"><span class="k">Wave 25+</span><span class="v">A further 10% per wave.</span></div>
                <div class="rule"><span class="k">Wave 12+</span><span class="v">Enemies move 4% faster per wave, up to 60% faster.</span></div>
            </div>
        </section>

        <section class="guide-sec" id="guide-skills">
            <h3>Skills</h3>
            <p>Each level-up offers 3 skills; pick one. The first always levels up a skill you already have, the others are random. Stack them to build your loadout.</p>
            <div class="guide-skills-grid">
                ${SKILLS.map(skillCard).join('')}
            </div>
        </section>

        <section class="guide-sec" id="guide-souls">
            <h3>Souls &amp; Upgrades</h3>
            <p>Death is progress. Souls carry over between runs and buy permanent power.</p>
            <div class="guide-cards two">
                <div class="guide-card">
                    <h4>Earning Souls</h4>
                    <div class="kv-list compact">
                        <div class="kv"><span class="k">Every run</span><span class="v">1 Soul per 5 kills, 2 per level after the first, 1 per Tank</span></div>
                        <div class="kv"><span class="k">Victory</span><span class="v">50 more</span></div>
                        <div class="kv"><span class="k">Custom game</span><span class="v">None banked</span></div>
                    </div>
                </div>
                <div class="guide-card">
                    <h4>Permanent upgrades</h4>
                    <div class="kv-list compact">
                        <div class="kv"><span class="k">Base Damage I</span><span class="v">+10% damage per level, max 5</span></div>
                        <div class="kv"><span class="k">Base Health I</span><span class="v">+10 max HP per level, max 5</span></div>
                        <div class="kv"><span class="k">Base Speed I</span><span class="v">+5% speed per level, max 3</span></div>
                        <div class="kv"><span class="k">XP Boost</span><span class="v">+20% XP per level, max 3</span></div>
                    </div>
                </div>
            </div>
        </section>

        <section class="guide-sec" id="guide-tips">
            <h3>Survival Tips</h3>
            <div class="tips-grid">
                ${TIPS.map((t, i) => `<div class="tip"><span class="tip-n">${String(i + 1).padStart(2, '0')}</span><p>${t}</p></div>`).join('')}
            </div>
        </section>

        <section class="guide-sec" id="guide-builds">
            <h3>Build Archetypes</h3>
            <div class="guide-cards two">
                ${BUILDS.map(b => `
                <div class="guide-card build">
                    <h4>${b.name}</h4>
                    <div class="tag-row">${b.focus.map(f => `<span class="tag">${f}</span>`).join('')}</div>
                    <p>${b.text}</p>
                </div>`).join('')}
            </div>
        </section>

        <section class="guide-sec" id="guide-timeline">
            <h3>Timeline</h3>
            <div class="timeline">
                ${TIMELINE.map(t => `
                <div class="tl-step">
                    <div class="tl-time">${t.time}<span>${t.waves}</span></div>
                    <div class="tl-body"><h4>${t.phase}</h4><p>${t.text}</p></div>
                </div>`).join('')}
            </div>
            <p class="guide-outro">The invasion waits for no one. Every run makes you stronger. Good luck, Survivor.</p>
        </section>
    `;
}
