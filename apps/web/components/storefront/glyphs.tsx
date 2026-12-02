import type { ReactNode } from 'react';
import type { GlyphName } from '../../lib/storefront/category-icon';

// Gold line art for the places where a restaurant has no photo yet (category chips, product placeholders): drawn for this store, no emoji, no stock images.
const ART: Record<GlyphName, ReactNode> = {
  burger: <><path d="M7 21c0-7.2 7-12 17-12s17 4.8 17 12z" /><path d="M15 15.5v.01M22 13v.01M29 15v.01M34 18v.01" strokeWidth="2.8" /><path d="M6 26c2.4 2 4.2-1.6 6.6 0s4.2 2 6.6 0 4.2-2 6.6 0 4.2 2 6.6 0 4.2-2 6.6 0" /><rect x="7" y="29.5" width="34" height="5.5" rx="2.75" fill="currentColor" fillOpacity=".22" /><path d="M7 38.5h34v1.5a4 4 0 0 1-4 4H11a4 4 0 0 1-4-4z" /></>,
  pizza: <><path d="M24 43 6.5 12.5C15.5 8 32.5 8 41.5 12.5z" /><path d="M7.8 15c9-4 23.4-4 32.4 0" /><circle cx="18" cy="19.5" r="2.6" fill="currentColor" fillOpacity=".28" /><circle cx="29.5" cy="20.5" r="2.6" fill="currentColor" fillOpacity=".28" /><circle cx="24" cy="29.5" r="2.6" fill="currentColor" fillOpacity=".28" /></>,
  fries: <><path d="M12.5 24h23l-3 19.5h-17z" fill="currentColor" fillOpacity=".12" /><path d="M13 29.5h22" /><path d="M17 24 15.5 9M22 24l-1-14M27 24l1.2-15M32 24l2.8-12M36.2 24 38 14" /></>,
  bowl: <><path d="M5 24h38c0 10-8 18-19 18S5 34 5 24z" fill="currentColor" fillOpacity=".12" /><path d="M11 24c1.5-6 6-9.500 13-9.500S35.500 18 37 24" /><circle cx="19" cy="19.500" r="2.200" /><circle cx="26" cy="17.500" r="2.200" /><circle cx="31" cy="20.500" r="2.200" /><path d="M30 10c3-3 7-2 8 1-3 2-6 2-8-1z" /></>,
  drink: <><path d="M13 14h22l-2.8 28.500H15.800z" fill="currentColor" fillOpacity=".12" /><path d="M11 14h26" /><path d="M26 14l3.500-9 5-1.500" /><rect x="17.500" y="22" width="6" height="6" rx="1.500" transform="rotate(12 20.500 25)" /><rect x="24" y="29.500" width="6" height="6" rx="1.500" transform="rotate(-10 27 32.500)" /></>,
  cake: <><path d="M7 40V25.500L41 18v22z" fill="currentColor" fillOpacity=".12" /><path d="M7 25.500 41 18" /><path d="M7 33 41 25.500" opacity=".6" /><circle cx="31" cy="12" r="3.400" fill="currentColor" fillOpacity=".3" /><path d="M31 8.600c.4-2.200 2-3.400 3.600-3.600" /><path d="M4 41h40" /></>,
  icecream: <><path d="M15 24h18l-9 20z" fill="currentColor" fillOpacity=".12" /><path d="M15 24a9 9 0 1 1 18 0" /><path d="M20 28.500l4 8M25 27l3 6" opacity=".6" /><path d="M24 5.500a3 3 0 0 1 3 3" /></>,
  meat: <><path d="M8 28.500c0-9.500 8-17.500 18.500-17.500 8.500 0 14.500 5.500 14.500 12.500 0 8.500-8.500 13.500-19 13.500S8 36 8 28.500z" fill="currentColor" fillOpacity=".1" /><circle cx="29" cy="23" r="5.500" /><path d="M14 30c3 2 6 2.500 9 1.800" opacity=".6" /></>,
  chicken: <><path d="M30.500 6.500c6 0 10.500 4.500 10.500 10.200 0 6-5 10.300-10.200 10.300-2.500 0-4.800-.9-6.600-2.400L12 36.500l-2.600-2.600 11.400-11.600A10 10 0 0 1 20.500 17c0-6 4.500-10.500 10-10.500z" fill="currentColor" fillOpacity=".1" /><path d="M8.500 33.500 5 37a3 3 0 0 0 4.200 4.200L13 37.500" /></>,
  salad: <><path d="M6 25h36c0 9.500-8 16-18 16S6 34.500 6 25z" fill="currentColor" fillOpacity=".12" /><path d="M12 25c0-6 3.500-10 8-11 1 4 .5 7-2 11M22 25c0-7 3-12 8-13 1.500 5 .5 9-3 13M31 25c1-4 4-7 8-7.500 0 3.500-2 6.500-5.500 7.500" /></>,
  sandwich: <><path d="M4 30 24 10l20 20-20 12z" fill="currentColor" fillOpacity=".1" /><path d="M4 30l20 12 20-12" /><path d="M24 42V30" opacity=".6" /><path d="M11 22l15 14M19 14l16 15" opacity=".5" /></>,
  noodles: <><path d="M6 25h36c0 9.500-8 16-18 16S6 34.500 6 25z" fill="currentColor" fillOpacity=".12" /><path d="M12 25c1-6 4-9 8-9 3 0 3 4 6 4s3-4 6-4c3 0 5 3 6 9" /><path d="M30 6 22 24M35 8l-8 16" /></>,
  coffee: <><path d="M9 18h26v13a9 9 0 0 1-9 9h-8a9 9 0 0 1-9-9z" fill="currentColor" fillOpacity=".12" /><path d="M35 21h3a4.500 4.500 0 0 1 0 9h-4" /><path d="M16 6c-2 2-2 4 0 6M22 6c-2 2-2 4 0 6M28 6c-2 2-2 4 0 6" /><path d="M7 43h30" /></>,
  beer: <><path d="M10 16h22v24a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3z" fill="currentColor" fillOpacity=".12" /><path d="M32 21h5a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5" /><path d="M10 16c-3 0-4-4-1.500-6 1-3 5-4 7-2 2-3 7-2.500 8 .5 3-.5 6 2 5 5.500" /><path d="M17 24v12M24 24v12" opacity=".6" /></>,
  wine: <><path d="M14 6h20c1 10-1 18-10 20-9-2-11-10-10-20z" fill="currentColor" fillOpacity=".12" /><path d="M24 26v14M16 42h16" /><path d="M15 14h18" opacity=".6" /></>,
  cloche: <><path d="M5 36h38" /><path d="M9 36c0-10 6.500-17 15-17s15 7 15 17" fill="currentColor" fillOpacity=".1" /><circle cx="24" cy="15" r="2.500" /><path d="M15 28c1.500-3 4-5 7-5.500" opacity=".6" /></>,
};

export function Glyph({ name, className = '' }: { name: GlyphName; className?: string }) {
  return <svg className={className} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{ART[name]}</svg>;
}
