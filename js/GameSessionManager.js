import * as THREE from 'three';
import { BIOMES, WEATHER_TYPES, DEFAULT_FOG_DENSITY } from './biomes.js';
import { Player } from './entities/Player.js';
import { CANVAS_WIDTH, CANVAS_HEIGHT, INITIAL_SPAWN_RATE, WEATHER_INTERVAL_MIN, WEATHER_INTERVAL_MAX, GAME_DURATION } from './constants.js';
import { TextureGenerator } from './texture-generator.js';
import { META_UPGRADES, SKILLS } from './skills.js';
import { audio } from './audio/index.js';
import { warmUpShaders, prepareWarmupSamples } from './ShaderWarmup.js';
import { canvasRect } from './ui/canvasRect.js';
import { generateLayout, ObstacleField, setActiveField, newSeed } from './world/obstacles.js';
import { ObstacleView, prepareObstacleKinds } from './world/ObstacleView.js';
import { GrassField } from './world/GrassField.js';
import { setTerrain } from './world/terrain.js';

/** Removes the run's obstacles (both reset paths call this). */
export function clearObstacles(game) {
    setActiveField(null);
    game.obstacleField = null;
    game.runLookSteps = null; // (an edge left to make goes with its field: clear() drops it)
    if (game.obstacleView) game.obstacleView.clear();
}

export class GameSessionManager {
    constructor(game) {
        this.game = game;
    }

    start() {
        const game = this.game;
        const savedCustomEnemies = game.customEnemies;
        const savedCustomSkills = game.customSkills;
        const savedCustomBiome = game.customBiome;
        const savedDebugWeather = game.debugWeather;
        const savedIsMultiplayer = game.isMultiplayer;
        const savedFriendlyFire = game.friendlyFire;
        const savedSpawnRate = game.customSpawnRate;
        const savedMaxEnemies = game.customMaxEnemies;

        // Ensure Multiplayer flag is set & persisted BEFORE reset calls check it for player creation
        game.isMultiplayer = savedIsMultiplayer;

        // Reset game state (recreates players based on isMultiplayer)
        this.reset(true);

        // Restore Flags that reset() might have cleared or that we want to persist
        game.isMultiplayer = savedIsMultiplayer;
        game.friendlyFire = savedFriendlyFire;
        game.customEnemies = savedCustomEnemies;
        game.customSkills = savedCustomSkills;
        game.customBiome = savedCustomBiome;
        game.debugWeather = savedDebugWeather;
        game.debugPerf = game.customDebugPerf;
        game.customSpawnRate = savedSpawnRate;
        game.customMaxEnemies = savedMaxEnemies;

        if (game.customBiome) {
            game.currentBiome = BIOMES[game.customBiome.toUpperCase()] || BIOMES.NEUTRAL;
        }

        // Finalize Custom Game Flag (Restored from saved variables)
        game.isCustomGame = !!(
            (game.customEnemies && Object.values(game.customEnemies).some(v => v === true)) ||
            (game.customSkills && Object.keys(game.customSkills).length > 0) ||
            game.customBiome ||
            game.customSpawnRate ||
            game.customMaxEnemies
        );

        this.applyBiomeVisuals();
        this.buildObstacles();
        // The loading screen's backdrop: this biome's ground, its name, a tip
        if (game.runLoading && game.currentBiome) {
            const maps = TextureGenerator.generateGroundMaps(game.currentBiome.id);
            game.runLoading.prepare({
                ground: maps.map.image,
                name: game.currentBiome.name,
                coop: !!(game.net || game.isMultiplayer)
            });
        }
        // Compile the run's shaders before its first frame is drawn (no stalls
        // at the first enemy or pickup); the run's logic starts meanwhile
        game.shaderWarmup = warmUpShaders(game);
        game.state = 'playing';
        // An Esc or Space pressed in the menus is still latched: without this
        // the run's first frame read it and opened the pause menu (or froze)
        game.lateShaders = 0; // the FPS overlay's "Shaders (+N)": counted from the warm-up's end
        if (game.input) {
            game.input.escapePressed = false;
            game.input.spacePressed = false;
        }
        audio.sfx.runStart();
        game.lastTime = performance.now();
        this.applyCustomSkills();
        if (game.cassette) game.cassette.onRunStart();

        // Autoshoot State (Refresh on start)
        if (game.trainingMode) {
            game.autoshootEnabled = false;
        } else {
            game.autoshootEnabled = (game.metaProgress.autoshootEnabled !== undefined) ? game.metaProgress.autoshootEnabled : true;
        }
        game.autoshootOverrideTimer = 0;

        // Show Hint at start (Always, unless training mode), once the run
        // shows: not over its loading bar. Not on touch: no Q key, and autoshoot is always on there
        if (game.ui.showStatusMessage && !game.trainingMode && !document.body.classList.contains('touch')) {
            const warmup = game.shaderWarmup;
            const hint = () => {
                if (game.shaderWarmup !== warmup || game.state !== 'playing') return; // another run, or over
                const status = game.autoshootEnabled ? "[Q] Autoshoot: ON" : "[Q] Autoshoot: OFF";
                game.ui.showStatusMessage(status, 3000);
            };
            Promise.resolve(warmup).then(hint, hint);
        }

        if (!game.gameLoopRunning) {
            game.gameLoopRunning = true;
            // Initial Input State
            game.lastQ = false;
            // From the next frame: run in the click, the run's first frame made it ~13 ms longer
            requestAnimationFrame(() => game.gameLoop());
        }
    }

    /**
     * Readies, in idle time while the menu shows, what a run start would
     * otherwise make on the click: every biome's ground maps (uploaded to
     * the GPU too), the shader warm-up's samples, and the canvas's place
     * on the page (the HUD's first read of it forced a layout).
     */
    prepareRunAssets() {
        const game = this.game;
        const renderer = game.rendering && game.rendering.renderer;
        const inMenu = () => game.state === 'start';
        TextureGenerator.prepareGroundMaps(Object.values(BIOMES).map(b => b.id), inMenu, (maps) => {
            if (!renderer) return;
            setGroundAnisotropy(maps, renderer);
            [maps.map, maps.normalMap, maps.roughnessMap].forEach(t => renderer.initTexture(t));
        });
        prepareWarmupSamples(inMenu);
        // every biome's prop geometries and materials (the obstacle build's largest part, ~25 ms a biome here)
        prepareObstacleKinds(Object.values(BIOMES).map(b => b.id), inMenu);
        // Once the page has settled (the cache is dropped on resize and scroll)
        if (game.canvas) setTimeout(() => canvasRect(game.canvas), 1000);
    }

    reset(commitHistory = false) {
        const game = this.game;
        clearObstacles(game);
        if (game.levelUpEffect) game.levelUpEffect.cancel();
        if (game.skillCardEffect) game.skillCardEffect.cancel();
        if (game.downedLevelUpDust) game.downedLevelUpDust.cancel();
        game.timeDilation = 1.0;
        game.gameOverPending = false;
        game.gameOverTimer = 0;
        if (game.skipDeathWaitListener) {
            window.removeEventListener('pointerdown', game.skipDeathWaitListener);
            game.skipDeathWaitListener = null;
        }
        if (game.ui && game.ui.hideGameOverBanner) game.ui.hideGameOverBanner();

        // 1. Standard Cleanup via References
        if (game.players) {
            game.players.forEach(p => {
                if (p && p.visuals) p.visuals.dispose();
            });
        } else if (game.player && game.player.visuals) {
            game.player.visuals.dispose();
        }

        // 2. Robust Safety Sweep (Fixes "Ghost Players" and Texture Warnings)
        if (game.scene) {
            for (let i = game.scene.children.length - 1; i >= 0; i--) {
                const child = game.scene.children[i];
                if (child.name === 'PlayerGroup') {
                    game.scene.remove(child);
                }
            }
        }

        if (game.enemies) {
            game.enemies.forEach(e => game.scene.remove(e.mesh));
            game.enemies.length = 0;
        }
        if (game.bulletManager) game.bulletManager.clear();
        if (game.itemManager) game.itemManager.clear();
        if (game.particleManager) game.particleManager.clear();
        if (game.healthBarSystem) game.healthBarSystem.clear();
        if (game.overheadUI) game.overheadUI.clear();

        // Reset players array
        game.players = [];

        // Select Biome (online: the host picked it for the room)
        if (game.net && game.net.runBiome && BIOMES[game.net.runBiome]) {
            game.currentBiome = BIOMES[game.net.runBiome];
        } else if (game.customBiome) {
            game.currentBiome = BIOMES[game.customBiome.toUpperCase()] || BIOMES.NEUTRAL;
        } else {
            let keys = Object.keys(BIOMES);
            const lastId = game.metaProgress.lastBiomeId;
            if (lastId) {
                const filtered = keys.filter(k => BIOMES[k].id !== lastId);
                if (filtered.length > 0) keys = filtered;
            }
            const randomKey = keys[Math.floor(Math.random() * keys.length)];
            game.currentBiome = BIOMES[randomKey];
        }

        // Only save history if this is a REAL game start
        if (commitHistory && !game.customBiome) {
            game.metaProgress.lastBiomeId = game.currentBiome.id;
            game.persistence.saveMeta(game.metaProgress);
        }

        this.applyBiomeVisuals();

        // Weather System
        if (game.weather) {
            game.weather.weatherState = 'none';
            game.weather.weatherTimer = 0;
            game.weather.nextWeatherTimer = Math.random() * (WEATHER_INTERVAL_MAX - WEATHER_INTERVAL_MIN) + WEATHER_INTERVAL_MIN;
        }
        game.baseFogDensity = DEFAULT_FOG_DENSITY;

        if (game.weatherSystem) {
            game.weatherSystem.stopWeather();
        }

        // Create players
        let netLocal = null;
        if (!game.net) game.lighting.setTeammates([]);
        if (game.net) {
            const made = game.net.createPlayers(game.scene);
            game.players = made.players;
            netLocal = made.local;
            // Teammates' cursor lights, made now: the lights in the scene are
            // part of every shader program, compiled before the first frame
            game.lighting.setTeammates(game.players.filter(p => p !== netLocal), netLocal);
        } else if (game.isMultiplayer) {
            const c1 = game.playerColors ? game.playerColors[0] : '#00ffff';
            const c2 = game.playerColors ? game.playerColors[1] : '#0088ff';
            const p1 = new Player(CANVAS_WIDTH / 2 - 60, CANVAS_HEIGHT / 2, game.scene, 0, c1);
            const p2 = new Player(CANVAS_WIDTH / 2 + 60, CANVAS_HEIGHT / 2, game.scene, 1, c2);
            // 2P only: gates the revive ring and the DOWNED HUD badge.
            p1.canBeRevived = true;
            p2.canBeRevived = true;
            game.players = [p1, p2];
        } else {
            const c1 = game.playerColors ? game.playerColors[0] : '#00ffff';
            const p1 = new Player(CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2, game.scene, 0, c1);
            game.players = [p1];
        }

        if (game.overheadUI) {
            game.overheadUI.clear();
            game.players.forEach(p => game.overheadUI.register(p));
        }

        // Legacy / Primary Ref (online: our own character)
        game.player = netLocal || game.players[0];

        // Update managers
        if (game.itemManager) {
            game.itemManager.players = game.players;
            game.itemManager.player = game.player;
        }

        this.applyMetaUpgrades();

        // Reset game counters
        game.spawnTimer = 0;
        game.spawnRate = INITIAL_SPAWN_RATE;
        game.difficultyTimer = 0;
        game.gameTime = 0;
        game.kills = 0;
        game.runSouls = 0; // Initialize collected souls for this run
        game.frameCount = 0;
        game.wave = 1;

        // Check if this is a custom game (will be refined in start())
        game.isCustomGame = !!(
            (game.customEnemies && Object.values(game.customEnemies).some(v => v === true)) ||
            (game.customSkills && Object.keys(game.customSkills).length > 0) ||
            game.customBiome ||
            game.customSpawnRate ||
            game.customMaxEnemies
        );

        // Reset systems
        if (game.cameraSystem) game.cameraSystem.reset();
        // Sync minimap visibility with current state (hides it on exit to menu)
        if (game.minimap) game.minimap.update();
        if (game.gameInputSystem) game.gameInputSystem.reset();

        // Initialize stats
        game.persistence.resetRunStats();
        game.stats = game.persistence.stats;
        if (game.bulletManager) game.bulletManager.stats = game.stats;

        // Trigger debug weather
        if (game.debugWeather && game.weather) {
            game.weather.triggerWeather(game.currentBiome);
        }

        // Training Mode Check
        game.trainingMode = false;
        if (game.customEnemies) {
            const anyEnabled = Object.values(game.customEnemies).some(e => e === true);
            if (!anyEnabled) {
                game.trainingMode = true;
            }
        }
    }

    /**
     * Lays out this run's biome props from a seed (online: the host's, so
     * every peer walks the same field) and builds their meshes before the
     * shader warm-up compiles them.
     */
    buildObstacles() {
        const game = this.game;
        if (!game.currentBiome || !game.scene) return;
        // online: the host's; game.obstacleSeed: a fixed field for the lab's pictures (tools/lab)
        const seed = (game.net && Number.isInteger(game.net.runSeed)) ? game.net.runSeed
            : Number.isInteger(game.obstacleSeed) ? game.obstacleSeed : newSeed();
        game.runSeed = seed;
        const layout = generateLayout(game.currentBiome.id, seed);
        game.obstacleField = new ObstacleField(layout);
        setActiveField(game.obstacleField);
        if (!game.obstacleView) game.obstacleView = new ObstacleView(game.scene);
        setTerrain(game.currentBiome.id, seed, layout.boundary); // before the props, which stand on it
        game.obstacleView.build(game.currentBiome.id, layout);
        // The ground's swells and the field's edge are only looks (movers, shots and the props' places read
        // the terrain's grid and the field): each is made in a frame of its own after the Start click, while the
        // loading screen shows (warmUpShaders, game.finishRunLook). In the click they were its largest part.
        game.runLookSteps = [
            () => { if (game.applyTerrain) game.applyTerrain(); },
            () => game.obstacleView.finishEdge(),
        ];
        if (!game.grassField) game.grassField = new GrassField(game.scene);
        game.grassField.build(game.currentBiome.id, game.obstacleField);
    }

    applyBiomeVisuals() {
        const game = this.game;
        if (!game.currentBiome) return;
        const maps = TextureGenerator.generateGroundMaps(game.currentBiome.id);
        if (game.groundMaterial) {
            // Sharp textures at grazing angles (top-down camera looks across the plane)
            if (game.rendering && game.rendering.renderer) setGroundAnisotropy(maps, game.rendering.renderer);

            game.groundMaterial.map = maps.map;
            game.groundMaterial.normalMap = maps.normalMap;
            game.groundMaterial.normalScale = new THREE.Vector2(0.8, 0.8);
            game.groundMaterial.roughnessMap = maps.roughnessMap;
            game.groundMaterial.color.setHex(0xffffff);
            game.groundMaterial.roughness = 1.0;
            game.groundMaterial.metalness = 0.0;
            game.groundMaterial.needsUpdate = true;
        }
        if (game.scene && game.scene.fog) {
            game.scene.fog.color.setHex(game.currentBiome.fogColor);
            game.baseFogDensity = game.currentBiome.fogDensity || DEFAULT_FOG_DENSITY;
        }
        if (game.scene) {
            game.scene.background.setHex(game.currentBiome.fogColor);
        }
        if (game.weather && game.weather.weatherState === 'active' && game.weatherSystem) {
            game.weatherSystem.startWeather(game.currentBiome.weather);
        }
    }

    applyMetaUpgrades() {
        const game = this.game;
        // Online: everyone brings their own permanent upgrades
        if (game.net) {
            for (const p of game.players) {
                for (const upgrade of META_UPGRADES) {
                    const level = (p.netMeta && p.netMeta[upgrade.id]) || 0;
                    if (level > 0) upgrade.apply(p, level);
                }
            }
            return;
        }
        for (let upgrade of META_UPGRADES) {
            const level = game.metaProgress.upgrades[upgrade.id] || 0;
            if (level > 0) {
                game.players.forEach(p => upgrade.apply(p, level));
            }
        }
    }

    applyCustomSkills() {
        const game = this.game;
        if (!game.customSkills) return;
        game.customSkillIds = new Set();
        for (let skillId in game.customSkills) {
            const level = game.customSkills[skillId];
            if (level > 0) {
                const skill = SKILLS.find(s => s.id === skillId);
                if (skill) {
                    game.customSkillIds.add(skillId);
                    for (let i = 0; i < level; i++) {
                        game.players.forEach(p => skill.apply(p));
                    }
                }
            }
        }
    }

    gameOver() {
        const game = this.game;

        // Hide UI Prompts via Systems
        if (game.resurrectionSystem) game.resurrectionSystem.hidePrompt();
        if (game.weather) game.weather.hideWarning();

        game.state = 'gameover';
        if (game.cameraSystem) game.cameraSystem.reset();
        if (game.net) game.net.onRunEnded(false);

        audio.sfx.gameOver();

        const runBonus = game.getRunSouls(); // This implies 'Kill Bonus'
        const earned = (game.runSouls || 0) + runBonus;

        if (!game.isCustomGame) {
            game.totalSouls += earned;
            game.metaProgress.souls = game.totalSouls;
            game.persistence.saveMeta(game.metaProgress);
        }

        game.stats.finalWave = game.wave;
        game.stats.survived = false;
        game.ui.showGameOverStats(earned);
        if (game.cassette) game.cassette.onRunEnd(false);
    }

    win() {
        const game = this.game;

        // Hide UI Prompts via Systems
        if (game.resurrectionSystem) game.resurrectionSystem.hidePrompt();
        if (game.weather) game.weather.hideWarning();

        game.state = 'gameover';
        if (game.cameraSystem) game.cameraSystem.reset();
        if (game.net) game.net.onRunEnded(true);

        audio.sfx.revive();

        const runBonus = game.getRunSouls() + 50;
        const earned = (game.runSouls || 0) + runBonus;

        if (!game.isCustomGame) {
            game.totalSouls += earned;
            game.metaProgress.souls = game.totalSouls;
            game.persistence.saveMeta(game.metaProgress);
        }

        game.stats.finalWave = game.wave;
        game.stats.survived = true;
        game.ui.showGameOverStats(earned, true);
        if (game.cassette) game.cassette.onRunEnd(true);
    }
}

/** Sharp ground at grazing angles; set before the maps' upload (it's part of it). */
function setGroundAnisotropy(maps, renderer) {
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    maps.map.anisotropy = maxAniso;
    maps.normalMap.anisotropy = maxAniso;
}
