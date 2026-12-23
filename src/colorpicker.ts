import { parseHex, type Swatch } from './swatches';

let closeOpen: (() => void) | null = null; // only one picker is open at a time

export interface PickerOptions {
  label: string; // what it colors, for the accessible name
  value: string;
  swatches: Swatch[];
  dark: boolean;
  onPick: (value: string) => void;
}

const chipStyle = (chip: HTMLElement, value: string) => {
  chip.className = 'chip' + (value === 'none' ? ' none' : '');
  chip.style.background = value === 'none' ? '' : value;
};

/** A color chip that opens a small palette of named swatches, plus a field for a typed hex value. No browser color picker. */
export function colorPicker(o: PickerOptions): HTMLElement {
  let value = o.value;
  const trigger = document.createElement('button');
  trigger.className = 'swatch-trigger'; trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog');
  const chip = document.createElement('span');
  trigger.append(chip);
  const sync = () => { chipStyle(chip, value); trigger.setAttribute('aria-label', `${o.label}: ${value === 'none' ? 'none' : value}`); trigger.title = trigger.getAttribute('aria-label')!; };
  sync();

  const open = () => {
    closeOpen?.();
    const pop = document.createElement('div');
    pop.className = 'swatch-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', `${o.label} color`);
    const grid = document.createElement('div'); grid.className = 'grid';
    const pick = (v: string) => { value = v; sync(); o.onPick(v); close(true); };
    for (const s of o.swatches) {
      const v = o.dark ? s.dark : s.light, b = document.createElement('button');
      b.type = 'button'; b.className = 'sw' + (v === 'none' ? ' none' : ''); b.title = s.name; b.setAttribute('aria-label', s.name);
      b.setAttribute('aria-pressed', String(v === value || s.light === value || s.dark === value));
      if (v !== 'none') b.style.background = v;
      b.onclick = () => pick(v);
      grid.append(b);
    }
    const hex = document.createElement('input');
    hex.type = 'text'; hex.maxLength = 9; hex.placeholder = '#rrggbb'; hex.value = value === 'none' ? '' : value;
    hex.setAttribute('aria-label', 'Hex color');
    hex.onkeydown = e => {
      e.stopPropagation(); // typing here is not an editor shortcut
      if (e.key === 'Escape') close(true);
      if (e.key === 'Enter') { const v = parseHex(hex.value); if (v) pick(v); else hex.setAttribute('aria-invalid', 'true'); }
    };
    hex.oninput = () => hex.removeAttribute('aria-invalid');
    pop.append(grid, hex);
    pop.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); close(true); } }; // the editor's Escape would also clear the selection
    document.body.append(pop);
    const r = trigger.getBoundingClientRect(), w = pop.offsetWidth;
    pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px';
    pop.style.top = r.bottom + 4 + 'px';
    trigger.setAttribute('aria-expanded', 'true');
    const away = (e: PointerEvent) => { if (!pop.contains(e.target as Node) && !trigger.contains(e.target as Node)) close(false); };
    document.addEventListener('pointerdown', away, true);
    function close(refocus: boolean) {
      document.removeEventListener('pointerdown', away, true);
      pop.remove(); trigger.setAttribute('aria-expanded', 'false'); closeOpen = null;
      if (refocus) trigger.focus();
    }
    closeOpen = () => close(false);
    pop.querySelector<HTMLButtonElement>('button')!.focus();
  };
  trigger.onclick = () => { if (trigger.getAttribute('aria-expanded') === 'true') closeOpen?.(); else open(); };
  return trigger;
}
