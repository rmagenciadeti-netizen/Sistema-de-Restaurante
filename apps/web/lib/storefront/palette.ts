// Colors of the storefront, derived from the single "Cor da loja" the restaurant picks in Configurações › Loja.
// The page is black, so the accent has to glow: the hue is the restaurant's own, the fill is made vivid and bright enough for buttons, and the text on it is chosen for contrast.
export type Palette = { accent: string; accentHi: string; accentLo: string; rgb: string; onAccent: string };

export const DEFAULT_BRAND = '#b89235';
const HEX = /^#[0-9a-fA-F]{6}$/;

function hexToRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function rgbToHsl([red, green, blue]: [number, number, number]): [number, number, number] {
  const r = red / 255; const g = green / 255; const b = blue / 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s; const x = c * (1 - Math.abs(((h / 60) % 2) - 1)); const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map(value => Math.round((value + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const luminance = ([r, g, b]: [number, number, number]) => {
  const channel = (value: number) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

export function buildPalette(brand: string | null | undefined): Palette {
  const base = brand && HEX.test(brand) ? brand : DEFAULT_BRAND;
  const [h, s, l] = rgbToHsl(hexToRgb(base));
  // Grey/white brands stay neutral; coloured ones are lifted to a vivid, readable fill.
  const neutral = s < 0.1;
  const sat = neutral ? s : clamp(Math.max(s, 0.78), 0, 0.95);
  const light = neutral ? clamp(l, 0.6, 0.92) : clamp(l, 0.52, 0.6);
  const accent = hslToHex(h, sat, light);
  const rgb = hexToRgb(accent);
  return {
    accent, accentHi: hslToHex(h, sat, Math.min(light + 0.12, 0.78)), accentLo: hslToHex(h, sat, Math.max(light - 0.14, 0.3)),
    rgb: rgb.join(' '), onAccent: luminance(rgb) > 0.35 ? '#1a1304' : '#ffffff',
  };
}

// CSS variables read by storefront.css; set inline on the storefront root so each restaurant has its own colors.
export function paletteVars(palette: Palette): Record<string, string> {
  return { '--sf-accent': palette.accent, '--sf-accent-hi': palette.accentHi, '--sf-accent-lo': palette.accentLo, '--sf-accent-rgb': palette.rgb, '--sf-on-accent': palette.onAccent };
}
