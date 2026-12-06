// A player colour picker: preset swatches plus a custom colour (styles/_controls.scss .color-picker).
//
//   <div class="color-picker"><input type="color" id="p1-color" value="#00ffff"></div>
//   new ColorPicker(rootEl, { onChange: color => ..., accentOn: cardEl })
//
// accentOn: an element that gets the colour as --player-accent, kept in step with every change.
//
// The <input type="color"> stays the source of truth: code that reads or writes its .value keeps working, and
// a write from elsewhere (a saved colour restored, a room update) lights the matching swatch. Picking a swatch
// sets the input and fires its 'input' and 'change' events, as the browser's own picker does.

// Presets: bright enough to read on the dark HUD and the night-time world, and far apart in hue so players
// tell each other apart at a glance. The online seat colours (js/net/util.js SEAT_COLORS) and the lobby's
// default P2 blue are among them, so defaults show as picked.
export const PLAYER_COLORS = [
    { hex: '#00ffff', name: 'Cyan' },
    { hex: '#0088ff', name: 'Blue' },
    { hex: '#a98bff', name: 'Violet' },
    { hex: '#ff55dd', name: 'Pink' },
    { hex: '#ffaa44', name: 'Orange' },
    { hex: '#ffe94d', name: 'Yellow' },
    { hex: '#88ff55', name: 'Lime' },
    { hex: '#f0f4f8', name: 'White' }
];

const valueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

export class ColorPicker {
    constructor(root, { onChange, accentOn } = {}) {
        this.root = root;
        this.accentOn = accentOn;
        this.input = root.querySelector('input[type="color"]');
        this.onChange = onChange;

        const swatches = PLAYER_COLORS.map(({ hex, name }) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'color-swatch';
            b.style.setProperty('--swatch', hex);
            b.dataset.color = hex;
            b.title = name;
            b.setAttribute('aria-label', name);
            b.onclick = () => this.pick(hex);
            return b;
        });
        // The custom swatch: a colour wheel holding the real input, which opens the browser's picker
        const custom = document.createElement('label');
        custom.className = 'color-swatch custom';
        custom.title = 'Custom colour';
        this.input.replaceWith(custom);
        custom.appendChild(this.input);
        root.prepend(...swatches);
        this.custom = custom;
        this.swatches = swatches;

        this.input.addEventListener('input', () => this.sync());
        this.input.addEventListener('change', () => { this.sync(); if (this.onChange) this.onChange(this.value); });
        // Writes to .value from elsewhere relight the swatches too
        const picker = this;
        Object.defineProperty(this.input, 'value', {
            configurable: true,
            get() { return valueDesc.get.call(this); },
            set(v) { valueDesc.set.call(this, v); picker.sync(); }
        });
        this.sync();
    }

    get value() {
        return this.input.value.toLowerCase();
    }

    pick(hex) {
        this.input.value = hex;
        this.input.dispatchEvent(new Event('input', { bubbles: true }));
        this.input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    sync() {
        const v = this.value;
        let preset = false;
        this.swatches.forEach(b => {
            const on = b.dataset.color === v;
            preset = preset || on;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', String(on));
        });
        this.custom.classList.toggle('active', !preset);
        this.custom.style.setProperty('--swatch', v);
        this.root.style.setProperty('--picked', v);
        if (this.accentOn) this.accentOn.style.setProperty('--player-accent', v);
    }
}
