// ==================== CUSTOM GAME MODE ====================
import { SKILLS } from './skills.js';
import { BIOMES } from './biomes.js';
import { UI3DRenderer } from './ui/UI3DRenderer.js';

export class CustomGameUI {
  constructor(game, dom) {
    this.game = game;
    this.dom = dom;
    this.renderer3D = null;
  }

  renderSkillSelection(customSkills, callback) {
    if (!this.dom.customSkillConfig) return;
    this.dom.setHTML(this.dom.customSkillConfig, '');

    const categories = [
      {id: 'offensive', name: 'Attack'},
      {id: 'defensive', name: 'Defense'},
      {id: 'survival', name: 'Survival'}
    ];

    categories.forEach(cat => {
      // Create Section
      const section = document.createElement('div');
      section.className = 'skill-category-section';

      // Header
      const header = document.createElement('div');
      header.className = `skill-category-header ${cat.id}`;
      header.textContent = cat.name;
      section.appendChild(header);

      // Grid
      const grid = document.createElement('div');
      grid.className = 'skill-category-grid';

      // Filter and Render Skills
      const categorySkills = SKILLS.filter(s => (s.category || 'defensive') === cat.id);

      categorySkills.forEach(skill => {
        const currentLevel = customSkills[skill.id] || 0;

        // Build description showing values at each level
        // (skills with uneven steps list them in levelValues; a word, such as 'Whole map', carries its own meaning,
        // so then each level gets its unit)
        const space = skill.unit.startsWith('%') ? '' : ' ';
        const values = skill.levelValues || Array.from({ length: skill.maxLevel }, (_, i) => skill.baseValue * (i + 1));
        const hasWord = values.some(v => typeof v === 'string');
        let description = hasWord ? '' : '+';
        for (let i = 1; i <= skill.maxLevel; i++) {
          const value = values[i - 1];
          const isActive = i <= currentLevel;
          const colorClass = isActive ? 'active-value' : 'inactive-value';

          if (i > 1) {
            description += `<span class="${colorClass}">${hasWord ? ' / ' : '/'}</span>`;
          }
          const text = !hasWord ? value : typeof value === 'string' ? value : `+${value}${space}${skill.unit}`;
          description += `<span class="${colorClass}">${text}</span>`;
        }
        if (!hasWord) {
          description += `<span class="${currentLevel > 0 ? 'active-value' : 'inactive-value'}">${space}${skill.unit}</span>`;
        }

        const skillDiv = document.createElement('div');
        // Reuse existing item class
        skillDiv.className = `custom-skill-item ${cat.id}`;
        if (currentLevel > 0) {
          skillDiv.classList.add('active');
        }

        // One pip per level, lit up to the chosen level
        const pips = Array.from({ length: skill.maxLevel }, (_, i) => `<span class="${i < currentLevel ? 'on' : ''}"></span>`).join('');
        skillDiv.innerHTML = `
                    <div class="cfg-pips">${pips}</div>
                    <div class="skill-icon">${skill.icon}</div>
                    <div class="custom-skill-name">${skill.name}</div>
                    <div class="custom-skill-desc">${description}</div>
                `;

        // Tooltip with instructions
        skillDiv.title = `${skill.name}\nLeft click: increase level\nRight click: decrease level\nMax level: ${skill.maxLevel}`;

        // Left click - increase level
        skillDiv.addEventListener('click', (e) => {
          e.preventDefault();
          const currentLevel = customSkills[skill.id] || 0;

          if (currentLevel >= skill.maxLevel) {
            // At max level, reset to 0
            customSkills[skill.id] = 0;
          } else {
            // Increase level
            customSkills[skill.id] = currentLevel + 1;
          }

          callback();
        });

        // Right click - decrease level
        skillDiv.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          const currentLevel = customSkills[skill.id] || 0;

          if (currentLevel <= 0) {
            // At 0, wrap to max level
            customSkills[skill.id] = skill.maxLevel;
          } else {
            // Decrease level
            customSkills[skill.id] = currentLevel - 1;
          }

          callback();
        });

        grid.appendChild(skillDiv);
      });

      section.appendChild(grid);
      this.dom.customSkillConfig.appendChild(section);
    });
  }

  renderEnemySelection(customEnemies, callback) {
    if (!this.dom.enemyTypeConfig) return;
    this.dom.setHTML(this.dom.enemyTypeConfig, '');

    // Initialize renderer if needed
    if (!this.renderer3D) {
      this.renderer3D = new UI3DRenderer(128);
    }

    const enemies = [
      {id: 'basic', name: 'Basic', color: '#ff3333', desc: 'Balanced stats'},
      {id: 'fast', name: 'Fast', color: '#ff66aa', desc: 'High speed'},
      {id: 'tank', name: 'Tank', color: '#cc88cc', desc: 'High HP'},
      {id: 'shooter', name: 'Shooter', color: '#ffaa44', desc: 'Ranged attacks'},
      {id: 'ice', name: 'Ice Shooter', color: '#66ccff', desc: 'Slows player'}
    ];

    // Handle Select All Checkbox
    if (this.dom.enemySelectAll) {
      // Check if all are currently selected
      const allSelected = enemies.every(e => customEnemies[e.id]);
      this.dom.enemySelectAll.checked = allSelected;

      // Override onclick to prevent multiple listeners accumulation (simple approach)
      this.dom.enemySelectAll.onclick = (e) => {
        // e.target.checked is the NEW state after click
        const newState = e.target.checked;
        enemies.forEach(enemy => {
          customEnemies[enemy.id] = newState;
        });
        callback();
      };
    }

    enemies.forEach(enemy => {
      const isSelected = customEnemies[enemy.id];

      const enemyDiv = document.createElement('div');
      enemyDiv.className = 'cfg-tile';
      enemyDiv.style.setProperty('--accent', enemy.color);
      if (isSelected) {
        enemyDiv.classList.add('active');
      }

      // Generate 3D Icon
      const iconUrl = this.renderer3D.renderEnemyToDataUrl(enemy.id);

      enemyDiv.innerHTML = `
                <span class="cfg-tile-check"></span>
                <div class="cfg-tile-art"><img src="${iconUrl}" alt="${enemy.name}"></div>
                <div class="cfg-tile-name">${enemy.name}</div>
                <div class="cfg-tile-sub">${enemy.desc}</div>
            `;

      enemyDiv.addEventListener('click', (e) => {
        e.preventDefault();
        customEnemies[enemy.id] = !customEnemies[enemy.id];
        callback();
      });

      this.dom.enemyTypeConfig.appendChild(enemyDiv);
    });
  }

  renderBiomeSelection(currentRef, callback) {
    // currentRef is an object { value: 'biomeId' or null } to allow mutation
    if (!this.dom.customBiomeConfig) return;

    this.dom.setHTML(this.dom.customBiomeConfig, '');

    // Add "Random" option
    const randomDiv = document.createElement('div');
    randomDiv.className = 'cfg-tile';
    randomDiv.style.setProperty('--accent', '#ffffff');
    const isRandom = !currentRef.value;
    if (isRandom) randomDiv.classList.add('active');

    randomDiv.innerHTML = `
            <span class="cfg-tile-check"></span>
            <div class="cfg-tile-art"><span class="cfg-swatch random">?</span></div>
            <div class="cfg-tile-name">Random</div>
            <div class="cfg-tile-sub">A new biome each run</div>
        `;

    randomDiv.onclick = () => {
      currentRef.value = null;
      callback();
    };
    this.dom.customBiomeConfig.appendChild(randomDiv);


    Object.values(BIOMES).forEach(biome => {
      const isSelected = currentRef.value === biome.id;
      const colorHex = '#' + biome.groundColor.toString(16).padStart(6, '0');

      // Use brighter colors for text to ensure contrast
      let textColor = colorHex;
      if (biome.id === 'neutral') textColor = '#55aa55'; // Brighten Plains green
      if (biome.id === 'snow') textColor = '#ffffff';    // Pure white for Tundra
      if (biome.id === 'desert') textColor = '#ddcc88';  // Brighter sand

      const div = document.createElement('div');
      div.className = 'cfg-tile';
      div.style.setProperty('--accent', textColor);
      if (isSelected) div.classList.add('active');

      // Human readable weather
      const weatherName = biome.weather.charAt(0).toUpperCase() + biome.weather.slice(1);

      div.innerHTML = `
                <span class="cfg-tile-check"></span>
                <div class="cfg-tile-art"><span class="cfg-swatch" style="--swatch: ${colorHex};"></span></div>
                <div class="cfg-tile-name">${biome.name}</div>
                <div class="cfg-tile-sub">${weatherName}</div>
            `;

      div.onclick = () => {
        currentRef.value = biome.id;
        callback();
      };

      this.dom.customBiomeConfig.appendChild(div);
    });
  }
}
