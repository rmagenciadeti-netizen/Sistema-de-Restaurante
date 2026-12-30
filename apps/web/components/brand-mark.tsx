'use client';

// Central visual-identity component: every screen renders its logo/icon through here (scope: global identity).
// It resolves the chosen identity (CROWN / CHEF / ROBOT / CUSTOM) against the uploaded images and falls back to the
// crown SVG when nothing was uploaded or the image fails to load, so no screen is ever left without a mark.
import { useEffect, useState } from 'react';
import { RmChefLogo, RmLogo } from './rm-logo';
import { RmRobot } from './rm-ui';
import type { BrandIdentity } from '../lib/settings-helpers';

export const BRAND_IDENTITY_LIBRARY: { key: BrandIdentity; label: string; hint: string }[] = [
  { key: 'CROWN', label: 'Coroa atual (RM)', hint: 'Marca dourada com coroa sobre o monograma RM' },
  { key: 'CHEF', label: 'Chapéu de chef (antigo)', hint: 'Logo original do RM com chapéu de chef' },
  { key: 'ROBOT', label: 'Robô RM', hint: 'Mascote oficial do RM' },
  { key: 'CUSTOM', label: 'Logo do estabelecimento', hint: 'Imagem enviada por você (fallback: logo da loja)' },
];

export type BrandMarkProps = {
  identity: BrandIdentity;
  // Public URL of the establishment's own logo (CUSTOM identity); when missing the component falls back to the crown.
  customUrl?: string | null;
  variant?: 'full' | 'mark';
  className?: string;
  alt?: string;
};

export function BrandMark({ identity, customUrl, variant = 'mark', className = 'h-9 w-auto', alt }: BrandMarkProps) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [customUrl, identity]);
  if (identity === 'ROBOT') return <RmRobot variant="default" className={className} />;
  if (identity === 'CHEF') return <RmChefLogo variant={variant} className={className} />;
  if (identity === 'CUSTOM' && customUrl && !broken) {
    return <img src={customUrl} alt={alt ?? 'Logo do estabelecimento'} className={`${className} object-contain`} onError={() => setBroken(true)} />;
  }
  return <RmLogo variant={variant} className={className} />;
}
