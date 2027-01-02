const STORAGE_KEY = 'rmg_tema';

function hexToRgb(hex) {
  const h = String(hex).replace('#', '').trim();
  const expanded = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt((expanded.slice(i, i + 2) || '0').padEnd(2, '0'), 16) / 255);
}

function luminance(hex) {
  const rgb = hexToRgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(hexA, hexB) {
  const a = luminance(hexA);
  const b = luminance(hexB);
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

const THEMES = {
  dark: {
    label: 'Escuro',
    vars: {
      '--bg': '#0e1520', '--panel': '#151f2e', '--panel-2': '#1d2a3b', '--text': '#e9eff7',
      '--muted': '#a9b8cb', '--border': '#324258', '--accent': '#ffb020', '--accent-strong': '#ffc65c',
      '--accent-text': '#17202d', '--danger': '#ff929a', '--ok': '#71dfb0',
    },
  },
  light: {
    label: 'Claro',
    vars: {
      '--bg': '#f2f5f9', '--panel': '#ffffff', '--panel-2': '#e8eef5', '--text': '#111b2b',
      '--muted': '#526276', '--border': '#c5d1e0', '--accent': '#a65300', '--accent-strong': '#864200',
      '--accent-text': '#ffffff', '--danger': '#b42318', '--ok': '#087443',
    },
  },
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

function pickText(bg, light = '#f4f8fd', dark = '#111820') {
  return contrastRatio(light, bg) >= contrastRatio(dark, bg) ? light : dark;
}

function generateRandomPalette(rng = Math.random, mode = 'dark') {
  const baseHue = Math.floor(rng() * 360);
  const accentHue = (baseHue + 120 + Math.floor(rng() * 120)) % 360;
  if (mode === 'light') {
    const accent = readableAccent(accentHue, 0.65, 0.3, '#ffffff', -0.015);
    const muted = hslToHex(baseHue, 0.14, 0.34);
    return {
      '--bg': hslToHex(baseHue, 0.25, 0.97), '--panel': '#ffffff', '--panel-2': hslToHex(baseHue, 0.25, 0.92),
      '--text': '#111820', '--muted': muted, '--border': hslToHex(baseHue, 0.2, 0.8),
      '--accent': accent, '--accent-strong': readableAccent(accentHue, 0.72, 0.24, '#ffffff', -0.015),
      '--accent-text': '#ffffff', '--danger': '#a4221b', '--ok': '#16653a',
    };
  }
  const bg = hslToHex(baseHue, 0.35, 0.07);
  const panel = hslToHex(baseHue, 0.3, 0.12);
  const panel2 = hslToHex(baseHue, 0.3, 0.17);
  const text = '#f5f6f8';
  const accent = readableAccent(accentHue, 0.72, 0.62, '#111820', 0.015);
  return {
    '--bg': bg, '--panel': panel, '--panel-2': panel2, '--text': text,
    '--muted': pickText(panel, '#b8c2cf', '#52606f'), '--border': hslToHex(baseHue, 0.25, 0.3),
    '--accent': accent, '--accent-strong': readableAccent(accentHue, 0.72, 0.7, '#111820', 0.015),
    '--accent-text': pickText(accent, '#f4f8fd', '#111820'), '--danger': '#ff999f', '--ok': '#7ee2b8',
  };
}

const DEFAULT_THEME = { mode: 'dark', vars: THEMES.dark.vars };

function loadTheme(storage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_THEME;
    const saved = JSON.parse(raw);
    if (saved?.mode === 'random' && saved.vars) return saved;
    if (THEMES[saved?.mode]) return { mode: saved.mode, vars: THEMES[saved.mode].vars };
  } catch { /* armazenamento indisponível */ }
  return DEFAULT_THEME;
}

function saveTheme(storage, theme) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(theme)); } catch { /* armazenamento indisponível */ }
}

function applyTheme(root, theme) {
  for (const [key, value] of Object.entries(theme.vars)) root.style.setProperty(key, value);
  root.dataset.theme = theme.mode;
}

function randomTheme(mode = 'dark', rng = Math.random) {
  const base = mode === 'light' ? 'light' : 'dark';
  return { mode: 'random', base, vars: generateRandomPalette(rng, base) };
}

export { applyTheme, contrastRatio, generateRandomPalette, loadTheme, randomTheme, saveTheme, STORAGE_KEY, THEMES };
