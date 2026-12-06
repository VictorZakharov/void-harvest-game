// A segmented choice (.seg-control in styles/_controls.scss): a row of buttons, each with a data-value, one lit.
// Reusable on any menu:
//   const size = new SegmentedControl(el, { value: 'off', onChange: v => … });
//   size.set('mini');   // lights it without calling onChange
export class SegmentedControl {
    /**
     * @param {HTMLElement|null} root the .seg-control element
     * @param {{ value?: string, onChange?: (value: string) => void }} [options]
     */
    constructor(root, { value, onChange } = {}) {
        this.root = root;
        this.buttons = root ? [...root.querySelectorAll('[data-value]')] : [];
        this.value = null;
        this.buttons.forEach(b => b.addEventListener('click', () => {
            if (b.dataset.value === this.value) return;
            this.set(b.dataset.value);
            if (onChange) onChange(this.value);
        }));
        if (value !== undefined) this.set(value);
    }

    /** Light `value` (an unknown one lights nothing). */
    set(value) {
        this.value = value;
        this.buttons.forEach(b => {
            const on = b.dataset.value === value;
            b.classList.toggle('active', on);
            b.setAttribute('aria-checked', String(on));
        });
    }
}
