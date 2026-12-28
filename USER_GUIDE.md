# Void Harvest - User Guide

Welcome to Void Harvest, a fast-paced 3D twin-stick roguelite where you fight waves of enemies, level up, and unlock permanent upgrades!

## Table of Contents
- [Getting Started](#getting-started)
- [Game Objective](#game-objective)
- [Game Modes](#game-modes) (including [Online Co-op](#online-co-op-up-to-4-players))
- [Controls](#controls)
- [Game Mechanics](#game-mechanics)
- [Enemy Types](#enemy-types)
- [Skills](#skills)
- [Meta Progression](#meta-progression)
- [Stats & Tracking](#stats--tracking)
- [Tips & Strategy](#tips--strategy)

## Getting Started

### Where to Play
- In your browser at [vh.wellscoped.dev](https://vh.wellscoped.dev/), or on [Cassette](https://cassette.gg/g/void-harvest).
- On a phone or tablet the site offers an **Install** button to add the game to your home screen.
- **What's new**, beside the Guide on the start screen, lists the game's recent changes by day. Its count shows how many came since you last opened it.
- **Trophies**: 28 of them, from easy to very hard, earned wherever you play. On Cassette they go to your Cassette account (signed in); elsewhere this browser keeps them, and **Sign in** on the Trophies screen (with Google) keeps them on your account too, so they follow you to any browser or device: signing in adds the trophies this browser holds to your account, and those you earn signed in are your account's (signed out, the browser shows its own again). Souls and upgrades stay with the browser, so the upgrade trophies go to whoever is signed in on it. The game's server keeps only an account id from Google and your trophies; your email stays in your browser, to show who is signed in. Custom games and training earn none. The **Trophies** button on the start screen lists them all by tier, with the ones you hold and the day you earned each; on Cassette and on the site, also the share of players who hold each, as on Steam (on the site, of players with an account).
  - *Getting started:* reach wave 3, kill 100 in a run, reach level 10, buy an upgrade with souls, live through a storm.
  - *Going further:* waves 10 and 25, 500 kills, a skill at its top level, all 10 minutes, a win in each biome, a revive, a co-op win, and dropping below 10% health but living to the next wave.
  - *The hardest:* 800 kills in a run, three skills at their top level in one run, a win in every biome, every upgrade at its top level, five revives in a run, and a win online with four players.
  - *Hidden:* five more, for niche feats; Cassette shows them once earned.
- To run it from the source: `npm install`, then `npm run dev` (opens http://localhost:3000).

### First Run
- Click **Start Game** to begin
- Move with WASD; autoshoot fires at the nearest enemy, or hold the left mouse button to aim and shoot yourself
- Kill enemies and collect the XP they drop
- Level up and choose skills
- Survive until the clock reads 10:00 to win!

## Game Objective

**Win Condition:** Survive until the in-game clock reaches **10:00**.

**Lose Condition:** Your health reaches 0 (in co-op: when every player is down).

**About the clock:** the clock at the top of the screen is game time, and it runs faster than a wall clock. A full run takes about 5 real minutes on the **Fast** game speed (the default), about 5.5 on **Med** and about 8.5 on **Slow**. Every time in this guide is game-clock time.

**Progression:**
1. Kill enemies to gain experience (XP)
2. Level up to choose skills
3. Earn Souls from each run
4. Spend Souls on permanent upgrades
5. Start new runs with stronger base stats

## Game Modes

### Normal Game
- **Start Game** on the main menu.
- Enemy types are introduced as the waves progress (Basic → Fast → Shooter → Tank → Ice Shooter).
- Each run takes place in a random biome, never the same one twice in a row.

### Custom Game
- **Access:** the gear button next to **Start Game**.
- **Enemies:** toggle each enemy type on or off (or **Select all**). Pick one type to practise against it.
  - **Training mode:** with no enemy type selected you get a field of training dummies, 5 of each type with wave-1 health. They stand still and respawn when killed; dummy Shooters fire, but dummy shots do no harm.
- **Spawning:** set the spawn rate (enemies per second, fixed for the whole run) and the most enemies alive at once.
- **Mode:** play as 2-player local co-op, optionally with friendly fire.
- **Biome:** pick Plains, Tundra or Wasteland, or Random. **Debug weather** starts the run in a storm.
- **Starting skills:** left-click a skill to raise its level, right-click to lower it (on touch: tap and hold).
- **Game Speed:** Slow, Med or Fast.
- Custom games bank **no Souls**.
- **Restart** from the pause menu returns to the setup screen with your choices kept; **Play Again** after a run restarts with the same setup.

### 2-Player Co-op (local)
- **Access:** the **2P** button on the main menu. Each player picks a colour in the lobby.
- **Type:** two players on one keyboard and mouse, one shared screen.
- **Gameplay:**
  - The camera follows the players between them; stay inside the light together. The mouse steers the shared light.
  - P1 moves with WASD and aims with the mouse (or autoshoot). P2 moves with the arrow keys and always fires automatically at the nearest enemy.
  - **Shared XP:** every XP orb either player picks up counts for both, so you level up together and each picks a skill in turn. Co-op enemies have more health (+60% a player beyond the first), so each orb gives each player a share that keeps leveling at a solo run's pace: 0.8 of an orb with two players, 0.73 with three, 0.7 with four.
  - **Light skills:** P1 can take Light Radius; P2 gets **Personal Light** instead.
  - **Tougher enemies:** an enemy spawns with **60% more health** for each player standing beyond the first.
  - **Partner off screen:** an arrow on the screen's edge points at each teammate out of view, in their colour, with their name. Several teammates the same way stack side by side along the edge, those down first.
  - **Downed, not dead:** at 0 HP a player is downed and a rescue call shows where. Off screen, their edge arrow grows large and dark, outlined in their colour with a cross of their colour, pulsing, and the call sits beside it on the same edge (each downed teammate gets their own call, with their name and its border in their colour); the minimap shows them as a large red dot. After **30 seconds** they bleed out and can no longer be revived or level up; the run goes on with one survivor.
  - **Revive:** stand next to your partner and hold **E** (P1) or **Right Ctrl** (P2) for **2 seconds**. They get up with 50% HP.
  - **Down at level-up:** a downed player still gains the level but skips the skill pick and the level-up heal.
  - **Game Over:** only when both players are down.
  - **Friendly fire:** off; it can be turned on in Custom Game.

### Online Co-op (up to 4 players)
- **Where:** the globe button, "Online Co-op", on the start screen, in every version of the game (vh.wellscoped.dev and Cassette). It shows only while the co-op server is up.
- **Joining:** one player presses **Create Room** and shares the 5-character room code (**Copy**) or an invite link (**Invite**); the others type the code and press **Join** (or use **Quick Match**). Each guest presses **Ready**; the host presses **Start Run** once every guest is ready.
- **Chat:** type to your party in the room's chat column in the lobby, and while everyone picks at a level-up (press **Enter**, or tap **Chat**; Enter sends, Esc closes it). At a level-up the newest four lines show on a dark backdrop just above your health and skills, and fade out after 7 seconds with nothing said; a new message, or opening the chat, brings them back. It is hidden during the fight itself. Messages are up to 200 characters, 5 every 5 seconds.
- **Gameplay:**
  - Everyone has their own camera and moves with WASD and the mouse as in single player.
  - **Same skills for everyone:** Light Radius is offered to every player; the local-2P-only Personal Light is not.
  - **Tougher enemies:** an enemy spawns with **60% more health** for each player standing beyond the first (+60% for two, +120% for three, +180% for four). Downed players don't count.
  - **Level-ups:** XP is shared, so everyone levels together, at a solo run's pace (see Shared XP above). The world pauses for everyone and all players pick at the same time; once you have picked, a panel shows who is still choosing and what the others took. When the last pick is in, all picks show for 2 seconds, then the game eases back to full speed. A downed player skips the pick.
  - **Pause:** ESC opens the menu for you only; the world keeps running. Quick Freeze (Space) is off online.
  - **Revive:** stand by a downed teammate and hold **E**.
  - **Your hits are yours:** a shot that hits on your screen counts, and an enemy you dodged on your screen never hurts you, whatever the connection.
  - **Leaving:** if you leave, your character stays behind, downed. If the host leaves, the run ends for everyone.
  - **Souls:** everyone banks souls from the run, and your permanent upgrades apply to your own character.

## Controls

| Input | Action |
|-------|--------|
| **W / A / S / D** | Move (relative to the camera: W moves away from it) |
| **Mouse Movement** | Aim, and steer your light |
| **Left Mouse (Hold)** | Shoot where you aim (takes over from autoshoot for 2 seconds after each click) |
| **Right Mouse (Hold + Drag)** | Orbit the camera |
| **Mouse Wheel** | Zoom in / out |
| **Q** | Toggle autoshoot (on by default; your choice is remembered) |
| **SPACE** | Quick Freeze (toggle) |
| **ESC** | Pause menu |
| **M** | Mute / unmute all sound |

Sound FX and Music volumes (Off, Low, Med, High) are set from the sound button on the start screen and in the pause menu.

### 2-Player Controls

| Action | Player 1 | Player 2 |
|--------|----------|----------|
| **Move** | **WASD** | **Arrow Keys** |
| **Shoot** | **Left Mouse** (or autoshoot) | Always automatic |
| **Aim** | **Mouse** | Nearest enemy (automatic) |
| **Revive Ally** | **E** (hold) | **Right Ctrl** (hold) |

Skill picks at a level-up are made by clicking a card.

### Touch Controls (phones and tablets)
Touch play turns on as soon as you touch the screen (and off again when you use a mouse or keyboard).
- **Left half:** a move stick appears where your thumb lands.
- **Right half:** drag to move your light. Let go near your character and it snaps back.
- **Shooting** is always automatic on touch.
- **Two fingers:** pinch to zoom, twist to turn the camera.
- **Buttons:** full screen, Quick Freeze and pause. In co-op the revive prompt is a button to hold.
- Hold the device sideways: in portrait the game asks you to turn it, and the run waits.

### Pause Menu
ESC (or the pause button on touch) pauses the game and shows your run's stats and:
- **Restart:** start a new run (in a custom game, back to the setup screen)
- **Main Menu:** return to the start screen (the run is lost)
- **Fullscreen**
- **Resume (Esc)**
- **Settings** (across the title from Sound) opens the FPS counter, Quality and Performance settings as a dropdown; Esc or a tap elsewhere closes it.
- **FPS counter:** Off, Mini or Full (Full's Canvas row says the render quality: High or Low)
- **Quality:** Auto, High or Low, kept in this browser across visits. **Low** draws the world at fewer pixels (the HUD stays sharp), with plainer ground, harder shadows (the light's alone, not the hero's), no glow and no vignette. **Auto** (the default) starts High and turns Low where High is too slow, and remembers that for this browser: it times a few frames behind the loading screen of a solo or local 2P run, and in any run turns Low after about 4 seconds under 20 fps, or 6 under 30; **High** and **Low** stay as picked. A change takes effect at once, mid-run too: the run holds still behind a short loading screen while the new look gets ready. `?quality=high` or `?quality=low` in the address forces one for that visit.
- **Performance → Profile this spot** (solo and local 2P; off online, where the world keeps moving): for a device that runs slowly. For about 40 seconds the game times its own frames at the paused spot, taking out one part at a time (shadows, ground, props, enemies, heroes, effects, weather, half the pixels, the HUD, the whole scene) and adding the pause menu. It then shows a report naming what costs the frame most; Copy report and send it. When the device changes its own pace while profiling (some tablets drop to half or a third of the display's rate by themselves), the report says so, with the share of frames at each pace, and blames no part for it. Esc or a tap on the card at the foot of the screen stops it.
- **A frame that comes late** (the device stalls for a moment) moves the game on by at most two usual frames' time, so the hero never jumps ahead out of your control; the game slows for that moment instead (solo and local 2P; online co-op keeps real time).
- The sound settings

### Quick Freeze (Spacebar)
Pressing **SPACE** stops the action while keeping the battlefield in view:
- Press **SPACE** again to resume.
- **Smart Resume:** pressing a *new* movement key or the mouse button also resumes. Keys already held when you froze are ignored, so you don't resume by accident.
- Not available in online co-op.

### Game Speed
Choose **Slow**, **Med** or **Fast** on the start screen (or in the Custom Game setup). It sets how fast the whole game runs, clock included; your choice is remembered.

## Game Mechanics

### Wave System
- A new wave every **15 seconds**; the run ends during wave 40.
- Spawns speed up each wave: one enemy every 1.5 seconds at the start, down to one every third of a second from wave 36.
- Enemy health and damage rise by **10% per wave**.
- From wave 15: a further 5% per wave beyond 15.
- From wave 25: a further 10% per wave beyond 25.
- From wave 12: enemies also move 4% faster per wave beyond 12, up to **60% faster** (reached at wave 27).

### Experience & Leveling
- Enemies drop **XP orbs**; each orb is 1 XP.
- Orbs are pulled to you when you get close (the Magnet Range skill extends the pull).
- Level 2 needs 10 XP; each level after needs 1.25× the previous one (rounded down). A full run reaches about level 20.
- Extra XP carries over, so you can level up more than once at a time.
- On level-up the game pauses and you **choose 1 of 3 skills** (4 with Extra Choice). The first card always levels up a skill you already have (while one can still level up); the others are random.
- **Reroll:** once per level-up, swap the offered skills for a new set. The first card is then another skill you already have, when you have one.
- Leveling up **refills your health** to full.

### Health
- Base max health: **100 HP**
- Raised by the Max Health skill and the Base Health I upgrade
- Health pickups restore **20% of your max HP**. Each kill has a **5%** chance to drop one (more with Lucky Drops). A pickup stays on the ground while you are at full health.

### Shooting
- **Autoshoot:** on by default (toggle with **Q**). Fires at the nearest enemy you can see within range.
- **Manual override:** clicking takes over aiming for 2 seconds.
- Base damage: **10** per bullet
- Bullets stop on the first enemy they hit (unless piercing), and at rocks, trees and other obstacles.

### Difficulty Scaling
Enemy health and damage multiplier at the start of a wave, and which enemies spawn:

| Wave | Stat Multiplier | Spawn Mix |
|------|-----------------|-----------|
| 1-2 | 1.0-1.1x | Basic only |
| 3-4 | 1.2-1.3x | + Fast |
| 5-6 | 1.4-1.5x | + Shooter |
| 7 | 1.6x | + Tank |
| 8-9 | 1.7-1.8x | + Ice Shooter |
| 10-14 | 1.9-2.3x | More Tanks, Shooters and Ice Shooters |
| 15-19 | 2.4-3.0x | Tanks and Shooters lead |
| 20-24 | 3.15-3.75x | Mostly Tanks, Shooters and Ice Shooters |
| 25-40 | 3.9-7.65x | Same mix, steepest scaling |

### Biomes & Weather
Each run takes place in one of three biomes:

| Biome | Weather | Obstacles | Ground |
|-------|---------|-----------|--------|
| Plains | Rain | Boulders and groves of trees | - |
| Tundra | Snow | Snow-capped boulders and groves of snowy pines | **Ice**: you keep sliding after you let go, and change direction slowly |
| Wasteland | Sandstorm | Mesas, rocks and cacti | **Quicksand**: you and enemies wade at about half speed |

**Weather:** every 60 to 120 seconds a storm rolls in, with a 5-second "WEATHER APPROACHING" warning first. It lasts 20 seconds, thickens the fog and slows you (both players in local 2P) and the enemies by 15%. The storm's slow adds to ice slows but makes no ❄ stack and never freezes you by itself.

**Terrain:** each run's world is laid out fresh for its biome (in online co-op everyone gets the host's layout). The middle, where you start, is always open.
- Obstacles block movement for you and for enemies; enemies walk round them to reach you.
- They stop shots, yours and the enemies': step behind a rock to break a shooter's line.
- A prop between the camera and you is cut away so you can always see yourself.
- The minimap shows obstacles (grey dots), ice pools (blue rings) and quicksand (amber rings).

### Status Effects

#### Ice Slow (stacking)
- **Source:** Ice Shooter projectiles
- **Effect:** each hit slows you by **25%** for about 1.7 seconds of the game's clock (the same at any frame rate); every hit adds its own stack with its own timer.
- **Frozen solid:** at 4 stacks (100% slow) you cannot move, and you take 1 damage per stack five times a second until stacks wear off.
- **Indicators:** a ❄ badge with the stack count by your health bar (hover it for the total slow), and the screen frosts over as stacks build.
- **Immunity:** Armor at level 3 makes ice shots harmless: no stacks, no freeze.
- **Counter-play:** keep moving, break line of sight behind obstacles, kill Ice Shooters early.

## Enemy Types

Health and damage below are wave-1 values; they scale up every wave. Speeds are compared with your base movement speed.

You and every enemy are jointed toy figures: knees and elbows bend as they walk, Shooters drop to one knee to fire, and the dead crumple to the ground. Each kind keeps its colour, and the Tank is the broad one.

### Basic Enemy
- **HP:** 30 | **Contact Damage:** 10 | **Speed:** half yours
- **XP:** 1 orb
- **Behavior:** Moves straight at the nearest player
- **First Appears:** Wave 1

### Fast Enemy
- **HP:** 15 | **Contact Damage:** 5 | **Speed:** 90% of yours
- **XP:** 2 orbs
- **Behavior:** Closes the distance quickly; fragile
- **First Appears:** Wave 3

### Shooter Enemy
- **HP:** 20 | **Contact and Bullet Damage:** 5 | **Speed:** a third of yours
- **XP:** 3 orbs
- **Behavior:** Approaches until in range, kneels, aims for 1 second, fires a burst of 3 shots, then waits 4 seconds before aiming again. Chases you again if you move out of range.
- **Threat:** Ranged bursts with a little spread; they stop at about the distance your own shots reach
- **First Appears:** Wave 5

### Tank Enemy
- **HP:** 100 | **Contact Damage:** 20 | **Speed:** slow
- **XP:** 5 orbs, plus **1 Soul**
- **Behavior:** Slow but very tough; blocks escape routes
- **First Appears:** Wave 7

### Ice Shooter Enemy
- **HP:** 25 | **Contact Damage:** 5 | **Speed:** slow
- **XP:** 4 orbs
- **Behavior:** Same kneel, aim and 3-shot burst as the Shooter, with 3 seconds between bursts
- **Bullet Effect:** no damage, but each hit adds an Ice Slow stack (see above); enough hits freeze you and let the rest of the swarm catch you
- **First Appears:** Wave 8

## Skills

Most skills go to level 3. The level-up card shows what the next level gives.

### Offensive
| Skill | Per Level | Max |
|-------|-----------|-----|
| **Increased Damage** | +50% damage (additive: 10 → 15 → 20 → 25 base) | 3 |
| **Rapid Fire** | Less time between shots: 17% / 33% / 44% less (15% a level, compounding, the delay rounded down) | 3 |
| **Multi-Shot** | +1 projectile per shot (1 → 2 → 3 → 4) | 3 |
| **Piercing Shots** | Bullets pass through 1, then 2 enemies; at level 3, through every enemy in their path | 3 |
| **Explosive Rounds** | Hits explode, damaging nearby enemies: 20% / 35% / 50% of the hit's damage, in a radius growing with each level | 3 |
| **Extended Range** | +50% bullet range (multiplicative), and tighter aim: the spread is as wide at the new range as it was at the old one | 3 |

### Defensive
| Skill | Per Level | Max |
|-------|-----------|-----|
| **Max Health** | +40 max HP, and heals 40 when picked | 3 |
| **Passive Heal** | +2 HP per second (2 → 4 → 6) | 3 |
| **Armor** | Every hit you take does 15% / 30% / 45% less damage; at level 3, ice shots no longer slow or freeze you | 3 |
| **Polar Vortex** | A freezing storm around you slows nearby enemies by 30% / 45% / 60%; at level 3, enemy bullets freeze in mid-air inside it, fly on once you move away, and fade after 4 seconds held | 3 |
| **Energy Shield** | Blocks one hit completely, then recharges for 10 seconds | 1 |
| **Deflect** | Holds 2 / 4 / 6 charges (one recharges every second). A charge turns an enemy shot hitting you from the front back at the nearest enemy in the direction it came from, however far away, as your own shot that flies far enough to reach it; a deflected ice shot freezes what it hits | 3 |

### Utility
| Skill | Per Level | Max |
|-------|-----------|-----|
| **Movement Speed** | +8% speed a level, compounding: +8% / +17% / +26% | 3 |
| **Freeze Chance** | +17% chance that a hit freezes the enemy in place for 2 seconds | 3 |
| **Magnet Range** | Pickup pull range +100%, then +300%; at level 3 every pickup on the map flies to you | 3 |
| **Lucky Drops** | +5% health pickup drop chance (5% → 10% → 15% → 20%) | 3 |
| **Light Radius** | +50% light size (your flashlight and cursor light) | 3 |
| **Extra Choice** | A 4th skill option at every level-up | 1 |
| **Personal Light** | A light around you (local co-op, Player 2 only; replaces Light Radius for P2) | 1 |

## Meta Progression

### Souls
At the end of every run (win or lose) you bank:
- **Directly collected:** 1 Soul for each Tank killed
- **Kill bonus:** 1 Soul per 5 kills
- **Level bonus:** 2 Souls per level reached above 1
- **Victory bonus:** +50 Souls for surviving to 10:00

Souls are saved between runs and shown on the main menu and in the in-game top bar. Custom games bank none.

### Permanent Upgrades
Open **Upgrades** on the main menu, the game-over screen, or either co-op lobby (local or an online room: you stay in the room, and its next run uses what you bought). Each level costs more than the last.

| Upgrade | Effect per Level | Max | Costs (Souls) |
|---------|------------------|-----|---------------|
| **Base Damage I** | +10% starting damage | 5 | 10, 20, 30, 40, 50 |
| **Base Health I** | +10 starting max HP | 5 | 15, 30, 45, 60, 75 |
| **Base Speed I** | +5% starting speed | 3 | 20, 40, 60 |
| **XP Boost** | +20% XP from every orb | 3 | 20, 40, 60 |

### Reset Upgrades
- **Reset All** in the Upgrades menu refunds every Soul spent on upgrades.
- A confirmation shows the exact refund before anything is reset.
- Use it to try a different upgrade path.

## Stats & Tracking

### In-Game HUD
- **Player panel** (bottom left): your skills, status badges (❄ ice stacks, Passive Heal, Armor), the health bar with your HP, and your level on the XP bar. In local co-op P2's panel mirrors P1's at the bottom right, each in its player's colour.
- **Top bar:** game clock, wave, kills, and Souls (banked, plus this run's); under it a skull chip for each enemy type out, with how many there are.
- **Minimap** (top right): a radar that turns with the camera, its N on the world's north; you are the dot with the cone the way you face. Enemies show only inside a light. XP orbs are small green dots; weapons blue diamonds, health packs white crosses.
- **Autoshoot** (bottom right): whether autoshoot is on; **Q** toggles it. Not shown on touch, where the game always fires.
- **Over your head:** a thin health bar (the numbers are in the panel). Hurt enemies show a bar of the same look, green to red.

### End of Run
The game-over (or Victory) screen shows what killed you and the **Soul payout** (collected, kill bonus, level bonus, victory bonus, run total, bank). **Stats** shows:
- Time survived, final wave, level, Souls earned
- Damage dealt, accuracy (hits / shots, as a whole number), shots hit / fired, damage taken
- Enemies killed by type
- Damage received by type
- Skills picked, with the level each was picked at (e.g. "Lv2 Increased Damage")

From the game-over screen you can open **Upgrades**, go to the **Main Menu**, **View Scene** (hide the menu to look around), or **Play Again**.

### Run Comparison
After your first run, stats show the change from your previous run:
- **Green:** better than last run
- **Red:** worse than last run
- **(=):** same as last run

## Tips & Strategy

### Early Game (Waves 1-5)
- **Priority Skills:** Increased Damage, Rapid Fire
- **Strategy:** Learn enemy patterns; practise kiting in circles

### Mid Game (Waves 6-15)
- **Priority Skills:** Multi-Shot, Piercing Shots, Max Health
- **Watch For:** Shooters and Ice Shooters (ranged threats)
- **Goal:** Build a skill set that works together

### Late Game (Waves 16-25)
- **Priority Skills:** Passive Heal, Max Health, Armor, Movement Speed
- **Strategy:** Survival over damage
- **Watch For:** Tank swarms, several shooters at once

### Endgame (Waves 26-40)
- **Strategy:** Constant movement; enemies are now faster and far tougher
- **Goal:** Stay alive until 10:00

### Build Archetypes

#### Glass Cannon
- **Skills:** Increased Damage, Rapid Fire, Multi-Shot, Explosive Rounds
- **Pros:** Massive damage, fast clearing
- **Cons:** Low survivability; needs good positioning

#### Tank Build
- **Skills:** Max Health, Passive Heal, Armor, Energy Shield
- **Pros:** Very hard to kill; forgiving
- **Cons:** Slower to clear waves

#### Piercing Artillery
- **Skills:** Multi-Shot, Piercing Shots, Extended Range, Freeze Chance
- **Pros:** Handles crowds extremely well
- **Cons:** Requires good positioning

#### Balanced Build
- **Skills:** A mix of offense and defense
- **Pros:** Flexible, forgiving; a good first build

### Meta-Progression Strategy
1. **First:** Base Health I, for more room for mistakes
2. **Next:** Base Damage I
3. **Then:** XP Boost and Base Speed I

### Advanced Techniques

**Kiting:** Move in large circles; enemies bunch up behind you.

**Use the terrain:** Obstacles stop enemy shots and make enemies walk round. Avoid getting pinned against rocks or the edge of the map.

**Shooter Priority:** Kill ranged enemies first to cut incoming damage.

**Health Management:** Health pickups stay on the ground while you are at full HP; come back for them when hurt.

**Level-ups heal:** A level-up refills your health, so grabbing XP in a tight spot can save you.

## Frequently Asked Questions

**Q: What happens if I die?**
A: The game-over screen shows your Soul payout and stats compared with your last run. You can play again, spend Souls on upgrades, or return to the menu.

**Q: Can I pause mid-wave?**
A: Yes. Press ESC (except online, where the world keeps running), or use Quick Freeze with Space.

**Q: Do skills stack?**
A: Yes. Most skills can be picked up to 3 times.

**Q: Can I rebind controls?**
A: No.

**Q: Does the game save automatically?**
A: Yes. Souls, upgrades and your settings save automatically, and each run's stats are kept for comparison with the next.

**Q: What happens at 10:00?**
A: Victory! The run ends and you get 50 bonus Souls.

**Q: Can I play offline?**
A: Single player and local co-op need no server; online co-op does. Installed from the site, the game also opens offline.

**Q: How do I reset my progress?**
A: **Reset All** in Upgrades refunds your upgrades. To wipe everything, clear the site's data in your browser.

## Changelog & Version History

See README.md for the current feature list.

## Credits

Built with JavaScript and Three.js. All music and sound effects are synthesized in the browser.

---

**Good luck, and may you survive the waves!**
