// ==================== MODAL SCREENS ====================
import { SKILLS } from './skills.js';
import { getGuideHTML } from './ui-templates.js';
import { UI3DRenderer } from './ui/UI3DRenderer.js';

// Shared 3D portrait renderer for the enemy cards (same models as the
// custom game config). Data URLs are cached so reopening the guide
// doesn't re-render the scenes.
let guideRenderer3D = null;
const guideModelCache = {};

export function showGuide(dom) {
    dom.hide(dom.startScreen);

    dom.setHTML(dom.guideContent, getGuideHTML());

    // Fill in the enemy model portraits
    dom.guideContent.querySelectorAll('img[data-enemy-model]').forEach(img => {
        const type = img.dataset.enemyModel;
        if (!guideModelCache[type]) {
            if (!guideRenderer3D) guideRenderer3D = new UI3DRenderer(192);
            guideModelCache[type] = guideRenderer3D.renderEnemyToDataUrl(type);
        }
        img.src = guideModelCache[type];
    });

    dom.show(dom.guideModal);
    buildGuideNav(dom.guideContent, document.getElementById('guide-nav'));
    dom.guideContent.scrollTop = 0;
}

// The side rail: one entry per section, scrolls the content to it, and lights the section being read
function buildGuideNav(content, nav) {
    if (!nav) return;
    const sections = [...content.querySelectorAll('section.guide-sec')];
    nav.replaceChildren(...sections.map(sec => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'guide-nav-item';
        b.textContent = sec.querySelector('h3').textContent;
        b.onclick = () => content.scrollTo({ top: sec.offsetTop - content.offsetTop, behavior: 'smooth' });
        return b;
    }));
    const items = [...nav.children];
    const mark = () => {
        const y = content.scrollTop + 24;
        let at = 0;
        sections.forEach((sec, i) => { if (sec.offsetTop - content.offsetTop <= y) at = i; });
        // At the bottom, the last section counts even if it is too short to reach the top
        if (content.scrollTop + content.clientHeight >= content.scrollHeight - 2) at = sections.length - 1;
        items.forEach((it, i) => it.classList.toggle('active', i === at));
    };
    content.onscroll = mark;
    mark();
}
