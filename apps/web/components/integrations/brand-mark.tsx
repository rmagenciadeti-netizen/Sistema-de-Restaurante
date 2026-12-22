'use client';

import { providerBrandFull, providerBrandTile, type ProviderTile } from '../../lib/marketplace-credentials';

const SIZES = { sm: 'h-9 w-9 rounded-xl', md: 'h-12 w-12 rounded-xl', lg: 'h-14 w-14 rounded-xl', card: 'h-20 w-full rounded-2xl sm:h-24' } as const;
const WORD_SIZES = { sm: 'text-[8px]', md: 'text-[10px]', lg: 'text-[11px]', card: 'text-lg' } as const;

// Official brand mark of a partner inside the Central: the real logo file when the brand asset exists — rendered
// in white (or black, for yellow-brand partners) over the partner's own brand colour, exactly like the official
// brand treatments on coloured surfaces — otherwise an honest typographic wordmark. Never an invented symbol,
// never a monogram posing as an official logo; neutral grey is kept for partners whose colour was never confirmed.
function Wordmark({ tile, size, label }: { tile: ProviderTile; size: keyof typeof SIZES; label: string }) {
  const word = tile.wordmark;
  if (!word) return <span className="max-w-full truncate px-1.5 text-center text-[10px] font-black uppercase tracking-tight text-[#292524]">{label}</span>;
  const colour = { color: word.color };
  // The glyph chip stands alone in the small sizes (like the reference header chips) and gains the name only on cards.
  if (word.glyph && size !== 'card') {
    return (
      <span className="flex max-w-full items-center justify-center px-1.5 text-center leading-none">
        <span aria-hidden="true" className="grid place-items-center rounded-md font-black leading-none" style={{ backgroundColor: word.glyph.bg, color: word.glyph.color, width: size === 'lg' ? '52%' : '60%', aspectRatio: '1 / 1' }}>{word.glyph.text}</span>
      </span>
    );
  }
  if (word.glyph && size === 'card') {
    return (
      <span className="flex max-w-full flex-col items-center justify-center gap-1 px-1.5 text-center leading-tight">
        <span aria-hidden="true" className="grid place-items-center rounded-md font-black leading-none" style={{ backgroundColor: word.glyph.bg, color: word.glyph.color, width: '30%', aspectRatio: '1 / 1' }}>{word.glyph.text}</span>
        <span className={`w-full truncate ${word.className} ${WORD_SIZES[size]}`} style={colour}>{word.main}</span>
      </span>
    );
  }
  if (word.sub && size !== 'sm') {
    return (
      <span className="flex max-w-full flex-col items-center justify-center px-1.5 text-center leading-none" style={colour}>
        <span className={word.className} style={{ fontSize: size === 'card' ? '1.9rem' : size === 'lg' ? '1.1rem' : '0.85rem' }}>{word.main}</span>
        <span className={word.className} style={{ fontSize: '0.62em' }}>{word.sub}</span>
      </span>
    );
  }
  return <span className={`max-w-full truncate px-1.5 text-center ${word.className} ${WORD_SIZES[size]}`} style={colour}>{word.sub ? `${word.main}${word.sub}` : word.main}</span>;
}

export function BrandMark({ provider, size = 'md', className = '' }: { provider: string; size?: keyof typeof SIZES; className?: string }) {
  const brand = providerBrandFull(provider);
  const tile = providerBrandTile(provider);
  return (
    <span title={brand.label} className={`inline-flex shrink-0 items-center justify-center overflow-hidden ring-1 ${SIZES[size]} ${tile.ring} ${className}`} style={{ backgroundColor: tile.bg }}>
      {tile.logo
        ? tile.art
          ? // Full-colour official artwork supplied by the owner: the whole mark is drawn as a rounded square — filling the
            // square tiles and centred at full height on the wide card tile. The clip removes the JPEG's own white corners so
            // the brand colour of the tile shows through seamlessly.
            // eslint-disable-next-line @next/next/no-img-element -- official brand artwork served from /public
            <img src={tile.logo} alt={brand.label} className={size === 'card' ? 'h-full aspect-square shrink-0 object-cover' : 'h-full w-full object-cover'} style={{ clipPath: 'inset(0 round 22%)' }} />
          : // eslint-disable-next-line @next/next/no-img-element -- official brand SVG asset served from /public (already carries the official colour)
            <img src={tile.logo} alt={brand.label} className="h-[58%] w-[76%] object-contain" />
        : <Wordmark tile={tile} size={size} label={brand.label} />}
    </span>
  );
}