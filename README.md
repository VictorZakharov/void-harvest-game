# Void Harvest - Roguelite

A twin-stick shooter roguelite built with vanilla JavaScript and Three.js, featuring a full 3D world with dynamic lighting, instanced rendering, 2-player local co-op, and 4-player online co-op, on the web and on [Cassette](https://cassette.gg).

**▶ [Play it in your browser](https://vh.wellscoped.dev/)** — deployed automatically from the latest commit, online co-op included. Also on [Cassette](https://cassette.gg/g/void-harvest).

<table>
  <tr>
    <td width="50%"><img src="screenshots/gameplay-tundra.jpg" alt="Tundra: the swarm closing in"><br><sub>Tundra: the swarm closing in</sub></td>
    <td width="50%"><img src="screenshots/gameplay-solo.jpg" alt="Solo in the Wasteland"><br><sub>Solo in the Wasteland</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="screenshots/gameplay-coop-plains.jpg" alt="Two-player co-op in the Plains"><br><sub>Two-player co-op in the Plains</sub></td>
    <td width="50%"><img src="screenshots/levelup.jpg" alt="Level-up: pick a skill"><br><sub>Level-up: pick a skill</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="screenshots/touch-sandstorm.jpg" alt="On a phone: touch sticks in a sandstorm"><br><sub>On a phone: touch sticks in a sandstorm</sub></td>
    <td width="50%"><img src="screenshots/menu.png" alt="Main menu"><br><sub>Main menu</sub></td>
  </tr>
</table>

## Documentation

- **[USER_GUIDE.md](USER_GUIDE.md)** - Complete gameplay guide with all stats and strategies
- **[AGENTS.md](AGENTS.md)** - Guide for AI agents and developers: commands, conventions, rules (CLAUDE.md imports it). Folders with rules of their own have an AGENTS.md of their own, listed in it
- **[ARCHITECTURE.md](ARCHITECTURE.md)** - Technical architecture, file map, and design patterns
- **[CASSETTE.md](CASSETTE.md)** - Online co-op, trophies, leaderboards and sign-in: how they work, local testing, tests, and deploying to Cassette

## Features

- Twin-stick shooter mechanics (WASD + Mouse)
- 5 enemy types with unique behaviors (Basic, Fast, Tank, Shooter, Ice)
- 19 skill upgrades with max levels
- Custom game mode with visual enemy and skill selection
- Status effects display for passive skills and debuffs
- Active skills HUD showing equipped abilities
- Meta-progression system with permanent unlocks
- 28 trophies from easy to hidden, each with the share of players who hold it; sign in with Google on the site to keep them on every device
- Leaderboards for kills and survival on Cassette
- Online co-op for up to 4 players by room code, in the browser or on Cassette
- Three biomes (Plains, Tundra, Wasteland), each with its own storm: rain, snow or sandstorm
- A What's new list on the start screen
- Comprehensive stats tracking with run comparisons
- Wave-based difficulty scaling
- IMMERSIVE 3D VISUALS with dynamic lighting and matte aesthetic
- FREE ORBITAL CAMERA (Rotate & Zoom) with camera-relative movement
- PLANAR HEALTH BILLBOARDS for perfect readability
- Tactical QUICK FREEZE mode (Spacebar)
- Enemies spawn out of sight, beyond your light
- HIGH-PERFORMANCE INSTANCED RENDERING (2500+ Enemies)
- AUTOSHOOT SYSTEM with manual override (Toggle 'Q')
- BIOME TERRAIN: a fresh layout each run of boulders, ruins, pines, mesas and cacti that block movement and shots, with sliding ice and slowing quicksand
- SYNTHESIZED SOUND: adaptive generative music (per-biome melodies, song sections) and SFX, no audio files; separate Sound FX / Music volume (Mute 'M')

## Controls

- **WASD** - Move (Camera Relative)
- **Mouse Left** - Aim and shoot
- **Mouse Right (Hold)** - Rotate Camera
- **Scroll Wheel** - Zoom In/Out
- **ESC** - Pause/Resume
- **SPACE** - Quick Freeze
- **Q** - Autoshoot on/off
- **M** - Mute/Unmute all sound

On a phone or tablet (turned sideways):

- **Left thumb** - Move
- **Right thumb** - Drag the light ahead of you, behind or to the side (it starts on you; let go near you to centre it). The game aims and fires by itself
- **Two fingers** - Zoom and turn the camera
- **Buttons on the right** - Full screen, freeze and pause

The game goes full screen at the first tap or click, with a **Back to window** prompt for a few seconds; the pause menu's **Fullscreen** button switches it back and forth.

The game installs as an app from the start screen's **Install** button and plays offline once installed.

## Development

### Setup

```bash
npm install
```

### Build Commands

```bash
# Development server on http://localhost:3000 with hot reload
npm run dev

# Production build (outputs to dist/ with content-hashed assets)
npm run build

# Build and serve dist/ with the game's relay on http://localhost:8787, as Dokci deploys it
npm run serve

# Cassette build with online co-op (outputs to dist-cassette/)
npm run build:cassette

# Tests: unit, end-to-end (headless Edge), both builds; or all three
npm test
npm run test:e2e
npm run test:build
npm run test:all
```

The dev server includes:
- Hot module replacement (HMR) for instant updates
- Source maps for debugging
- Automatic browser opening
- Serves on http://localhost:3000

The production build creates:
- Minified JS and CSS
- Content-hashed filenames for cache busting
- Source maps for debugging
- Optimized bundle in `dist/` folder

### Hosting

Dokci (`.dokci/project.yaml`) builds `server/Dockerfile` and runs `server/compose.yaml`: the site's build served by `server/relay.mjs`, one small Node process that also relays the online co-op rooms (see [CASSETTE.md](CASSETTE.md)).
- **Production** at https://vh.wellscoped.dev/, on every push to `main`.
- **Each PR's preview** at `https://pr-N.vh.wellscoped.dev/`, with a relay of its own, linked from the PR's "Dokci preview" check and a PR comment.

To run the same container locally: `docker build -f server/Dockerfile -t void-harvest .`, then `docker run -p 8788:8080 void-harvest`, and open http://localhost:8788/.

### File Structure

For a complete and up-to-date file map with detailed descriptions, please refer to **[ARCHITECTURE.md](ARCHITECTURE.md)**.

## Game Systems

### Progression

1. **In-Run Leveling** - Kill enemies, gain XP, level up and choose skills
2. **Item Drops** - Collect XP orbs and health pickups
3. **Meta-Progression** - Spend Souls on permanent stat upgrades

### Skills

**Offensive:**
- Increased Damage, Rapid Fire, Multi-Shot, Piercing Shots
- Explosive Rounds (Splash Damage), Extended Range

**Defensive:**
- Max Health, Passive Heal, Armor
- Polar Vortex, Energy Shield, Deflect

**Survival & Utility:**
- Movement Speed, Freeze Chance, Magnet Range, Lucky Drops
- Light Radius, Personal Light (2P co-op), Extra Choice

Most skills level up to 3; Extra Choice, Energy Shield, and Personal Light are unique (max 1)

### Custom Game Mode

Test specific builds and enemy types with the custom game configuration:
- **Enemy Selection**: Choose which enemy types to spawn (visual card-based UI)
- **Skill Pre-selection**: Start with any skills at any level for testing
- **Visual Indicators**: Greyscale for starting skills, colored for earned skills
- Perfect for practice, testing, and learning enemy patterns

### Difficulty Scaling

- Waves increase every 15 seconds
- Enemy stats scale +10% per wave
- Additional scaling after wave 15 and 25
- Survive 10 minutes to win!

## Stats Tracking

The game tracks detailed stats including:
- Enemies killed by type
- Damage received by source
- Accuracy percentage
- Skills picked during run
- Run-to-run comparison with delta highlights

## License

[MIT](LICENSE)
