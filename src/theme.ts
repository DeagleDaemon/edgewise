const KEY = 'edgewise-theme';

// The icon shows where the button takes you: a moon in light mode, a sun in dark mode.
const svg = (inner: string) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${inner}</svg>`;
const MOON = svg('<path d="M13 9.5A5.5 5.5 0 116.5 3 4.5 4.5 0 0013 9.5z"/>');
const SUN = svg('<circle cx="8" cy="8" r="2.7"/><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1"/>');

export const isDark = () => document.documentElement.dataset.theme === 'dark';

function stored(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; } // storage can be blocked (private mode)
}

/** Light or dark follows the saved choice, else the system setting. The button switches and remembers it. */
export function initTheme(button: HTMLButtonElement, onSwitch?: (dark: boolean) => void) {
  const root = document.documentElement;
  const apply = (dark: boolean) => {
    root.dataset.theme = dark ? 'dark' : 'light';
    button.innerHTML = dark ? SUN : MOON;
    const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
    button.setAttribute('aria-label', label); button.title = label;
  };
  const saved = stored();
  apply(saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  button.onclick = () => {
    const dark = root.dataset.theme !== 'dark';
    apply(dark);
    onSwitch?.(dark);
    try { localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch { /* the switch still works for this visit */ }
  };
}
