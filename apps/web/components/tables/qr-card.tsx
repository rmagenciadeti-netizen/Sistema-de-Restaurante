'use client';

import type { CSSProperties } from 'react';
import { buildPalette } from '../../lib/storefront/palette';
import { tableName, tableNumber } from '../../lib/storefront/table';

export type QrCardBrand = { name: string; tagline: string; logoUrl: string | null; color: string | null };
export type QrCardData = { label: string; image: string; url: string };

// The card the restaurant prints and leaves on the table: the table is in the QR itself, so the customer only points the camera.
// `light` is the ink-saving version (white card); both keep their colours when printed.
export function TableQrCard({ brand, card, light = false }: { brand: QrCardBrand; card: QrCardData; light?: boolean }) {
  const palette = buildPalette(brand.color);
  const ink = light ? '#17130c' : '#ffffff';
  const muted = light ? '#6b6454' : '#b9b09d';
  const accent = light ? palette.accentLo : palette.accent;
  const frame: CSSProperties = {
    background: light ? '#ffffff' : 'linear-gradient(165deg, #1b150c 0%, #0a0805 46%, #050403 100%)', color: ink, border: `2px solid ${accent}`, borderRadius: 28, padding: '26px 24px 22px',
    boxShadow: light ? 'none' : `0 0 0 1px rgb(255 255 255 / 5%) inset, 0 24px 48px -26px ${palette.accent}`, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
    breakInside: 'avoid', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact',
  };
  return <article style={frame} aria-label={`Cartão da ${tableName(card.label)}`}>
    {brand.logoUrl
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={brand.logoUrl} alt="" width={64} height={64} style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 18, border: `1.5px solid ${accent}` }} />
      : <span aria-hidden style={{ width: 64, height: 64, borderRadius: 18, border: `1.5px solid ${accent}`, display: 'grid', placeItems: 'center', fontSize: 26, fontWeight: 800, color: accent }}>{brand.name.trim().slice(0, 1).toUpperCase() || 'R'}</span>}
    <div>
      <p style={{ fontSize: 15, fontWeight: 800, letterSpacing: '.2em', textTransform: 'uppercase' }}>{brand.name}</p>
      {brand.tagline && <p style={{ fontSize: 12, color: muted, marginTop: 2 }}>{brand.tagline}</p>}
    </div>
    <span aria-hidden style={{ height: 1, width: '70%', background: `linear-gradient(90deg, transparent, ${accent}, transparent)` }} />
    <div style={{ lineHeight: 1 }}>
      <p style={{ fontSize: 13, fontWeight: 800, letterSpacing: '.42em', textTransform: 'uppercase', color: accent, paddingLeft: '.42em' }}>Mesa</p>
      <p style={{ fontSize: 66, fontWeight: 900, color: accent, marginTop: 4, textShadow: light ? 'none' : `0 0 28px ${palette.accent}66` }}>{tableNumber(card.label)}</p>
    </div>
    <div style={{ background: '#ffffff', padding: 12, borderRadius: 22, border: `3px solid ${accent}`, lineHeight: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={card.image} alt={`QR Code da ${tableName(card.label)}`} width={216} height={216} style={{ width: 216, height: 216, display: 'block' }} />
    </div>
    <p style={{ fontSize: 19, fontWeight: 800, lineHeight: 1.2, maxWidth: 250 }}>Aponte a câmera e faça seu pedido!</p>
    <p style={{ fontSize: 12.5, color: muted, maxWidth: 240 }}>Cardápio digital exclusivo para esta mesa.</p>
    <p style={{ fontSize: 9.5, color: muted, wordBreak: 'break-all', maxWidth: 260, opacity: .85 }}>{card.url}</p>
  </article>;
}
