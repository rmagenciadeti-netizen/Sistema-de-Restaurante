export const STORAGE_KEY = 'rmg_tema';

export function contrastRatio(hexA, hexB) {
  const lum = (hex) => {
    const h = String(hex).replace('#', '');
    const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  };
  const a = lum(hexA), b = lum(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function hslToHex(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * c).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export const THEMES = {
  dark: { name: 'Escuro', vars: { '--bg': '#0b0b0d', '--panel': '#15151a', '--panel-2': '#1d1d24', '--text': '#f4f1e8', '--muted': '#b8b2a2', '--border': '#2e2c33', '--accent': '#d4af37', '--accent-text': '#141006', '--danger': '#ff6b6b', '--ok': '#5fd38d' } },
  light: { name: 'Claro', vars: { '--bg': '#f7f5ef', '--panel': '#ffffff', '--panel-2': '#f0ece0', '--text': '#1b1a17', '--muted': '#5c574b', '--border': '#d8d2c2', '--accent': '#8a670c', '--accent-text': '#fffdf5', '--danger': '#b3261e', '--ok': '#146c3a' } },
};

function readableAccent(hue, sat, startL, textColor, step) {
  let l = startL;
  let hex = hslToHex(hue, sat, l);
  for (let i = 0; i < 40 && contrastRatio(textColor, hex) < 4.6; i += 1) {
    l = Math.max(0.05, Math.min(0.95, l + step));
    hex = hslToHex(hue, sat, l);
  }
  return hex;
}

export function generateRandomPalette(rng = Math.random, mode = 'dark') {
  const baseHue = Math.floor(rng() * 360);
  const accentHue = (baseHue + 120 + Math.floor(rng() * 120)) % 360;
  if (mode === 'light') {
    const accent = readableAccent(accentHue, 0.65, 0.32, '#ffffff', -0.015);
    return { '--bg': hslToHex(baseHue, 0.25, 0.97), '--panel': '#ffffff', '--panel-2': hslToHex(baseHue, 0.25, 0.92), '--text': '#141310', '--muted': '#4b4740', '--border': hslToHex(baseHue, 0.2, 0.82), '--accent': accent, '--accent-text': '#ffffff', '--danger': '#a4221b', '--ok': '#16653a' };
  }
  return { '--bg': hslToHex(baseHue, 0.35, 0.07), '--panel': hslToHex(baseHue, 0.3, 0.12), '--panel-2': hslToHex(baseHue, 0.3, 0.17), '--text': '#f5f3ec', '--muted': '#c4bfb4', '--border': hslToHex(baseHue, 0.25, 0.28), '--accent': readableAccent(accentHue, 0.7, 0.6, '#101010', 0.015), '--accent-text': '#101010', '--danger': '#ff7b7b', '--ok': '#6ee7a0' };
}

export function loadTheme(storage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return { mode: 'dark', vars: THEMES.dark.vars };
    const saved = JSON.parse(raw);
    if (saved.mode === 'random' && saved.vars) return { mode: 'random', vars: saved.vars };
    if (THEMES[saved.mode]) return { mode: saved.mode, vars: THEMES[saved.mode].vars };
  } catch { /* ignore */ }
  return { mode: 'dark', vars: THEMES.dark.vars };
}

export function saveTheme(storage, theme) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(theme)); } catch { /* ignore */ }
}

export function applyTheme(root, theme) {
  for (const [k, v] of Object.entries(theme.vars)) root.style.setProperty(k, v);
  root.dataset.theme = theme.mode;
}

export function randomTheme(mode, rng = Math.random) {
  const vars = generateRandomPalette(rng, mode);
  return { mode: 'random', base: mode, vars };
}
