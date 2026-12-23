import { normalizeText } from '../whatsapp-text';
import { tokenSimilarity } from './catalog-search';

// Neighborhood said by the customer → registered delivery zone. An exact name is used directly; anything approximate ("Eldorado" for "Parque Eldorado",
// a typo) is only a candidate the customer must confirm, so nobody is charged the fee of the wrong region.
export type ZoneLike = { id: string; name: string; neighborhoods: string[] };
export type ZoneCandidate<T extends ZoneLike> = { zone: T; label: string };
export type ZoneMatch<T extends ZoneLike> = { exact: ZoneCandidate<T> | null; candidates: ZoneCandidate<T>[] };

const GENERIC = new Set(['parque', 'jardim', 'vila', 'bairro', 'residencial', 'setor', 'conjunto', 'loteamento', 'nucleo', 'cidade', 'novo', 'nova', 'alto', 'do', 'da', 'de', 'dos', 'das', 'rua', 'avenida', 'no', 'na', 'em', 'casa', 'numero', 'para', 'entrega', 'entregar', 'moro', 'fica']);
const wordsOf = (value: string) => normalizeText(value).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

export function matchZones<T extends ZoneLike>(zones: T[], said: string): ZoneMatch<T> {
  const text = ` ${wordsOf(said).join(' ')} `;
  const spoken = wordsOf(said).filter(word => word.length >= 4 && !GENERIC.has(word) && !/^\d+$/.test(word));
  const labels = zones.flatMap(zone => [...new Set([zone.name, ...zone.neighborhoods])].map(label => ({ zone, label, words: wordsOf(label) }))).filter(entry => entry.words.join('').length >= 3);
  // The longest registered name that appears whole wins ("Jardim Norte" before "Norte").
  const whole = labels.filter(entry => text.includes(` ${entry.words.join(' ')} `)).sort((a, b) => b.words.join(' ').length - a.words.join(' ').length);
  if (whole.length > 0) {
    const longest = whole.filter(entry => entry.words.join(' ').length === whole[0].words.join(' ').length);
    if (new Set(longest.map(entry => entry.zone.id)).size === 1) return { exact: { zone: longest[0].zone, label: longest[0].label }, candidates: [] };
    return { exact: null, candidates: longest.map(({ zone, label }) => ({ zone, label })) };
  }
  const near = labels.filter(entry => {
    const own = entry.words.filter(word => word.length >= 4 && !GENERIC.has(word));
    return own.length > 0 && spoken.some(word => own.some(target => tokenSimilarity(word, target) >= 0.78));
  });
  return { exact: null, candidates: near.slice(0, 6).map(({ zone, label }) => ({ zone, label })) };
}
