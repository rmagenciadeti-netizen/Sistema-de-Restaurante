import type { GlyphName } from '../../lib/storefront/category-icon';

// The original RM figurinhas (color emojis) for the places where a restaurant has no photo yet
// (category chips, product placeholders). Drawn inside the same 48×48 box the previous art used,
// so every placeholder keeps its exact size and position.
const FIG: Record<GlyphName, string> = {
  burger: '🍔', pizza: '🍕', fries: '🍟', bowl: '🍧', drink: '🥤', cake: '🍰', icecream: '🍦', meat: '🥩',
  chicken: '🍗', salad: '🥗', sandwich: '🥪', noodles: '🍜', coffee: '☕', beer: '🍺', wine: '🍷', cloche: '🍽️',
};

export function Glyph({ name, className = '' }: { name: GlyphName; className?: string }) {
  return <svg className={className} viewBox="0 0 48 48" aria-hidden="true" focusable="false"><text x="24" y="26" textAnchor="middle" dominantBaseline="central" fontSize="34">{FIG[name]}</text></svg>;
}
