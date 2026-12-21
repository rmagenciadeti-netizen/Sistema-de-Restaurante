'use client';

import { providerBrandFull } from '../../lib/marketplace-credentials';

const SIZES = { sm: 'h-9 w-9', md: 'h-12 w-12', lg: 'h-14 w-14' } as const;

// Official brand mark of a partner: the real logo file when the brand asset was reachable, otherwise an honest
// typographic wordmark — never an invented symbol. The white tile keeps every logo on its intended background
// (brand-safe, no recolouring, no distortion: the SVG scales with object-contain inside a fixed square).
export function BrandMark({ provider, size = 'md', className = '' }: { provider: string; size?: keyof typeof SIZES; className?: string }) {
  const brand = providerBrandFull(provider);
  return <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white ring-1 ring-black/10 ${SIZES[size]} ${className}`}>
    {brand.logo
      ? <img src={brand.logo} alt={brand.label} className="h-[58%] w-[76%] object-contain" />
      : <span className="max-w-full truncate px-1.5 text-center text-[10px] font-black uppercase leading-tight tracking-tight text-slate-700">{brand.wordmark}</span>}
  </span>;
}