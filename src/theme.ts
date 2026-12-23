const KEY = 'edgewise-theme';

export const isDark = () => document.documentElement.dataset.theme === 'dark';

function stored(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; } // storage can be blocked (private mode)
}

/** Light or dark follows the saved choice, else the system setting. The button switches and remembers it. */
export function initTheme(button: HTMLButtonElement) {
  const root = document.documentElement;
  const apply = (dark: boolean) => {
    root.dataset.theme = dark ? 'dark' : 'light';
    button.textContent = dark ? 'Light theme' : 'Dark theme'; // names where it takes you
    button.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  };
  const saved = stored();
  apply(saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  button.onclick = () => {
    const dark = root.dataset.theme !== 'dark';
    apply(dark);
    try { localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch { /* the switch still works for this visit */ }
  };
}
