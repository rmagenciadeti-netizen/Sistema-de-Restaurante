import localFont from 'next/font/local';

// Fonts of the storefront, served from this project (no request to a font host): Barlow Condensed for the interface and Yellowtail for the signature headline.
// Both are open fonts under the SIL Open Font License 1.1 (see LICENSES.md).
export const uiFont = localFont({
  src: [
    { path: './fonts/barlow-condensed-500.woff2', weight: '500', style: 'normal' },
    { path: './fonts/barlow-condensed-600.woff2', weight: '600', style: 'normal' },
    { path: './fonts/barlow-condensed-700.woff2', weight: '700', style: 'normal' },
    { path: './fonts/barlow-condensed-800.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--sf-font-ui', display: 'swap', fallback: ['Roboto Condensed', 'Arial Narrow', 'system-ui', 'sans-serif'],
});

export const scriptFont = localFont({
  src: [{ path: './fonts/yellowtail-latin.woff2', weight: '400', style: 'normal' }],
  variable: '--sf-font-script', display: 'swap', fallback: ['Segoe Script', 'Brush Script MT', 'Apple Chancery', 'cursive'],
});
